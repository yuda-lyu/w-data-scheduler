import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { pending, timeToleranceCell } from './tools/tagCell.mjs'


//規格對應(R-05, 無法轉為JSON之列):
//  J1. 主鍵同時在兩份數據而任一側之該筆無法轉為JSON者, 本輪整體取消(msgCancel為'error at proc-compare', 不呼叫任何使用端逐項函數, 紀錄不變); error事件之msg為固定文字, 指出取得該筆之函數, 並帶主鍵欄位; 不帶該筆之內容
//  J2. 有多筆者指出比對次序(既有數據之順序, 同一主鍵先既有後最新)之第1筆
//  J3. 只在最新數據者於funAdd成功後該項列failed, error事件之msg同為固定文字; 收斂步驟計算雜湊時失敗者亦同
//  J4. 數據本身不為比對所接受者(主鍵缺漏、重複、型別混用), 照報比對之訊息, 不帶主鍵欄位
//  J5. 原錯誤之code照帶
describe('rowJson', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/rowJson'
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

    let msgOf = (name) => `a row of ${name} can not be converted to JSON`

    //bads, 各種無法轉為JSON之欄位; secret為不得出現於事件之內容
    let secret = 'row-secret'
    let bads = {
        BigInt: () => ({ [secret]: 1n }),
        循環參照: () => {
            let o = {}
            o[secret] = o
            return { v: o }
        },
        巢狀過深: () => {
            let o = { [secret]: 1 }
            for (let i = 0; i < 20000; i++) {
                o = { o }
            }
            return { v: o }
        },
        toJSON拋錯: () => ({
            v: {
                toJSON() {
                    throw Object.assign(new Error(secret), { code: 'EROW' })
                },
            },
        }),
    }

    let good = (id, v = 1) => ({ id, v })

    let run = async (fd, itemsNew, itemsCur, o = {}, o2 = {}) => {
        let calls = []
        let fun = (mode) => async (v) => {
            calls.push(`${mode} ${v.id}`)
        }
        let r = await runRound(fd, {
            timeToleranceRemove: timeToleranceCell,
            funGetNew: async () => itemsNew,
            funGetCurrent: async () => itemsCur,
            funAdd: fun('add'),
            funModify: fun('modify'),
            funRemove: fun('remove'),
            ...o,
        }, o2)
        return { r, calls }
    }

    let assertNoSecret = (r) => {
        assert.ok(!JSON.stringify([r.msChange, r.msLog, r.endArg]).includes(secret), 'content of the row is not reported')
    }

    //J1, J5
    for (let [name, mk] of Object.entries(bads)) {
        for (let side of ['funGetNew', 'funGetCurrent']) {
            it(`${name}, 在${side}所得而主鍵同時在兩份數據: 本輪取消, 固定訊息指出其來源與主鍵`, async function() {
                let fd = newCase()
                let bad = { id: 'k', ...mk() }
                let itemsNew = [good('n'), good('m', 2), side === 'funGetNew' ? bad : good('k')]
                let itemsCur = [good('m'), good('d'), side === 'funGetCurrent' ? bad : good('k')]
                let { r, calls } = await run(fd, itemsNew, itemsCur)
                assert.deepEqual([calls, r.endArg.msgCancel, r.endArg.compare, r.endArg.failed], [[], 'error at proc-compare', null, []])
                assert.deepEqual(r.msLog.error, [{ event: 'proc-compare', id: 'k', ...(name === 'toJSON拋錯' ? { code: 'EROW' } : {}), msg: msgOf(side) }])
                assert.deepEqual([Object.keys(recordsOf(fd).actual.readKp()), Object.keys(recordsOf(fd).trigger.readKp())], [[], []])
                assertNoSecret(r)
            })
        }
    }

    //J2
    it('多筆無法轉為JSON: 指出既有數據順序之第1筆; 同一主鍵兩側皆是者指既有數據', async function() {
        let bad = (id) => ({ id, v: 1n })
        for (let [itemsNew, itemsCur, id, side] of [
            [[bad('a'), good('b'), bad('c')], [good('c'), good('b'), good('a')], 'c', 'funGetNew'],
            [[bad('a'), good('b')], [good('a'), bad('b')], 'a', 'funGetNew'],
            [[good('a'), bad('b')], [bad('a'), good('b')], 'a', 'funGetCurrent'],
            [[bad('a')], [bad('a')], 'a', 'funGetCurrent'],
            [[bad('new'), good('b')], [bad('old'), bad('b')], 'b', 'funGetCurrent'],
        ]) {
            let { r } = await run(newCase(), itemsNew, itemsCur)
            assert.deepEqual(r.msLog.error, [{ event: 'proc-compare', id, msg: msgOf(side) }])
        }
    })

    it('主鍵為數字、主鍵欄位為其他名稱者, 主鍵值在其對應之欄位', async function() {
        for (let [keyId, field, id] of [['sn', 'sn', 7], ['event', 'id', 'x']]) {
            let row = (v) => ({ [keyId]: id, v })
            let { r } = await run(newCase(), [row(1n)], [row(1)], { keyId })
            assert.deepEqual(r.msLog.error, [{ event: 'proc-compare', [field]: id, msg: msgOf('funGetNew') }])
        }
    })

    //J3
    for (let [name, mk] of Object.entries(bads)) {
        if (name === '巢狀過深') {
            continue //JSON.stringify可處理, 只有兩份數據皆有而比對時才失敗(J1)
        }
        it(`${name}, 只在最新數據: funAdd成功後該項失敗, 固定訊息, 完整任務留註記值, 其餘照常`, async function() {
            let fd = newCase()
            let { r, calls } = await run(fd, [{ id: 'k', ...mk() }, good('n')], [])
            assert.deepEqual([calls, r.endArg.success.add], [['add k', 'add n'], ['n']])
            assert.deepEqual(r.endArg.failed.map((v) => [v.id, v.msg]), [['k', 'failed to update task state']])
            assert.deepEqual(r.msLog.error, [{ event: 'proc-add-callfun-add', id: 'k', ...(name === 'toJSON拋錯' ? { code: 'EROW' } : {}), msg: msgOf('funGetNew') }])
            assert.deepEqual([recordsOf(fd).actual.get('k'), recordsOf(fd).trigger.get('k')], [pending, ''])
            assertNoSecret(r)
        })
    }

    it('只在既有數據而無法轉為JSON者: 照常移除, 無錯誤', async function() {
        let { r, calls } = await run(newCase(), [good('n')], [good('n'), { id: 'k', v: 1n }])
        assert.deepEqual([calls, r.endArg.success.remove, r.msLog.error], [['remove k'], ['k'], []])
    })

    it('比對後才無法轉為JSON: 變更階段該項失敗, 收斂步驟記該主鍵之error事件; 皆為固定訊息並指出來源', async function() {
        //late, 比對完成後才拋錯之欄位
        let broken = false
        let late = (id, v) => ({
            id,
            v: {
                toJSON() {
                    if (broken) {
                        throw new Error(secret)
                    }
                    return v
                },
            },
        })
        let onChange = (v) => {
            if (v.event === 'proc-compare' && v.msg === 'done') {
                broken = true
            }
        }
        let fd = newCase()
        let rec = recordsOf(fd)
        rec.trigger.set('same', 'h') //完整任務不在: 由最新數據之該筆計算
        rec.trigger.set('part', 'h') //完整任務不在而兩份內容不同: 由既有數據之該筆計算
        rec.actual.set('pend', pending) //註記值: 由既有數據之該筆計算
        rec.trigger.set('pend', 'h')
        let { r } = await run(fd, [late('same', 1), late('pend', 1), late('part', 1)], [late('same', 1), late('pend', 1), late('part', 2)], {}, { onChange })
        let errs = r.msLog.error.map((v) => [v.event, v.id, v.msg])
        assert.deepEqual(errs.filter((v) => v[0] === 'proc-coreRetake').sort(), [
            ['proc-coreRetake', 'part', msgOf('funGetCurrent')],
            ['proc-coreRetake', 'pend', msgOf('funGetCurrent')],
            ['proc-coreRetake', 'same', msgOf('funGetNew')],
        ])
        assert.deepEqual(errs.filter((v) => v[0] !== 'proc-coreRetake'), [['proc-diff-callfun-modify', 'part', msgOf('funGetNew')]])
        assert.deepEqual(r.endArg.failed.map((v) => [v.id, v.mode, v.msg]), [['part', 'modify', 'failed to update task state']])
        assertNoSecret(r)
    })

    //J4
    it('數據本身不為比對所接受(不論另有無法轉為JSON之筆): 照報比對之訊息, 不帶主鍵欄位', async function() {
        let bad = { id: 'k', v: 1n }
        let cases = [
            [[bad, { v: 1 }], [good('k')], 'invalid ltdtNew[1]: must have the primary key as an own field'],
            [[good('k')], [bad, { v: 1 }], 'invalid ltdtOld[1]: must have the primary key as an own field'],
            [[{ v: 1n }], [good('k')], 'invalid ltdtNew[0]: must have the primary key as an own field'],
            [[good('k')], [good('k'), good('k')], 'invalid ltdtOld[1]: must have a unique primary key (duplicated with ltdtOld[0])'],
            [[good('1')], [good(1)], 'invalid ltdtNew[0]: must not have a primary key that mixes a number and a string of the same text (conflicts with ltdtOld[0])'],
        ]
        for (let [itemsNew, itemsCur, msg] of cases) {
            let { r, calls } = await run(newCase(), itemsNew, itemsCur)
            assert.deepEqual([r.msLog.error, calls, r.endArg.msgCancel], [[{ event: 'proc-compare', msg }], [], 'error at proc-compare'])
        }
    })

})
