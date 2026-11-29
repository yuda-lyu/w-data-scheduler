import w from 'wsemi'
import assert from 'assert'
import { runFaultChild } from './tools/runFaultChild.mjs'


//規格對應(R-06, 使用端紀錄函數失效之隔離):
//  F1. srLog.info/warn/error同步拋錯、回傳之Promise被reject(含延後reject與非原生thenable)皆接住, 行程不因未處理之rejection結束
//  F2. 偵測流程照常完成: change事件、各紀錄函數之呼叫、end結果與任務狀態皆與紀錄函數正常時相同
//  F3. useShowLog時每次失效輸出固定訊息'srLog.<level> failed', 不回顯原錯誤; 紀錄函數正常時不輸出; useShowLog為false時不輸出
//  F4. console本身拋錯時同樣不成為未處理之rejection
//以子行程執行: 未處理之rejection於Node預設會結束行程, 子行程可如實觀察離開碼
describe('srLogFail', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/srLogFail'

    //run, 以子行程執行情境; 離開碼非0(行程被未處理之錯誤結束)即失敗
    let run = (tag, sc) => runFaultChild(fdBase, tag, sc)

    //base, 紀錄函數正常時之結果
    let base = null
    before(async function() {
        base = await run('base', {})
    })

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //failLines, 固定訊息行
    let failLines = (r) => r.lines.filter((v) => v.startsWith('srLog.'))

    it('自檢: 紀錄函數正常時三種紀錄函數皆被呼叫, 本輪完成1項失敗3項成功, 不輸出固定訊息', function() {
        assert.strict.deepEqual([...new Set(base.calls.map((v) => v.level))].sort(), ['error', 'info', 'warn'])
        assert.strict.deepEqual(base.end.success, { add: ['a2'], modify: ['m1'], remove: ['r1'] })
        assert.strict.deepEqual(base.end.failed.map((v) => v.id), ['a1'])
        assert.ok(base.calls.every((v) => v.self), 'srLog is the receiver')
        assert.strict.deepEqual(failLines(base), [])
        assert.strict.deepEqual(base.state, { a1: false, a2: true, m1: true, r1: false })
    })

    it('紀錄函數回傳resolve之Promise: 結果相同且不輸出固定訊息', async function() {
        let r = await run('okAsync', { kind: 'okAsync' })
        assert.strict.deepEqual(r.changes, base.changes)
        assert.strict.deepEqual(failLines(r), [])
    })

    for (let kind of ['sync', 'reject', 'delayed', 'thenable']) {
        for (let level of ['info', 'warn', 'error', 'all']) {
            it(`${level}紀錄函數${kind}失效: 行程不結束, 流程與結果同正常時, 每次失效輸出固定訊息`, async function() {

                let r = await run(`${kind}_${level}`, { kind, level })

                //F2
                assert.strict.deepEqual(r.changes, base.changes)
                assert.strict.deepEqual(r.calls, base.calls)
                assert.strict.deepEqual(r.end, base.end)
                assert.strict.deepEqual(r.state, base.state)

                //F3, 延後reject之訊息順序隨完成時刻, 故比對內容之多重集合
                let rr = base.calls.filter((v) => level === 'all' || v.level === level).map((v) => `srLog.${v.level} failed`)
                assert.ok(rr.length > 0, 'the failing function must be called')
                assert.strict.deepEqual(failLines(r).sort(), rr.sort())
                assert.ok(!r.lines.join('\n').includes('pw-logger-kv'), 'logger error must not be echoed')

            })
        }
    }

    it('useShowLog為false: 紀錄函數失效時不輸出任何訊息, 流程照常', async function() {
        let r = await run('quiet', { kind: 'reject', useShowLog: false })
        assert.strict.deepEqual(r.lines, [])
        assert.strict.deepEqual(r.changes, base.changes)
        assert.strict.deepEqual(r.end, base.end)
    })

    for (let kind of ['sync', 'reject']) {
        it(`console.log本身拋錯且紀錄函數${kind}失效: 行程不結束, 流程照常`, async function() {
            let r = await run(`console_${kind}`, { kind, consoleBroken: true })
            assert.strict.deepEqual(r.changes, base.changes)
            assert.strict.deepEqual(r.end, base.end)
        })
    }

})
