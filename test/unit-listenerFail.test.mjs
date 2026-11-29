import w from 'wsemi'
import assert from 'assert'
import { runFaultChild, spawnFaultChild } from './tools/runFaultChild.mjs'


//規格對應(R-07, 事件監聽函數失效之隔離):
//  L1. change與end監聽函數同步拋錯: 行程不結束, 偵測流程照常完成(紀錄用監聽函數收到之change事件、end結果、任務狀態、srLog之各階段紀錄皆與監聽函數正常時相同), 有無srLog皆然
//  L2. 未監聽error事件: 每次拋錯於srLog.error紀錄1筆{ event: 'listener-error', name: 事件名, msg: 遮憑證之訊息 }, useShowLog時console輸出'<name> listener failed'與遮罩後之錯誤; 不派發change事件(不遞迴)
//  L3. 監聽error事件: 由其收到{ fun: 'listener', name, msg: 拋出之原值, args }, 不另紀錄listener-error
//  L4. error監聽函數本身拋錯: 行程不結束, 兩個錯誤各紀錄1筆(後者name為'error'), 皆遮憑證
//  L5. useShowLog為false時不輸出console; 紀錄通道同時失效亦不影響流程
//  L6. async監聽函數之reject不攔截(README): 未自行處理者行程以非0離開; 自行處理者照常
//以子行程執行: 監聽函數之拋錯若未隔離, 於Node預設會成為未處理之錯誤而結束行程, 子行程可如實觀察離開碼
describe('listenerFail', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/listenerFail'

    let run = (tag, sc) => runFaultChild(fdBase, tag, sc)

    //masked, 監聽函數錯誤訊息之遮罩結果
    let masked = 'listener broken password=***'

    //base, 監聽函數正常時之結果; baseNoLog為未提供srLog時者
    let base = null
    let baseNoLog = null
    before(async function() {
        base = await run('base', {})
        baseNoLog = await run('baseNoLog', { noSrLog: true })
    })

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //recsOf, srLog.error收到之listener-error紀錄
    let recsOf = (r) => r.calls.filter((v) => v.event === 'listener-error')

    //others, listener-error以外之紀錄函數呼叫
    let others = (r) => r.calls.filter((v) => v.event !== 'listener-error')

    //failLines, console之監聽函數失效訊息行
    let failLines = (r) => r.lines.filter((v) => v.includes('listener failed'))

    //assertFlow, L1, 流程與監聽函數正常時相同
    let assertFlow = (r, b) => {
        assert.strict.deepEqual(r.changes, b.changes, 'change events')
        assert.strict.deepEqual(r.end, b.end, 'end result')
        assert.strict.deepEqual(r.state, b.state, 'task state')
        assert.strict.deepEqual(others(r), others(b), 'srLog calls')
        assert.strict.deepEqual(r.lines.filter((v) => v.startsWith('srLog.')), [], 'no logger failure')
        assert.ok(!r.lines.join('\n').includes('pw-listener-kv'), 'console must not carry the credential')
        assert.ok(!JSON.stringify(r.calls).includes('pw-listener-kv'), 'records must not carry the credential')
    }

    it('自檢: 基準輪含info、warn、error三類change事件, 無listener-error紀錄', function() {
        assert.strict.deepEqual([...new Set(base.changes.map((v) => v.type))].sort(), ['error', 'info', 'warn'])
        assert.strict.deepEqual(recsOf(base), [])
        assert.strict.deepEqual(base.errorEvents, [])
        assert.strict.deepEqual(baseNoLog.changes, base.changes)
        assert.strict.deepEqual(baseNoLog.calls, [])
    })

    for (let pick of ['all', 'info', 'warn', 'error']) {
        for (let noSrLog of [false, true]) {
            it(`change監聽函數於${pick}事件拋錯(${noSrLog ? '未提供' : '提供'}srLog): 行程不結束, 流程相同, 每次拋錯紀錄1筆`, async function() {

                let r = await run(`change_${pick}_${noSrLog}`, { noSrLog, listener: { on: 'change', pick, mode: 'sync' } })
                let b = noSrLog ? baseNoLog : base
                let n = base.changes.filter((v) => pick === 'all' || v.type === pick).length
                assert.ok(n > 0, 'the listener must throw at least once')

                assertFlow(r, b)

                //L2
                let rr = noSrLog ? [] : Array(n).fill({ level: 'error', event: 'listener-error', self: true, name: 'change', msg: masked })
                assert.strict.deepEqual(recsOf(r), rr)
                assert.strict.deepEqual(failLines(r), Array(n).fill(`change listener failed Error: ${masked}`))

            })
        }
    }

    it('end監聽函數拋錯: 行程不結束, 先註冊之end監聽函數收到結果, 紀錄1筆name為end', async function() {
        let r = await run('end', { listener: { on: 'end', mode: 'sync' } })
        assertFlow(r, base)
        assert.strict.deepEqual(recsOf(r), [{ level: 'error', event: 'listener-error', self: true, name: 'end', msg: masked }])
        assert.strict.deepEqual(failLines(r), [`end listener failed Error: ${masked}`])
    })

    it('監聽函數拋出字串: 紀錄與輸出同樣遮憑證', async function() {
        let r = await run('string', { listener: { on: 'change', pick: 'warn', mode: 'syncString' } })
        assertFlow(r, base)
        assert.strict.deepEqual(recsOf(r).map((v) => v.msg), [masked])
        assert.strict.deepEqual(failLines(r), [`change listener failed ${masked}`])
    })

    it('監聽error事件: 由error監聽函數收到原值與該次派發參數, 不另紀錄也不輸出', async function() {
        let r = await run('errorListener', { listener: { on: 'change', pick: 'warn', mode: 'sync' }, errorListener: 'ok' })
        assertFlow(r, base)
        assert.strict.deepEqual(r.errorEvents, [{ fun: 'listener', name: 'change', msg: 'listener broken password=pw-listener-kv', args: ['fail-items-stage-main'] }])
        assert.strict.deepEqual(recsOf(r), [])
        assert.strict.deepEqual(failLines(r), [])
    })

    it('error監聽函數本身拋錯: 行程不結束, 兩個錯誤各紀錄1筆且遮憑證', async function() {
        let r = await run('errorListenerThrows', { listener: { on: 'change', pick: 'warn', mode: 'sync' }, errorListener: 'throw' })
        assertFlow(r, base)
        assert.strict.deepEqual(recsOf(r), [
            { level: 'error', event: 'listener-error', self: true, name: 'change', msg: masked },
            { level: 'error', event: 'listener-error', self: true, name: 'error', msg: 'error listener broken token=***' },
        ])
        assert.strict.deepEqual(failLines(r), [`change listener failed Error: ${masked}`, 'error listener failed Error: error listener broken token=***'])
        assert.ok(!r.lines.join('\n').includes('tk-errlistener') && !JSON.stringify(r.calls).includes('tk-errlistener'))
    })

    it('useShowLog為false: 監聽函數拋錯只紀錄, 不輸出console', async function() {
        let r = await run('quiet', { useShowLog: false, listener: { on: 'change', pick: 'warn', mode: 'sync' } })
        assert.strict.deepEqual(r.lines, [])
        assert.strict.equal(recsOf(r).length, 1)
        assert.strict.deepEqual(r.end, base.end)
    })

    it('監聽函數拋錯而srLog.error被reject且console拋錯: 行程不結束, 流程相同, 仍嘗試紀錄', async function() {
        let r = await run('allBroken', { kind: 'reject', level: 'error', consoleBroken: true, listener: { on: 'change', pick: 'all', mode: 'sync' } })
        assert.strict.deepEqual(r.changes, base.changes)
        assert.strict.deepEqual(r.end, base.end)
        assert.strict.deepEqual(r.state, base.state)
        assert.strict.equal(recsOf(r).length, base.changes.length)
    })

    it('async監聽函數自行處理其錯誤: 流程相同, 不紀錄', async function() {
        let r = await run('asyncCaught', { listener: { on: 'change', pick: 'all', mode: 'asyncCaught' } })
        assertFlow(r, base)
        assert.strict.deepEqual(recsOf(r), [])
    })

    it('async監聽函數之reject不攔截(依README): 未自行處理時行程以非0離開', async function() {
        let r = await spawnFaultChild({ fd: `${fdBase}/asyncReject`, kind: 'ok', level: 'all', useShowLog: false, listener: { on: 'change', pick: 'all', mode: 'async' } })
        assert.ok(r.code !== 0, 'unhandled rejection of an async listener ends the process')
        assert.ok(r.err.includes('listener broken'), 'the rejection comes from the listener')
    })

})
