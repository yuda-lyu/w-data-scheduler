import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { keyCell as id, labels, seed, stateOf, ageTag, round, settle, failOn, isTagFile, isActualRecord, brief, runScenario, fpTagOf } from './tools/tagCell.mjs'


//規格對應(R-04 4, R-11; 使用端#刪除防抖之任務狀態):
//  G1. 刪除階段(既有數據有、最新數據無)啟用防抖時, 先寫[刪除tag]、後移除完整任務: 寫tag失敗時完整任務未動; 移除完整任務失敗時刪除本次新建之tag(原已存在之tag不動), 該項記為失敗(failed to update task state), 其後各項照常
//  G2. 任務狀態表: 〔tag有/無〕×〔完整任務有/無〕×〔觸發任務有/無〕(以'TAS'三碼表示)八種起點 × 情境(刪除階段成功/寫tag失敗/移除失敗/移除與還原皆失敗, 新增階段成功/釋放tag失敗, 補掃), 每格斷言第1輪後與收斂後之狀態與該項結果
//  G3. 補掃(補寫tag): 觸發任務在、完整任務與tag皆無, 且主鍵不在最新數據與既有數據者補寫tag使其經防抖收斂(舊版先移除完整任務再寫tag, 寫tag失敗或中途結束者即留此狀態而永遠不收斂); 不論本輪有無差異皆執行; 主鍵仍在數據內、最新數據為空、主鍵不可作tag檔名者不處理
//  卡死格(收斂後仍不為000者, 無狀態可使其收斂, 屬已知不修): 010、011(觸發任務與完整任務皆在而數據已無該主鍵)、100、110、111; 舊版另有001(已修)
describe('tagOrder', function() {

    this.timeout(180000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/tagOrder'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //newCase
    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    let msgState = 'failed to update task state'

    //expectTable, 各情境各起點之[第1輪後之狀態, 收斂後之狀態]; 〔第1輪〕為該情境之階段執行一輪後, 〔收斂〕為其後再兩輪不給差異(每輪前使tag到期)
    //  a表示收斂後仍不為000者之原因: s=無觸發任務(無可供補掃釋放之標的), b=完整任務在(數據已無該主鍵, 無任何階段會處理)
    let expectTable = {
        //刪除階段成功: 一律移除完整任務並留tag(觸發任務在者經補掃釋放)
        delOk: { '000': ['100', '100'], '001': ['101', '000'], '010': ['100', '100'], '011': ['101', '000'], '100': ['100', '100'], '101': ['101', '000'], '110': ['100', '100'], '111': ['101', '000'] },
        //刪除階段寫tag失敗(僅tag無者會寫tag): 完整任務與觸發任務維持原狀, 該項失敗; 起點001者其後由補掃補寫tag而收斂
        delTagFail: { '000': ['000', '000'], '001': ['001', '000'], '010': ['010', '010'], '011': ['011', '011'], '100': ['100', '100'], '101': ['101', '000'], '110': ['100', '100'], '111': ['101', '000'] },
        //刪除階段移除完整任務失敗: 本次新建之tag已刪除(狀態同起點); 原已存在之tag不動
        delRemoveFail: { '000': ['000', '000'], '001': ['001', '000'], '010': ['010', '010'], '011': ['011', '011'], '100': ['100', '100'], '101': ['101', '000'], '110': ['110', '110'], '111': ['111', '111'] },
        //刪除階段移除完整任務失敗且刪除本次新建之tag亦失敗: 留下tag(孤兒tag), 該項失敗
        delBothFail: { '000': ['100', '100'], '001': ['101', '000'], '010': ['110', '110'], '011': ['111', '111'], '100': ['100', '100'], '101': ['101', '000'], '110': ['110', '110'], '111': ['111', '111'] },
        //新增階段成功: 一律寫完整任務與觸發任務並釋放自己之tag
        addOk: { '000': ['011', '011'], '001': ['011', '011'], '010': ['011', '011'], '011': ['011', '011'], '100': ['011', '011'], '101': ['011', '011'], '110': ['011', '011'], '111': ['011', '011'] },
        //新增階段釋放tag失敗(僅tag有者會釋放): 完整任務與觸發任務已寫, 該項失敗, tag留著; 下一輪(差異仍在)重試後收斂
        addReleaseFail: { '000': ['011', '011'], '001': ['011', '011'], '010': ['011', '011'], '011': ['011', '011'], '100': ['111', '011'], '101': ['111', '011'], '110': ['111', '011'], '111': ['111', '011'] },
        //補掃(不執行階段, 數據已無該主鍵)
        sweep: { '000': ['000', '000'], '001': ['001', '000'], '010': ['010', '010'], '011': ['011', '011'], '100': ['100', '100'], '101': ['101', '000'], '110': ['110', '110'], '111': ['111', '111'] },
    }

    //expectBrief, 各情境第1輪(addReleaseFail另含第2輪)之失敗項與error事件
    let expectBrief = (name, label) => {
        let t0 = label[0] === '0'
        let fail = (mode, errors) => ({ failed: [`${mode}:${id}:${msgState}`], errors })
        let ok = (mode) => ({ failed: [], errors: [], success: mode })
        if (name === 'delOk') {
            return ok('remove')
        }
        if (name === 'delTagFail') {
            return t0 ? fail('remove', ['failed to write tag file']) : ok('remove')
        }
        if (name === 'delRemoveFail') {
            return fail('remove', ['failed to write task record'])
        }
        if (name === 'delBothFail') {
            return fail('remove', t0 ? ['failed to write task record', 'failed to delete tag file'] : ['failed to write task record'])
        }
        if (name === 'addOk') {
            return ok('add')
        }
        if (name === 'addReleaseFail') {
            return t0 ? ok('add') : fail('add', ['failed to delete tag file'])
        }
        return null
    }

    let checkBrief = (r, e) => {
        assert.strict.deepEqual(r.failed, e.failed)
        assert.strict.deepEqual(r.errors, e.errors)
        if (e.success) {
            assert.strict.deepEqual(r.success[e.success], e.failed.length === 0 ? [id] : [])
        }
    }

    //defineTable, 登記全部情境與起點之狀態表案(逐案約3秒, 排在檔尾使個別規則之案先執行)
    let defineTable = () => {
        for (let name of Object.keys(expectTable)) {
            for (let label of labels) {
                defineCell(name, label)
            }
        }
    }

    let defineCell = (name, label) => {
        it(`任務狀態表 ${name} 起點${label}(tag${label[0]}/完整任務${label[1]}/觸發任務${label[2]}): 第1輪後${expectTable[name][label][0]}, 收斂後${expectTable[name][label][1]}`, async function() {
            let fd = newCase(`${name}-${label}`)
            let o = await runScenario(fd, name, label)
            let [first, final] = expectTable[name][label]
            if (name === 'addReleaseFail') {
                //第1輪後與重試後
                assert.strict.deepEqual([o.first, o.second, o.final], [label[0] === '1' ? '111' : '011', '011', '011'])
                if (label[0] === '1') {
                    checkBrief(o.r2, { failed: [], errors: [], success: 'add' })
                }
            }
            else {
                assert.strict.equal(o.first, first, 'state after the first round')
                assert.strict.equal(o.final, final, 'state after settling')
            }
            if (name !== 'sweep') {
                checkBrief(o.r1, expectBrief(name, label))
            }
        })
    }

    //G2, 收斂後不為000者僅限已知卡死格, 且不含舊版之001(刪除階段寫tag失敗後完整任務已移除、tag卻無, 其後不再有差異而觸發任務永遠留著)
    it('任務狀態表: 收斂後不為000者皆在已知卡死格集合內, 001已修', function() {
        let stuck = new Set(['010', '011', '100', '110', '111'])
        let seen = new Set()
        for (let name of Object.keys(expectTable)) {
            for (let label of labels) {
                let final = expectTable[name][label][1]
                seen.add(final)
                assert.ok(final === '000' || stuck.has(final), `${name} ${label} -> ${final}`)
            }
        }
        assert.strict.equal(seen.has('001'), false)
        assert.strict.deepEqual([...seen].sort(), ['000', '010', '011', '100', '110', '111'])
    })

    //G1, 順序: 先寫tag(含其暫存檔之改名)、後移除完整任務之紀錄(舊版相反)
    it('刪除階段啟用防抖: 先寫tag, 後移除完整任務之紀錄', async function() {
        let fd = newCase('order')
        seed(fd, '011')
        let isTag = isTagFile(fd)
        let isActual = isActualRecord(fd)
        let log = []
        let restores = []
        for (let [name, idx] of [['writeFileSync', 0], ['renameSync', 1]]) {
            let ori = fs[name]
            fs[name] = function(...args) {
                let p = path.resolve(String(args[idx]))
                if (isTag(p)) {
                    log.push('tag')
                }
                else if (isActual(p)) {
                    log.push('actual')
                }
                return ori.apply(this, args)
            }
            restores.push(() => {
                fs[name] = ori
            })
        }
        try {
            await round(fd, 'del')
        }
        finally {
            for (let restore of restores) {
                restore()
            }
        }
        let iTag = log.indexOf('tag')
        let iActual = log.indexOf('actual')
        assert.ok(iTag >= 0 && iActual >= 0, JSON.stringify(log))
        assert.ok(iTag < iActual, `tag first: ${JSON.stringify(log)}`)
    })

    //G1, 移除完整任務失敗而還原成功: 不留孤兒tag(暫存檔亦不留), 其後差異仍在時重試收斂
    it('刪除階段移除完整任務失敗: 本次新建之tag已刪除且不留暫存檔, 下一輪(差異仍在)重試成功', async function() {
        let fd = newCase('rollback-retry')
        seed(fd, '011')
        let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
        let r1 = null
        try {
            r1 = await round(fd, 'del')
        }
        finally {
            restore()
        }
        assert.strict.deepEqual(brief(r1).failed, [`remove:${id}:${msgState}`])
        assert.strict.equal(stateOf(fd), '011')
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
        let r2 = await round(fd, 'del')
        assert.strict.deepEqual(brief(r2).success.remove, [id])
        assert.strict.equal(stateOf(fd), '101')
        assert.strict.equal(await settle(fd), '000')
    })

    //G1, 還原亦失敗: tag留著, 差異仍在時下一輪重試(tag已在, 不再新建)成功
    it('刪除階段移除與還原皆失敗: tag留著, 下一輪(差異仍在)重試後收斂', async function() {
        let fd = newCase('both-retry')
        seed(fd, '011')
        let restores = [failOn('renameSync', isActualRecord(fd), 'ENOSPC'), failOn('unlinkSync', isTagFile(fd), 'EIO')]
        let r1 = null
        try {
            r1 = await round(fd, 'del')
        }
        finally {
            for (let restore of restores) {
                restore()
            }
        }
        assert.strict.deepEqual(brief(r1).failed, [`remove:${id}:${msgState}`])
        assert.strict.deepEqual(brief(r1).errors, ['failed to write task record', 'failed to delete tag file'])
        assert.strict.equal(stateOf(fd), '111')
        let r2 = await round(fd, 'del')
        assert.strict.deepEqual(brief(r2).success.remove, [id])
        assert.strict.equal(stateOf(fd), '101')
        assert.strict.equal(await settle(fd), '000')
    })

    //G1, 原已存在之tag(含其內容)不因失敗而被刪除或改寫
    it('刪除階段移除完整任務失敗: 原已存在之tag原樣保留(內容不變)', async function() {
        let fd = newCase('keep-tag')
        seed(fd, '111')
        let before = fs.readFileSync(fpTagOf(fd), 'utf8')
        let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
        try {
            await round(fd, 'del')
        }
        finally {
            restore()
        }
        assert.strict.equal(fs.readFileSync(fpTagOf(fd), 'utf8'), before)
        assert.strict.equal(stateOf(fd), '111')
    })

    //G3, 補寫tag: 事件與tag格式
    it('補掃補寫tag: 發出proc-retake-remove之add-tag事件, tag內容格式同刪除階段所寫', async function() {
        let fd = newCase('recover-event')
        seed(fd, '001')
        let r = await round(fd, 'gone')
        assert.strict.equal(stateOf(fd), '101')
        let ev = r.msLog.info.filter((v) => v.event === 'proc-retake-remove')
        assert.strict.deepEqual(ev.map((v) => [v.id, v.from, v.msg]), [[id, 'debounce', 'add-tag']])
        let o = JSON.parse(fs.readFileSync(fpTagOf(fd), 'utf8'))
        assert.strict.deepEqual(Object.keys(o), ['time', 'hash'])
        assert.strict.equal(o.hash, '')
        assert.ok(w.istimeTZ(o.time))
        assert.strict.deepEqual(r.msLog.error, [])
    })

    //G3, 不處理之情形
    it('補掃補寫tag: 主鍵仍在最新數據與既有數據(僅完整任務紀錄被清空)者不處理', async function() {
        let fd = newCase('recover-alive')
        seed(fd, '001')
        await round(fd, 'alive')
        assert.strict.equal(stateOf(fd), '001')
    })

    it('補掃補寫tag: 主鍵僅在最新數據或僅在既有數據者不由補掃處理', async function() {
        for (let mode of ['add', 'del']) {
            let fd = newCase(`recover-${mode}`)
            seed(fd, '001')
            await runRound(fd, { timeToleranceRemove: 60000, funGetNew: async() => [{ id: 'keep', hash: 'h' }, ...(mode === 'add' ? [{ id, hash: 'h2' }] : [])], funGetCurrent: async() => [{ id: 'keep', hash: 'h' }, ...(mode === 'del' ? [{ id, hash: 'h2' }] : [])] })
            //add: 新增階段寫完整任務與觸發任務; del: 刪除階段寫tag並移除完整任務, 皆由階段處理
            assert.strict.equal(stateOf(fd), mode === 'add' ? '011' : '101')
        }
    })

    it('補掃補寫tag: 最新數據為空(no data取消)時不處理', async function() {
        let fd = newCase('recover-nodata')
        seed(fd, '001')
        let r = await runRound(fd, { timeToleranceRemove: 60000, funGetNew: async() => [], funGetCurrent: async() => [] })
        assert.strict.equal(r.endArg.msgCancel, 'no data')
        assert.strict.equal(stateOf(fd), '001')
    })

    it('補掃補寫tag: 取得數據失敗(本輪取消)時不處理', async function() {
        let fd = newCase('recover-error')
        seed(fd, '001')
        let funGetNew = async() => [{ id: 'keep', hash: 'h' }]
        let funGetCurrent = async() => {
            throw new Error('mock')
        }
        let r = await runRound(fd, { timeToleranceRemove: 60000, funGetNew, funGetCurrent })
        assert.ok(r.endArg.msgCancel.startsWith('error at '))
        assert.strict.equal(stateOf(fd), '001')
    })

    it('補掃補寫tag: 未啟用刪除防抖(timeToleranceRemove未給)時不處理, 不建立tag資料夾', async function() {
        let fd = newCase('recover-off')
        w.fsCreateFolder(fd)
        let rec = recordsOf(fd)
        rec.trigger.set(id, 'hS')
        await runRound(fd, { funGetNew: async() => [{ id: 'keep', hash: 'h' }], funGetCurrent: async() => [{ id: 'keep', hash: 'h' }], funAdd: async() => {}, funRemove: async() => {} })
        assert.strict.equal(fs.existsSync(dirsOf(fd).fdTagRemove), false)
        assert.strict.equal(recordsOf(fd).trigger.get(id), 'hS')
    })

    it('補掃補寫tag: 主鍵不可作為tag檔名者(含路徑分隔字元)不補寫, 不產生error事件, 觸發任務原樣', async function() {
        let fd = newCase('recover-badname')
        w.fsCreateFolder(fd)
        recordsOf(fd).trigger.set('a/b', 'hS')
        recordsOf(fd).trigger.set('..', 'hS')
        let r = await round(fd, 'gone')
        assert.strict.deepEqual(r.msLog.error, [])
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
        assert.strict.equal(recordsOf(fd).trigger.get('a/b'), 'hS')
        assert.strict.equal(recordsOf(fd).trigger.get('..'), 'hS')
    })

    it('補掃補寫tag: 單筆寫tag失敗記error事件(proc-coreRetake, 含主鍵), 其餘照常補寫, 本輪照常結束', async function() {
        let fd = newCase('recover-isolate')
        seed(fd, '001', 'k1')
        seed(fd, '001', 'k2')
        let restore = failOn('writeFileSync', isTagFile(fd, 'k1'), 'ENOSPC')
        let r = null
        try {
            r = await round(fd, 'gone')
        }
        finally {
            restore()
        }
        assert.strict.deepEqual([stateOf(fd, 'k1'), stateOf(fd, 'k2')], ['001', '101'])
        let errs = r.msLog.error.filter((v) => v.event === 'proc-coreRetake')
        assert.strict.deepEqual(errs.map((v) => [v.id, v.from, v.msg]), [['k1', 'debounce', 'failed to write tag file']])
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), ['k2'])
        //解除故障後下一輪補寫
        await round(fd, 'gone')
        assert.strict.deepEqual([stateOf(fd, 'k1'), stateOf(fd, 'k2')], ['101', '101'])
    })

    it('補掃補寫tag: 判定主鍵去留時之非預期錯誤(最新數據含已撤銷之Proxy)記error事件(proc-coreRetake, from為debounce), 其後之比對照常進行', async function() {
        let fd = newCase('recover-outer')
        seed(fd, '001')
        let bad = Proxy.revocable({}, {})
        bad.revoke()
        let funGetNew = async() => [{ id: 'keep', hash: 'h' }, bad.proxy]
        let funGetCurrent = async() => []
        let r = await runRound(fd, { timeToleranceRemove: 60000, funGetNew, funGetCurrent })
        let errs = r.msLog.error.filter((v) => v.event === 'proc-coreRetake' && v.from === 'debounce')
        assert.strict.equal(errs.length, 1)
        assert.ok(!('id' in errs[0]))
        assert.ok(errs[0].msg.includes('revoked'), errs[0].msg)
        assert.ok(r.msChange.some((v) => v.event === 'proc-compare'), 'the main stage goes on to compare')
        assert.strict.equal(stateOf(fd), '001')
    })

    //G3, 補寫之tag依防抖(容忍時間)收斂: 未到期不釋放, 到期後釋放
    it('補掃補寫tag: 補寫當輪與其後未到期之輪不釋放, 到期後釋放(觸發任務與tag皆移除)', async function() {
        let fd = newCase('recover-debounce')
        seed(fd, '001')
        await round(fd, 'gone')
        assert.strict.equal(stateOf(fd), '101')
        await round(fd, 'gone')
        assert.strict.equal(stateOf(fd), '101')
        ageTag(fd)
        let r = await round(fd, 'gone')
        assert.strict.equal(stateOf(fd), '000')
        assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-retake-remove').map((v) => v.msg), ['release-tag', 'done'])
    })

    //全情境全起點之狀態表(排在最後)
    defineTable()

})
