import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import WDataScheduler from '../src/WDataScheduler.mjs'
import { dirsOf, startRound } from './tools/runScheduler.mjs'
import { dataOf, timeToleranceCell } from './tools/tagCell.mjs'
import { withConsole, withDateFail, withLinks } from './tools/mockEnv.mjs'


//規格對應(R-13, 同一行程內同一組任務紀錄資料夾同時只執行一輪):
//  V1. 後到之輪取消: 不呼叫任何使用端函數, warn事件與srLog.warn各一則, 其後發出end, end之msgCancel為同一文字而success各陣列與failed為空, 不reject
//  V2. 以兩個紀錄資料夾之實際路徑判定, 任一相同即取消, 與寫法(相對、絕對、尾端分隔、連結、大小寫)無關; 只共用fdTagRemove者不取消
//  V3. 被取消之輪不移除執行中者之登記
//  V4. 登記於補掃結束後、發出end之前移除: end監聽函數內可立即起下一輪; 前一輪以任何方式失敗者亦然
//  V5. 使用端函數永不完成者該輪不發end, 其後使用同一組資料夾之各輪皆取消, 不逾時亦不自動釋放; 他組資料夾不受影響
describe('overlap', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/overlap'
    let msgOverlap = 'another round is running with the same task record folders'
    let resCanceled = { success: { add: [], modify: [], remove: [] }, failed: [], msgCancel: msgOverlap, compare: null }

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(fd)
        return fd
    }

    //funs, 全部使用端函數, 呼叫時記入called; gate給予時funGetNew等其完成
    let funs = (called, gate = null) => {
        let d = dataOf('add')
        let o = {
            funGetNew: async () => {
                called.push('funGetNew')
                await gate
                return d.funGetNew()
            },
            funGetCurrent: async () => {
                called.push('funGetCurrent')
                return d.funGetCurrent()
            },
        }
        for (let k of ['funAdd', 'funModify', 'funRemove', 'funAfterStart', 'funBeforeEnd']) {
            o[k] = async () => {
                called.push(k)
            }
        }
        return o
    }

    //assertCanceled, 該輪為重疊而取消
    let assertCanceled = async (s, called, name = '') => {
        assert.strict.equal(await s.waitEnd(3000), true, `${name}: end must be emitted`)
        assert.strict.deepEqual(s.msChange, [{ type: 'warn', event: 'cancel-stage-main', msg: msgOverlap }], name)
        assert.strict.deepEqual(s.msLog, { info: [], warn: [{ event: 'cancel-stage-main', msg: msgOverlap }], error: [] }, name)
        assert.strict.deepEqual(s.ends, [resCanceled], name)
        assert.strict.deepEqual(s.msOrder, ['change:cancel-stage-main', 'end'], `${name}: the warning comes before end`)
        assert.strict.deepEqual(called, [], `${name}: no user function is called`)
    }

    //assertDone, 該輪照常執行並新增k
    let assertDone = async (s, name = '') => {
        assert.strict.equal(await s.waitEnd(3000), true, `${name}: end must be emitted`)
        assert.strict.deepEqual(s.ends, [{ success: { add: ['k'], modify: [], remove: [] }, failed: [], msgCancel: '', compare: { numRemove: 0, numAdd: 1, numModify: 0, numSame: 1 } }], name)
    }

    //V1
    for (let tolerance of [0, timeToleranceCell]) {
        it(`同一組資料夾同時起兩輪(timeToleranceRemove=${tolerance}): funAdd恰執行1次, 後到之輪取消`, async function() {
            let fd = newCase(`same${tolerance}`)
            let c1 = []
            let c2 = []
            let [s1, s2] = await Promise.all([
                startRound(fd, { timeToleranceRemove: tolerance, ...funs(c1) }),
                startRound(fd, { timeToleranceRemove: tolerance, ...funs(c2) }),
            ])
            await assertCanceled(s2, c2)
            await assertDone(s1)
            assert.strict.deepEqual(c1, ['funAfterStart', 'funGetNew', 'funGetCurrent', 'funAdd', 'funBeforeEnd'])
        })
    }

    it('重疊而取消: useShowLog時輸出固定文字, console拋錯不影響事件', async function() {
        let fd = newCase('console')
        let gate = w.genPm()
        let s1 = await startRound(fd, funs([], gate))
        let printed = []
        let c2 = []
        await withConsole((...args) => printed.push(args), async () => {
            await assertCanceled(await startRound(fd, { ...funs(c2), useShowLog: true }), c2)
        })
        assert.strict.deepEqual(printed, [[`${msgOverlap}, task canceled`]])
        await withConsole(() => {
            throw new Error('console broken')
        }, async () => {
            await assertCanceled(await startRound(fd, { ...funs(c2), useShowLog: true }), c2)
        })
        await withConsole((...args) => printed.push(args), async () => {
            await assertCanceled(await startRound(fd, { ...funs(c2), useShowLog: false }), c2)
        })
        assert.strict.equal(printed.length, 1)
        gate.resolve()
        await assertDone(s1)
    })

    //V2
    it('資料夾之不同寫法與只共用其一: 皆視為重疊', async function() {
        let fd = newCase('spell')
        let a = `${fd}/a`
        let s = `${fd}/s`
        let gate = w.genPm()
        let s1 = await startRound(fd, { ...funs([], gate), fdTaskCpActualSrc: a, fdTaskCpSrc: s })
        fs.mkdirSync(`${fd}/x`)
        fs.symlinkSync(path.resolve(a), `${fd}/linkA`, 'junction')
        try {
            let rows = [
                ['絕對路徑', path.resolve(a), path.resolve(s)],
                ['尾端分隔', `${a}/`, `${s}/`],
                ['含..之寫法', `${fd}/x/../a`, `${fd}/x/../s`],
                ['連結', `${fd}/linkA`, `${fd}/s-other1`],
                ['只共用完整任務紀錄', a, `${fd}/s-other2`],
                ['只共用觸發任務紀錄', `${fd}/a-other3`, s],
                ['與另一種紀錄交錯共用', s, `${fd}/s-other4`],
            ]
            if (fs.existsSync(`${fd}/A`)) {
                rows.push(['大小寫不同(不分大小寫之檔案系統)', `${fd}/A`, `${fd}/s-other5`])
            }
            for (let [name, fdTaskCpActualSrc, fdTaskCpSrc] of rows) {
                let called = []
                await assertCanceled(await startRound(fd, { ...funs(called), fdTaskCpActualSrc, fdTaskCpSrc }), called, name)
            }
        }
        finally {
            if (process.platform === 'win32') {
                fs.rmdirSync(`${fd}/linkA`)
            }
            else {
                fs.unlinkSync(`${fd}/linkA`)
            }
            assert.ok(fs.existsSync(a), 'the target of the link must be kept')
            gate.resolve()
        }
        await assertDone(s1)
    })

    it('先到之輪以連結給予紀錄資料夾: 後到者以目標位置給予仍視為重疊', async function() {
        let fd = newCase('linkFirst')
        await withLinks([[`${fd}/link`, `${fd}/target`]], async () => {
            let gate = w.genPm()
            let s1 = await startRound(fd, { ...funs([], gate), fdTaskCpActualSrc: `${fd}/link` })
            let called = []
            await assertCanceled(await startRound(fd, { ...funs(called), fdTaskCpActualSrc: `${fd}/target`, fdTaskCpSrc: `${fd}/other` }), called)
            gate.resolve()
            await assertDone(s1)
        })
    })

    it('資料夾不同, 或只共用fdTagRemove: 兩輪皆執行', async function() {
        let fd1 = newCase('diff1')
        let fd2 = newCase('diff2')
        let gate = w.genPm()
        let s1 = await startRound(fd1, { timeToleranceRemove: timeToleranceCell, ...funs([], gate) })
        await assertDone(await startRound(fd2, { timeToleranceRemove: timeToleranceCell, ...funs([]) }), 'other folders')
        await assertDone(await startRound(newCase('diff3'), { timeToleranceRemove: timeToleranceCell, ...funs([]), fdTagRemove: dirsOf(fd1).fdTagRemove }), 'shared fdTagRemove')
        gate.resolve()
        await assertDone(s1)
    })

    it('取不到實際路徑時以絕對路徑判定: 同一資料夾取消, 不同資料夾照常', async function() {
        let fd1 = newCase('noReal1')
        let fd2 = newCase('noReal2')
        let ori = fs.realpathSync

        //只令本判定所用之fsRealPath取不到(以呼叫堆疊辨認); 建構時之資料夾重疊檢查照常取得, 該檢查取不到時為建構即拒絕(見unit-folderSeparate)
        let nFail = 0
        let wrap = (fun) => (...args) => {
            if (new Error('stack').stack.includes('fsRealPathCore')) {
                nFail++
                throw Object.assign(new Error('mock'), { code: 'EIO' })
            }
            return fun.apply(fs, args)
        }
        let mock = wrap(ori)
        mock.native = wrap(ori.native)
        let gate = w.genPm()
        let opts = (fd, called, gate) => {
            let { fdTaskCpActualSrc, fdTaskCpSrc } = dirsOf(fd)
            return { ...funs(called, gate), fdTaskCpActualSrc: path.resolve(fdTaskCpActualSrc), fdTaskCpSrc: path.resolve(fdTaskCpSrc) }
        }
        let s1 = null
        let s2 = null
        let s3 = null
        let c2 = []
        fs.realpathSync = mock
        try {
            s1 = await startRound(fd1, opts(fd1, [], gate))
            s2 = await startRound(fd1, funs(c2))
            s3 = await startRound(fd2, opts(fd2, []))
        }
        finally {
            fs.realpathSync = ori
        }
        assert.strict.ok(nFail >= 6, 'both folders of the 3 rounds are affected')
        await assertCanceled(s2, c2)
        await assertDone(s3)
        gate.resolve()
        await assertDone(s1)
    })

    //V3
    it('第一輪執行中先後起第二與第三輪: 兩者皆取消; 第一輪結束後之輪照常執行', async function() {
        let fd = newCase('three')
        let gate = w.genPm()
        let s1 = await startRound(fd, funs([], gate))
        for (let i of [2, 3]) {
            let called = []
            await assertCanceled(await startRound(fd, funs(called)), called, `round ${i}`)
        }
        gate.resolve()
        await assertDone(s1)
        await assertDone(await startRound(fd, funs([])), 'the round after')
    })

    //V4
    it('end監聽函數內立即起下一輪: 照常執行', async function() {
        let fd = newCase('next')
        let pm = w.genPm()
        let ev = await WDataScheduler({ ...dirsOf(fd), useShowLog: false, timeToleranceRemove: timeToleranceCell, ...funs([]) })
        ev.on('end', () => {
            startRound(fd, { timeToleranceRemove: timeToleranceCell, ...funs([]) })
                .then(pm.resolve, pm.reject)
        })
        await assertDone(await pm)
    })

    it('補掃期間仍屬執行中: 補掃釋放tag時起之輪取消', async function() {
        let fd = newCase('duringRetake')
        w.fsCreateFolder(dirsOf(fd).fdTagRemove)
        //補掃遇不可解析之tag發出error事件, 於該時點起另一輪
        fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/bad`, '{', 'utf8')
        let called = []
        let pm = null
        let s1 = await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...funs([]) })
        s1.ev.on('change', (v) => {
            if (v.event === 'proc-coreRetake' && pm === null) {
                pm = startRound(fd, funs(called))
            }
        })
        await assertDone(s1)
        await assertCanceled(await pm, called)
    })

    it('前一輪各階段拋錯、建立紀錄前即失敗、選項無效或資料夾無法使用而reject: 其後之輪皆照常執行', async function() {
        let fd = newCase('afterFail')
        let boom = async () => {
            throw new Error('mock failure')
        }
        let badKey = {
            get id() {
                throw new Error('mock failure')
            },
        }
        let n = 0
        //next, 各次以刪除紀錄後之同一組資料夾再起一輪
        let next = async (name) => {
            n++
            await assertDone(await startRound(fd, funs([])), name)
        }
        for (let k of ['funAfterStart', 'funGetNew', 'funGetCurrent', 'funAdd', 'funBeforeEnd']) {
            let s = await startRound(fd, { ...funs([]), [k]: boom })
            assert.strict.equal(await s.waitEnd(3000), true)
            assert.strict.equal(s.msLog.error.length, 1, k)
            await next(k)
        }
        let s = await startRound(fd, { ...funs([]), funGetNew: async () => [badKey] })
        assert.strict.equal(await s.waitEnd(3000), true)
        assert.strict.equal(s.ends[0].msgCancel, 'error at proc-compare')
        await next('compare')
        await withDateFail(new Error('mock clock'), async () => {
            let s = await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...funs([]) })
            assert.strict.equal(await s.waitEnd(3000), true)
            assert.strict.equal(s.msLog.error[0].event, 'proc-coreDetect')
        })
        await next('before the records')
        await assert.rejects(startRound(fd, { ...funs([]), timeToleranceRemove: -1 }))
        await next('invalid option')
        fs.writeFileSync(`${fd}/isFile`, '', 'utf8')
        await assert.rejects(startRound(fd, { ...funs([]), fdTaskCpSrc: `${fd}/isFile` }))
        await next('invalid folder')
        assert.strict.equal(n, 9)
    })

    //V5
    it('funGetNew永不完成: 該輪不發end亦不補掃, 同一組資料夾之後續各輪取消, 他組資料夾照常', async function() {
        let fd = newCase('never')
        let s1 = await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...dataOf('add'), funGetNew: () => new Promise(() => {}) })
        for (let i of [2, 3]) {
            let called = []
            await assertCanceled(await startRound(fd, funs(called)), called, `round ${i}`)
        }
        await assertDone(await startRound(newCase('neverOther'), funs([])), 'other folders')
        assert.strict.equal(await s1.waitEnd(1500), false)
        assert.strict.deepEqual(s1.msChange.map((v) => [v.event, v.msg]), [['start', 'running...'], ['proc-callfun-getNew', 'start...']])
    })

})
