import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { failOn, fpTagOf, isActualRecord, itemOf, pending, timeToleranceCell } from './tools/tagCell.mjs'
import { eventsOf, hashOf, mkWorld, optOf, roundAt, tBase } from './tools/world.mjs'


//規格對應(R-09 2, 啟用刪除防抖而主鍵值不可作為tag檔名者):
//  W1. 該主鍵不等待: 於各階段與收斂步驟之處置(使用端函數之呼叫、兩紀錄之終點、結果、事件)皆與未啟用刪除防抖者相同, 不寫任何tag檔
//  W2. 移除其觸發任務之輪發出恰1則warn事件(固定文字, 不列入訊息之主鍵值在主鍵欄位); 未啟用刪除防抖者不發, 未移除觸發任務者不發
//  W3. 刪除階段先移除觸發任務後移除完整任務; 任一寫入失敗者該項列failed, 其後之輪由收斂步驟移除所餘之紀錄, 不再呼叫funRemove
//  W4. 容許時間於各輪之間改變(0與大於0互換)後, 不留下無人處理之紀錄
//  W5. 可作為tag檔名而與既有tag只差大小寫者不屬此類, 仍依其自己之規則(不呼叫funRemove而該項失敗)
describe('noWait', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/noWait'
    let num = 0

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = () => {
        num++
        let fd = `${fdBase}/${num}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(dirsOf(fd).fdTagRemove)
        return fd
    }

    let t0 = tBase
    let msgState = 'failed to update task state'
    let msgWarn = 'key value can not be used as a tag file name, removed without waiting'

    //keys, 各平台皆不合者與僅Windows不合者(保留裝置名、尾端為點、冒號)
    let isWin = process.platform === 'win32'
    let keys = ['a/b', '..', ...(isWin ? ['con', 'nul.txt', 'x.', 'a:b'] : [])]

    //warnOf, W2之事件; from只在收斂步驟
    let warnOf = (id, from) => ({
        event: from ? 'proc-retake-remove' : 'proc-remove-callfun-remove',
        id,
        ...(from ? { from: 'debounce' } : {}),
        msg: msgWarn,
    })

    //snap, 兩紀錄之內容
    let snap = (fd, id) => [recordsOf(fd).actual.get(id), recordsOf(fd).trigger.get(id)]

    //seedRec, label為〔完整任務, 觸發任務〕兩碼, 完整任務為'p'者為註記值
    let seedRec = (fd, label, id, hash) => {
        let rec = recordsOf(fd)
        if (label[0] !== '0') {
            rec.actual.set(id, label[0] === 'p' ? pending : hash)
        }
        if (label[1] === '1') {
            rec.trigger.set(id, hash)
        }
    }

    //lsTag
    let lsTag = (fd) => fs.readdirSync(dirsOf(fd).fdTagRemove)

    //data, 使用端數據之五種情形〔最新數據有無, 既有數據有無, 既有數據之該筆(未給者與最新者相同)〕
    let data = {
        gone: [false, false],
        same: [true, true],
        diff: [true, true, { ver: 0 }],
        onlyNew: [true, false],
        onlyOld: [false, true],
    }

    //cell, 自起點執行一輪, 回傳可比對之結果
    let cell = async (id, where, label, timeToleranceRemove) => {
        let fd = newCase()
        let [hasNew, hasCur, o] = data[where]
        let world = mkWorld(hasNew, hasCur, id, { ...itemOf(id), ...o })
        seedRec(fd, label, id, 'h0')
        let r = await roundAt(t0, fd, world, { timeToleranceRemove })
        return {
            res: { snap: snap(fd, id), calls: world.calls, end: r.endArg, events: eventsOf(r, id).filter((v) => !v.endsWith(msgWarn)), errors: r.msLog.error },
            warns: r.msLog.warn,
            tags: lsTag(fd),
            hadTrigger: label[1] === '1',
        }
    }

    //W1, W2
    for (let id of keys) {
        it(`主鍵'${id}': 五種數據情形與六種紀錄起點, 結果皆與未啟用刪除防抖者相同, 不寫tag, 移除時發1則warn`, async function() {
            for (let where of Object.keys(data)) {
                for (let label of ['00', '01', '10', '11', 'p0', 'p1']) {
                    let name = `${where} ${label}`
                    let off = await cell(id, where, label, 0)
                    let on = await cell(id, where, label, timeToleranceCell)
                    assert.deepEqual(on.res, off.res, name)
                    assert.deepEqual([on.res.end.failed, on.res.errors, on.tags, off.warns], [[], [], [], []], name)
                    let expected = []
                    if (where === 'onlyOld') {
                        expected = [warnOf(id)]
                    }
                    else if (where === 'gone' && on.hadTrigger) {
                        expected = [warnOf(id, true)]
                    }
                    assert.deepEqual(on.warns, expected, name)
                }
            }
        })
    }

    //W1之終點, 以固定期望值釘住(不只與未啟用者互相比對)
    it('主鍵不可作為tag檔名之終點: 移除者兩紀錄皆清空, 新增與變更者寫入新值, 已殘留者由收斂步驟移除', async function() {
        let id = 'a/b'
        let hash = hashOf(itemOf(id))
        for (let [where, label, expected, calls, events] of [
            ['onlyOld', '11', ['', ''], ['remove a/b'], ['remove:start...', 'remove:done']],
            ['onlyNew', '00', [hash, hash], ['add a/b'], ['add:start...', 'add:done']],
            ['diff', '11', [hash, hash], ['modify a/b'], ['modify:start...', 'modify:done']],
            ['gone', '11', ['', ''], [], ['retake:remove-record']],
            ['gone', 'p1', ['', ''], [], ['retake:remove-record']],
            ['gone', '10', ['', ''], [], ['retake:remove-record']],
        ]) {
            let r = await cell(id, where, label, timeToleranceCell)
            assert.deepEqual([r.res.snap, r.res.calls, r.res.events], [expected, calls, events], `${where} ${label}`)
        }
    })

    //W2
    it('warn事件於change事件與srLog.warn皆發出, 位於移除觸發任務之後、done之前; 主鍵值只在主鍵欄位', async function() {
        let fd = newCase()
        seedRec(fd, '11', 'a/b', 'h0')
        let world = mkWorld(false, true, 'a/b')
        let r = await roundAt(t0, fd, world)
        let ms = r.msChange.filter((v) => v.id === 'a/b').map((v) => [v.type, v.msg])
        assert.deepEqual(ms, [['info', 'start...'], ['warn', msgWarn], ['info', 'done']])
        assert.deepEqual(r.msChange.filter((v) => v.type === 'warn'), [{ type: 'warn', ...warnOf('a/b') }])
        assert.deepEqual(r.endArg.success.remove, ['a/b'])
        //其後之輪無事
        let r2 = await roundAt(t0 + 1000, fd, world)
        assert.deepEqual([eventsOf(r2, 'a/b'), r2.msLog.warn, snap(fd, 'a/b')], [[], [], ['', '']])
    })

    it('容許時間為最小之1毫秒: 仍屬啟用刪除防抖, 刪除階段與收斂步驟移除觸發任務時皆發1則warn', async function() {
        for (let [where, from] of [['onlyOld', false], ['gone', true]]) {
            let o = await cell('a/b', where, '11', 1)
            assert.deepEqual([o.warns, o.res.snap, o.tags], [[warnOf('a/b', from)], ['', ''], []], where)
        }
    })

    it('可作為tag檔名之主鍵與不可者同輪移除: 前者照常等待, 後者不等待, 互不影響', async function() {
        let fd = newCase()
        for (let id of ['k', 'a/b']) {
            seedRec(fd, '11', id, 'h0')
        }
        let removed = []
        let r = await runRound(fd, {
            timeToleranceRemove: timeToleranceCell,
            funGetNew: async () => [itemOf('keep')],
            funGetCurrent: async () => [itemOf('keep'), itemOf('k'), itemOf('a/b')],
            funRemove: async (v) => {
                removed.push(v.id)
            },
        })
        assert.deepEqual([removed, r.endArg.success.remove, r.endArg.failed], [['k', 'a/b'], ['k', 'a/b'], []])
        assert.deepEqual([snap(fd, 'k'), snap(fd, 'a/b'), lsTag(fd)], [['', 'h0'], ['', ''], ['k']])
        assert.deepEqual(r.msLog.warn, [warnOf('a/b')])
    })

    it('funRemove失敗: 兩紀錄不變, 不發warn, 該項列funRemove failed', async function() {
        let fd = newCase()
        seedRec(fd, '11', 'a/b', 'h0')
        let r = await roundAt(t0, fd, mkWorld(false, true, 'a/b'), {
            funRemove: async () => {
                throw new Error('boom')
            },
        })
        assert.deepEqual([snap(fd, 'a/b'), r.endArg.failed.map((v) => v.msg), eventsOf(r, 'a/b')], [['h0', 'h0'], ['funRemove failed'], ['remove:start...', 'remove-error:boom']])
        assert.deepEqual(r.msLog.warn.filter((v) => v.msg === msgWarn), [])
    })

    //W3
    let isTriggerRecord = (fd) => {
        let fp = path.resolve(`${dirsOf(fd).fdTaskCpSrc}/fpHash.json`)
        return (p) => p === fp
    }
    for (let [name, isTarget, after, warns1, warns2] of [
        ['移除觸發任務', isTriggerRecord, ['h0', 'h0'], [], [warnOf('a/b', true)]],
        ['移除完整任務', isActualRecord, ['h0', ''], [warnOf('a/b')], []],
    ]) {
        it(`刪除階段${name}之寫入失敗: 該項失敗, 下輪由收斂步驟移除所餘紀錄而不再呼叫funRemove, 合計1則warn`, async function() {
            let fd = newCase()
            seedRec(fd, '11', 'a/b', 'h0')
            let world = mkWorld(false, true, 'a/b')
            let restore = failOn('renameSync', isTarget(fd), 'ENOSPC')
            let r = null
            try {
                r = await roundAt(t0, fd, world)
            }
            finally {
                restore()
            }
            let isWarn = (v) => v.msg === msgWarn
            assert.deepEqual([snap(fd, 'a/b'), r.endArg.failed.map((v) => [v.id, v.msg]), r.endArg.success.remove], [after, [['a/b', msgState]], []])
            assert.deepEqual(r.msLog.warn.filter(isWarn), warns1)
            let r2 = await roundAt(t0 + 1000, fd, world)
            assert.deepEqual([snap(fd, 'a/b'), world.calls, r2.msLog.warn.filter(isWarn), r2.msLog.error], [['', ''], ['remove a/b'], warns2, []])
        })
    }

    it('收斂步驟移除觸發任務之寫入失敗: 記error事件, 兩紀錄不變且不發warn, 下輪再試而成功', async function() {
        let fd = newCase()
        seedRec(fd, '11', 'a/b', 'h0')
        let world = mkWorld(false, false, 'a/b')
        let restore = failOn('renameSync', isTriggerRecord(fd), 'ENOSPC')
        let r = null
        try {
            r = await roundAt(t0, fd, world)
        }
        finally {
            restore()
        }
        assert.deepEqual([snap(fd, 'a/b'), r.msLog.warn], [['h0', 'h0'], []])
        assert.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', id: 'a/b', from: 'debounce', code: 'ENOSPC', msg: 'failed to write task record' }])
        let r2 = await roundAt(t0 + 1000, fd, world)
        assert.deepEqual([snap(fd, 'a/b'), r2.msLog.warn, r2.msLog.error], [['', ''], [warnOf('a/b', true)], []])
    })

    //W4
    it('容許時間由0改為大於0再改回0: 各輪之新增、變更、移除皆成功, 每次移除後兩紀錄皆清空', async function() {
        let id = 'a/b'
        let fd = newCase()
        let world = mkWorld(true, false, id)
        let hash = hashOf(itemOf(id))
        let step = async (t, timeToleranceRemove, src, expected, numWarn) => {
            world.src = [itemOf('keep'), ...src]
            let r = await roundAt(t0 + t, fd, world, { timeToleranceRemove })
            assert.deepEqual([snap(fd, id), r.endArg.failed, r.msLog.error, r.msLog.warn.length], [expected, [], [], numWarn], `t=${t}`)
        }
        await step(0, 0, [itemOf(id)], [hash, hash], 0)
        await step(1000, timeToleranceCell, [itemOf(id)], [hash, hash], 0)
        await step(2000, timeToleranceCell, [], ['', ''], 1)
        await step(3000, timeToleranceCell, [itemOf(id)], [hash, hash], 0)
        await step(4000, 0, [], ['', ''], 0)
        await step(5000, 0, [itemOf(id)], [hash, hash], 0)
        await step(6000, 0, [], ['', ''], 0)
        assert.deepEqual(world.calls, ['add a/b', 'remove a/b', 'add a/b', 'remove a/b', 'add a/b', 'remove a/b'])
        assert.deepEqual(lsTag(fd), [])
    })

    it('未啟用時刪除中途失敗而留下紀錄, 其後啟用刪除防抖: 收斂步驟移除之', async function() {
        for (let [isTarget, numWarn] of [[isTriggerRecord, 1], [isActualRecord, 0]]) {
            let fd = newCase()
            seedRec(fd, '11', 'a/b', 'h0')
            let world = mkWorld(false, true, 'a/b')
            let restore = failOn('renameSync', isTarget(fd), 'ENOSPC')
            try {
                await roundAt(t0, fd, world, { timeToleranceRemove: 0 })
            }
            finally {
                restore()
            }
            let r = await roundAt(t0 + 1000, fd, world)
            assert.deepEqual([snap(fd, 'a/b'), r.msLog.warn.length, r.msLog.error], [['', ''], numWarn, []])
        }
    })

    //W5
    it('與既有tag只差大小寫之主鍵: 不呼叫funRemove而該項失敗, 兩紀錄不變, 不以不等待處理', async function() {
        let fd = newCase()
        fs.writeFileSync(fpTagOf(fd, 'A1'), JSON.stringify({ time: '2999-01-01T00:00:00Z', hash: '' }), 'utf8')
        if (!fs.existsSync(fpTagOf(fd, 'a1'))) {
            this.skip() //檔案系統分大小寫者兩主鍵為不同檔, 無此情形
        }
        seedRec(fd, '11', 'a1', 'h0')
        let world = mkWorld(false, true, 'a1')
        let r = await roundAt(t0, fd, world)
        assert.deepEqual([world.calls, snap(fd, 'a1'), r.endArg.failed.map((v) => [v.id, v.msg])], [[], ['h0', 'h0'], [['a1', msgState]]])
        assert.deepEqual(r.msLog.error, [{ event: 'proc-remove-callfun-remove', id: 'a1', msg: 'tag file of another key differs only by letter case' }])
        assert.deepEqual(r.msLog.warn.filter((v) => v.msg === msgWarn), [])
    })

    it('tag資料夾無法列舉: 不可作為tag檔名之主鍵照常移除, 可作為者不呼叫funRemove而失敗', async function() {
        let fd = newCase()
        for (let id of ['k', 'a/b']) {
            seedRec(fd, '11', id, 'h0')
        }
        let world = mkWorld(false, true, 'a/b')
        world.cur.push(itemOf('k'))
        let restore = failOn('readdirSync', (p) => p === path.resolve(dirsOf(fd).fdTagRemove), 'EIO')
        let r = null
        try {
            r = await runRound(fd, optOf(world))
        }
        finally {
            restore()
        }
        assert.deepEqual([world.calls, r.endArg.success.remove, r.endArg.failed.map((v) => v.id)], [['remove a/b'], ['a/b'], ['k']])
        assert.deepEqual([snap(fd, 'a/b'), snap(fd, 'k')], [['', ''], ['h0', 'h0']])
    })

})
