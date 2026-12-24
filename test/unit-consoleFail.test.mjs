import w from 'wsemi'
import assert from 'assert'
import { dirsOf, startRound } from './tools/runScheduler.mjs'
import { seed, dataOf, timeToleranceCell } from './tools/tagCell.mjs'
import { withConsole, withDateFail, withFsFail } from './tools/mockEnv.mjs'


//規格對應(R-07, console輸出之隔離; useShowLog為true):
//  C1. console拋錯時, 事件序列、srLog紀錄、end結果(含msgCancel)與任務流程皆與console正常時相同, 無未處理之rejection
//  C2. 各錯誤出口於console正常時輸出該錯誤, 階段取消時另輸出一則固定文字
describe('consoleFail', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/consoleFail'
    let unhandled = []
    let onUnhandled = (err) => {
        unhandled.push(err)
    }

    before(() => {
        process.on('unhandledRejection', onUnhandled)
    })

    after(() => {
        process.removeListener('unhandledRejection', onUnhandled)
        w.fsDeleteFolder(fdBase)
    })

    let boom = async () => {
        throw new Error('mock failure')
    }

    let badKey = {
        get id() {
            throw new Error('mock failure')
        },
        hash: 'h',
    }

    let canceled = 'error occurred, task canceled'

    //cases, wrap為注入之環境; printed為console正常時之輸出(錯誤以其訊息表示); errors為error事件之[事件名, 訊息]; msgCancel為end之取消訊息
    let cases = [
        { name: 'funAfterStart拋錯', opt: { funAfterStart: boom }, printed: ['mock failure', canceled, canceled], errors: [['proc-callfun-afterStart', 'mock failure']], msgCancel: 'error at proc-callfun-afterStart' },
        { name: 'funGetNew拋錯', opt: { funGetNew: boom }, printed: ['mock failure', canceled, canceled], errors: [['proc-callfun-getNew', 'mock failure']], msgCancel: 'error at proc-callfun-getNew' },
        { name: 'funGetCurrent拋錯', opt: { funGetCurrent: boom }, printed: ['mock failure', canceled, canceled], errors: [['proc-callfun-getCurrent', 'mock failure']], msgCancel: 'error at proc-callfun-getCurrent' },
        { name: '無數據', opt: { funGetNew: async () => [] }, printed: ['invalid data, task canceled'], errors: [], msgCancel: 'no data' },
        { name: '比對拋錯', opt: { timeToleranceRemove: 0, funGetNew: async () => [badKey] }, printed: ['mock failure', canceled, canceled], errors: [['proc-compare', 'mock failure']], msgCancel: 'error at proc-compare' },
        { name: 'funBeforeEnd拋錯', opt: { funBeforeEnd: boom }, printed: ['mock failure', canceled], errors: [['proc-callfun-beforeEnd', 'mock failure']], msgCancel: 'no difference' },
        { name: '建立紀錄前即失敗', wrap: (fd, fun) => withDateFail(new Error('mock failure'), fun), printed: ['mock failure'], errors: [['proc-coreDetect', 'mock failure']], msgCancel: '' },
        { name: 'tag資料夾無法列舉', wrap: (fd, fun) => withFsFail('readdirSync', dirsOf(fd).fdTagRemove, new Error('mock failure'), fun), printed: ['failed to read tag folder'], errors: [['proc-coreRetake', 'failed to read tag folder']], msgCancel: 'no difference' },
        { name: '逐項處理拋錯', opt: { ...dataOf('add'), funAdd: boom }, printed: ['mock failure'], errors: [['proc-add-callfun-add', 'mock failure']], msgCancel: '' },
    ]

    for (let i = 0; i < cases.length; i++) {
        let c = cases[i]
        it(`${c.name}: console拋錯時之事件、紀錄與結果與console正常時相同`, async function() {

            let run = async (tag, fnLog) => {
                let fd = `${fdBase}/${i}-${tag}`
                w.fsDeleteFolder(fd)
                seed(fd, '000')
                let wrap = c.wrap || ((fd, fun) => fun())
                return withConsole(fnLog, () => wrap(fd, async () => {
                    let s = await startRound(fd, { useShowLog: true, timeToleranceRemove: timeToleranceCell, ...dataOf('gone'), ...c.opt })
                    assert.strict.equal(await s.waitEnd(3000), true, 'end must be emitted')
                    return s
                }))
            }

            //C2
            let printed = []
            let s1 = await run('ok', (v) => {
                printed.push(v instanceof Error ? v.message : v)
            })
            assert.strict.deepEqual(printed, c.printed)
            assert.strict.deepEqual(s1.msLog.error.map((v) => [v.event, v.msg]), c.errors)
            assert.strict.deepEqual(s1.ends.map((v) => v.msgCancel), [c.msgCancel])

            //C1
            let num = 0
            let s2 = await run('bad', () => {
                num++
                throw new Error('console broken')
            })
            assert.strict.equal(num, c.printed.length)
            assert.strict.deepEqual(s2.msChange, s1.msChange)
            assert.strict.deepEqual(s2.msLog, s1.msLog)
            assert.strict.deepEqual(s2.ends, s1.ends)
            await w.delay(10)
            assert.strict.deepEqual(unhandled, [])
        })
    }

    it('useShowLog為false: 各錯誤皆不輸出至console', async function() {
        let num = 0
        await withConsole(() => {
            num++
        }, async () => {
            for (let i = 0; i < cases.length; i++) {
                let fd = `${fdBase}/${i}-off`
                w.fsDeleteFolder(fd)
                seed(fd, '000')
                let wrap = cases[i].wrap || ((fd, fun) => fun())
                await wrap(fd, async () => {
                    let s = await startRound(fd, { useShowLog: false, timeToleranceRemove: timeToleranceCell, ...dataOf('gone'), ...cases[i].opt })
                    await s.waitEnd(3000)
                })
            }
        })
        assert.strict.equal(num, 0)
    })

})
