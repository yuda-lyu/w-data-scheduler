import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { keyCell as id, labels, seed, stateOf, ageTag, round, settle, failOn, isTagFile, isActualRecord, brief, runScenario, fpTagOf, itemBreakAfterCompare } from './tools/tagCell.mjs'


//規格對應(R-04 4, R-11; 使用端#刪除防抖之任務狀態):
//  G1. 刪除階段(既有數據有、最新數據無)啟用防抖時, 先寫[刪除tag]、後移除完整任務: 寫tag失敗時完整任務未動; 移除完整任務失敗時刪除本次新建之tag(原已存在之tag不刪), 該項記為失敗(failed to update task state), 其後各項照常; 自己之tag已存在而完整任務仍在者(前次殘留)先以現在時間重寫, 細節見unit-leftTag
//  G2. 任務狀態表: 〔tag有/無〕×〔完整任務有/無〕×〔觸發任務有/無〕(以'TAS'三碼表示)八種起點 × 情境(刪除階段成功/寫tag失敗/移除失敗/移除與還原皆失敗, 新增階段成功/釋放tag失敗, 補掃), 每格斷言第1輪後與收斂後之狀態與該項結果
//  G3. 補寫tag(收斂步驟, R-11 4; 全部狀態與數據有無之組合見unit-converge): 觸發任務在、完整任務與tag皆無, 且主鍵不在最新數據與既有數據者補寫tag使其經防抖收斂; 不論本輪有無差異皆執行; 最新數據為空、取數據失敗、主鍵不可作tag檔名者不處理; 未啟用刪除防抖者不寫tag而直接移除該筆紀錄
//  收斂後一律為000(數據已無該主鍵), 無永久停住之起點與情境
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

    //expectTable, 各情境各起點之[第1輪後之狀態, 收斂後之狀態]; 〔第1輪〕為該情境之階段執行一輪後, 〔收斂〕為其後再兩輪兩份數據皆無該主鍵(每輪前使tag到期)
    let expectTable = {
        //刪除階段成功: 一律移除完整任務並留tag(觸發任務在者經補掃釋放, 不在者到期後刪除tag)
        delOk: { '000': ['100', '000'], '001': ['101', '000'], '010': ['100', '000'], '011': ['101', '000'], '100': ['100', '000'], '101': ['101', '000'], '110': ['100', '000'], '111': ['101', '000'] },
        //刪除階段寫tag失敗(tag無者新建, tag有而完整任務仍在者重寫, 兩者皆寫tag): 完整任務與觸發任務維持原狀, 該項失敗; 其後由收斂步驟處理
        delTagFail: { '000': ['000', '000'], '001': ['001', '000'], '010': ['010', '000'], '011': ['011', '000'], '100': ['100', '000'], '101': ['101', '000'], '110': ['110', '000'], '111': ['111', '000'] },
        //刪除階段移除完整任務失敗: 本次新建之tag已刪除(狀態同起點); 原已存在之tag不刪; 其後由收斂步驟處理
        delRemoveFail: { '000': ['000', '000'], '001': ['001', '000'], '010': ['010', '000'], '011': ['011', '000'], '100': ['100', '000'], '101': ['101', '000'], '110': ['110', '000'], '111': ['111', '000'] },
        //刪除階段移除完整任務失敗且刪除本次新建之tag亦失敗: 留下tag, 該項失敗; 其後由收斂步驟處理
        delBothFail: { '000': ['100', '000'], '001': ['101', '000'], '010': ['110', '000'], '011': ['111', '000'], '100': ['100', '000'], '101': ['101', '000'], '110': ['110', '000'], '111': ['111', '000'] },
        //新增階段成功: 一律寫完整任務與觸發任務並釋放自己之tag; 其後兩份數據皆無該主鍵(如由使用端自行刪除), 經防抖釋放
        addOk: { '000': ['011', '000'], '001': ['011', '000'], '010': ['011', '000'], '011': ['011', '000'], '100': ['011', '000'], '101': ['011', '000'], '110': ['011', '000'], '111': ['011', '000'] },
        //新增階段釋放tag失敗(僅tag有者會釋放): 完整任務與觸發任務已寫, 該項失敗, tag留著; 下一輪(差異仍在)重試後為011, 其後同上
        addReleaseFail: { '000': ['011', '000'], '001': ['011', '000'], '010': ['011', '000'], '011': ['011', '000'], '100': ['111', '000'], '101': ['111', '000'], '110': ['111', '000'], '111': ['111', '000'] },
        //補掃(不執行階段, 兩份數據皆無該主鍵)
        sweep: { '000': ['000', '000'], '001': ['001', '000'], '010': ['010', '000'], '011': ['011', '000'], '100': ['100', '000'], '101': ['101', '000'], '110': ['110', '000'], '111': ['111', '000'] },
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
            return t0 || label[1] === '1' ? fail('remove', ['failed to write tag file']) : ok('remove')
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
                assert.strict.deepEqual([o.first, o.second, o.final], [first, '011', final])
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

    //G2, 數據已無該主鍵者收斂後一律為000: 狀態表之收斂欄不得出現其他狀態(各格之實際結果由各案驗證)
    it('任務狀態表: 各情境各起點收斂後皆為000, 無永久停住之格', function() {
        let seen = new Set()
        let num = 0
        for (let name of Object.keys(expectTable)) {
            for (let label of labels) {
                seen.add(expectTable[name][label][1])
                num++
            }
        }
        assert.strict.deepEqual([[...seen], num], [['000'], 56])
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

    //G1, 原已存在之tag不因失敗而被刪除: 完整任務仍在者其tag為前次殘留, 已以現在時間重寫, 移除失敗時保留重寫後之內容; 下一輪(差異仍在)重試成功
    it('刪除階段移除完整任務失敗: 原已存在之tag不刪, 內容為本輪重寫者, 下一輪(差異仍在)重試成功', async function() {
        let fd = newCase('keep-tag')
        seed(fd, '111')
        ageTag(fd)
        let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
        let t0 = Date.now()
        let r1 = null
        try {
            r1 = await round(fd, 'del')
        }
        finally {
            restore()
        }
        assert.strict.deepEqual(brief(r1).failed, [`remove:${id}:${msgState}`])
        assert.strict.deepEqual(brief(r1).errors, ['failed to write task record'])
        assert.strict.equal(stateOf(fd), '111')
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [id])
        let o = JSON.parse(fs.readFileSync(fpTagOf(fd), 'utf8'))
        assert.ok(new Date(o.time).getTime() >= t0 - 1000, `the time of the tag is renewed: ${o.time}`)
        let r2 = await round(fd, 'del')
        assert.strict.deepEqual(brief(r2).success.remove, [id])
        assert.strict.equal(stateOf(fd), '101')
        assert.strict.equal(await settle(fd), '000')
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
        assert.strict.deepEqual(Object.keys(o), ['time', 'hash', 'idSrc'])
        assert.strict.equal(o.hash, '')
        assert.ok(w.istimeTZ(o.time))
        assert.strict.deepEqual(r.msLog.error, [])
    })

    //G3, 主鍵仍在兩份數據者不寫tag, 改為補寫完整任務
    it('補掃補寫tag: 主鍵仍在最新數據與既有數據(僅完整任務紀錄被清空)者不寫tag, 補寫完整任務', async function() {
        let fd = newCase('recover-alive')
        seed(fd, '001')
        let r = await round(fd, 'alive')
        assert.strict.equal(stateOf(fd), '011')
        assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-retake-remove').map((v) => v.msg), ['restore-record'])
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

    it('補掃補寫tag: 未啟用刪除防抖(timeToleranceRemove未給)時不寫tag亦不建立tag資料夾, 直接移除觸發任務', async function() {
        let fd = newCase('recover-off')
        w.fsCreateFolder(fd)
        let rec = recordsOf(fd)
        rec.trigger.set(id, 'hS')
        await runRound(fd, { funGetNew: async() => [{ id: 'keep', hash: 'h' }], funGetCurrent: async() => [{ id: 'keep', hash: 'h' }], funAdd: async() => {}, funRemove: async() => {} })
        assert.strict.equal(fs.existsSync(dirsOf(fd).fdTagRemove), false)
        assert.strict.equal(recordsOf(fd).trigger.get(id), '')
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

    it('補掃補寫tag: 判定主鍵去留時之非預期錯誤(比對後讀取主鍵即拋錯)記error事件(proc-coreRetake, from為debounce, 無主鍵), 狀態不變, 其後之逐項處理照常進行', async function() {
        let fd = newCase('recover-outer')
        seed(fd, '001')
        let { item, onChange } = itemBreakAfterCompare(new Error('mock key'))
        let funGetNew = async() => [{ id: 'keep', hash: 'h' }, item]
        let funGetCurrent = async() => [item]
        let r = await runRound(fd, { timeToleranceRemove: 60000, funGetNew, funGetCurrent }, { onChange })
        assert.strict.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', from: 'debounce', msg: 'mock key' }])
        assert.strict.deepEqual(r.endArg.success.add, ['keep'])
        assert.strict.equal(stateOf(fd), '001')
    })

    it('補掃補寫tag: 數據不被比對接受(含已撤銷之Proxy)之輪不處理, 只記比對之error事件', async function() {
        let fd = newCase('recover-invalid')
        seed(fd, '001')
        let bad = Proxy.revocable({}, {})
        bad.revoke()
        let funGetNew = async() => [{ id: 'keep', hash: 'h' }, bad.proxy]
        let funGetCurrent = async() => []
        let r = await runRound(fd, { timeToleranceRemove: 60000, funGetNew, funGetCurrent })
        assert.strict.deepEqual(r.msLog.error.map((v) => v.event), ['proc-compare'])
        assert.strict.equal(r.endArg.msgCancel, 'error at proc-compare')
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
