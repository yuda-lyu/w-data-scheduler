import fs from 'fs'
import w from 'wsemi'
import assert from 'assert'
import { startRound, runRound } from './tools/runScheduler.mjs'
import { seed, ageTag, stateOf, dataOf, fpTagOf, timeToleranceCell } from './tools/tagCell.mjs'
import { withDate, withDateFail, withTimerLog } from './tools/mockEnv.mjs'


//規格對應(R-08, 補掃之時點; 時間欄位之格式):
//  O1. 啟用刪除防抖而無tag時, 單輪無固定等待, 事件序列與未啟用者相同
//  O2. 補掃於主階段結束後執行, 不論主階段快慢: 主鍵於本輪再現者由新增階段釋放其tag, 未再現而tag已到期者由補掃釋放
//  O3. 本輪未取得最新數據者(funAfterStart拋錯、funGetNew拋錯、回傳非陣列或無數據、最新數據未通過比對之檢查), 不釋放到期之tag, 任務狀態不變; 其後取得最新數據之輪才釋放
//  O4. 主階段於建立任務紀錄前即失敗者, 補掃直接結束, 隨即發出end, 任務狀態不變
//  O5. end於補掃之後才發出
//  O6. timeRunStart、timeRunEnd為本地時區之'YYYY-MM-DDTHH:mm:ss±HH:mm', timeRunSpent為捨去小數之秒數加's'
//  O7. 補掃以本輪起始時刻(主階段開始前)判定tag是否到期, 主階段之耗時不算進容許時間: 前一輪之tag於主階段執行期間才到期者留待下一輪, 該主鍵於其間再現即取消待刪
//  O8. 本輪才寫入之tag不於同輪釋放, 不論容許時間多短、主階段多慢或系統時間是否被調整
//  本檔不以實際耗時斷言固定秒數: 有無固定等待看流程所排之計時器(withTimerLog), 時間欄位用暫換之時鐘(withDate); 等待end之上限只供防懸置
describe('retakeOrder', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/retakeOrder'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    //seqOf, 除使用端取數據與比對以外之事件序列, 帶欄位from者於主鍵後加'@<from>'
    let seqOf = (ms) => {
        return ms
            .filter((v) => !['start', 'proc-callfun-getNew', 'proc-callfun-getCurrent', 'proc-compare'].includes(v.event) || v.type === 'error')
            .map((v) => `${v.event}${v.id ? `#${v.id}` : ''}${v.from ? `@${v.from}` : ''}:${v.msg}`)
    }

    let msRelease = ['proc-retake-remove#k@debounce:release-tag', 'proc-retake-remove#k@debounce:done']
    let msNoDiff = ['cancel-stage-main:no difference', 'end:done']

    //runExpired, 起點為tag(已到期)與觸發任務皆有而完整任務無('101'), 執行一輪, 回傳事件序列與終點狀態; end發出時之狀態另記(O5)
    let runExpired = async (tag, mode, opt = {}) => {
        let fd = newCase(tag)
        seed(fd, '101')
        ageTag(fd)
        let s = await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...dataOf(mode), ...opt })
        let atEnd = null
        s.ev.on('end', () => {
            atEnd = { state: stateOf(fd), num: s.msChange.length }
        })
        assert.strict.equal(await s.waitEnd(), true)
        assert.strict.deepEqual(atEnd, { state: stateOf(fd), num: s.msChange.length }, 'end is emitted after the retake')
        assert.strict.equal(s.ends.length, 1)
        return { seq: seqOf(s.msChange), state: stateOf(fd) }
    }

    //slow, 延遲後才回傳
    let slow = (mode, ms) => async () => {
        await w.delay(ms)
        return dataOf(mode).funGetNew()
    }

    //checkNoWait, 流程所排之計時器只有脫勾用之極短延遲, 無固定等待或輪詢
    let checkNoWait = (log) => {
        assert.ok(log.length > 0, 'the timers of the round are recorded')
        assert.ok(Math.max(...log) <= 10, `no fixed wait: ${JSON.stringify(log)}`)
    }

    it('啟用刪除防抖而tag資料夾為空: 單輪無固定等待, 事件序列與未啟用者相同', async function() {
        let r0 = await runRound(newCase('off'), dataOf('gone'))
        let { r, log } = await withTimerLog(() => runRound(newCase('on'), { timeToleranceRemove: timeToleranceCell, ...dataOf('gone') }))
        assert.strict.deepEqual(r.msChange, r0.msChange)
        assert.strict.deepEqual(seqOf(r0.msChange), msNoDiff)
        checkNoWait(log)
    })

    it('主階段於建立任務紀錄前即失敗: 隨即發出end(無固定等待), 恰一則proc-coreDetect之error事件, 到期tag與紀錄不變', async function() {
        let fd = newCase('beforeRecord')
        seed(fd, '101')
        ageTag(fd)
        let called = []
        let msGuard = 30000
        let { r, log } = await withTimerLog(() => withDateFail(new Error('mock clock'), async () => {
            let s = await startRound(fd, {
                timeToleranceRemove: timeToleranceCell,
                ...dataOf('gone'),
                funAfterStart: async () => called.push('funAfterStart'),
                funBeforeEnd: async () => called.push('funBeforeEnd'),
            })
            return { b: await s.waitEnd(msGuard), s }
        }))
        assert.strict.equal(r.b, true, 'end must be emitted')
        checkNoWait(log.filter((ms) => ms !== msGuard))
        assert.strict.deepEqual(r.s.msChange, [{ type: 'error', event: 'proc-coreDetect', msg: 'mock clock' }])
        assert.strict.deepEqual(r.s.ends, [{ success: { add: [], modify: [], remove: [] }, failed: [], msgCancel: '', compare: null }])
        assert.strict.deepEqual(called, [])
        assert.strict.equal(stateOf(fd), '101')
    })

    it('funGetNew耗時1300毫秒而主鍵未再現: 補掃於主階段之後釋放', async function() {
        let r = await runExpired('slowGone', 'gone', { funGetNew: slow('gone', 1300) })
        assert.strict.deepEqual(r, { seq: [...msNoDiff, ...msRelease], state: '000' })
    })

    it('funGetNew耗時1300毫秒而主鍵再現: 由新增階段釋放tag, 補掃無事', async function() {
        let r = await runExpired('slowAdd', 'add', { funGetNew: slow('add', 1300) })
        assert.strict.deepEqual(r, {
            seq: ['proc-add-callfun-add#k:start...', 'proc-add-callfun-add#k:release-tag', 'proc-add-callfun-add#k:done', 'end:done'],
            state: '011',
        })
    })

    it('函數快而主鍵未再現: 主階段之end紀錄後補掃釋放', async function() {
        let r = await runExpired('fastGone', 'gone')
        assert.strict.deepEqual(r, { seq: [...msNoDiff, ...msRelease], state: '000' })
    })

    it('函數快而主鍵同輪再現: 由新增階段釋放tag, 補掃無事', async function() {
        let r = await runExpired('fastAdd', 'add')
        assert.strict.deepEqual(r, {
            seq: ['proc-add-callfun-add#k:start...', 'proc-add-callfun-add#k:release-tag', 'proc-add-callfun-add#k:done', 'end:done'],
            state: '011',
        })
    })

    //O3
    let dup = [{ id: 'x', hash: 'h' }, { id: 'x', hash: 'h' }] //不含待刪之主鍵, 只能因比對不接受而不釋放
    let boom = async () => {
        throw new Error('mock failure')
    }
    let early = [
        {
            name: 'funGetNew拋錯',
            tag: 'getNewFail',
            opt: { funGetNew: boom },
            seq: ['proc-callfun-getNew:mock failure', 'cancel-stage-main:error at proc-callfun-getNew', 'cancel-stage-beforeEnd:error at proc-callfun-getNew', 'end:done'],
        },
        {
            name: 'funAfterStart拋錯',
            tag: 'afterStartFail',
            opt: { funAfterStart: boom },
            seq: ['proc-callfun-afterStart:start...', 'proc-callfun-afterStart:mock failure', 'cancel-stage-afterStart:error at proc-callfun-afterStart', 'cancel-stage-beforeEnd:error at proc-callfun-afterStart', 'end:done'],
        },
        {
            name: '無數據',
            tag: 'noData',
            opt: { funGetNew: async () => [] },
            seq: ['cancel-stage-main:no data', 'end:done'],
        },
        {
            name: 'funGetNew回傳非陣列',
            tag: 'notArray',
            opt: { funGetNew: async () => null },
            seq: ['proc-callfun-getNew:funGetNew must return an array', 'cancel-stage-main:error at proc-callfun-getNew', 'cancel-stage-beforeEnd:error at proc-callfun-getNew', 'end:done'],
        },
        {
            name: '最新數據之主鍵重複而比對不接受',
            tag: 'dupKey',
            opt: { funGetNew: async () => dup },
            seq: null,
        },
    ]
    for (let c of early) {
        it(`本輪未取得最新數據(${c.name}): 不釋放到期之tag; 其後取得最新數據之輪才釋放`, async function() {
            let r = await runExpired(c.tag, 'gone', c.opt)
            assert.strict.equal(r.state, '101')
            if (c.seq) {
                assert.strict.deepEqual(r.seq, c.seq)
            }
            else {
                assert.ok(r.seq[0].startsWith('proc-compare:') && !r.seq.some((v) => v.startsWith('proc-retake-remove')), JSON.stringify(r.seq))
            }
            let r2 = await one(`${fdBase}/${c.tag}`, 'gone')
            assert.strict.deepEqual([r2.seq, r2.state], [[...msNoDiff, ...msRelease], '000'])
        })
    }

    //O7、O8
    let hour = 3600 * 1000

    //withClock, 以可調整之時鐘執行; clock.off為加在實際時間之毫秒數
    let withClock = async (fun) => {
        let clock = { off: 0 }
        return withDate((n, now) => now + clock.off, () => fun(clock))
    }

    //one, 執行一輪, 回傳事件序列、終點狀態與結果
    let one = async (fd, mode, opt = {}, id = 'k') => {
        let r = await runRound(fd, { timeToleranceRemove: timeToleranceCell, ...dataOf(mode, id), ...opt })
        return { seq: seqOf(r.msChange), state: stateOf(fd, id), end: r.endArg }
    }

    it('主階段長於容許時間(實際等待): 本輪寫入之tag保留, 下一輪仍缺漏才釋放', async function() {
        let fd = newCase('longMain')
        seed(fd, '011')
        let opt = { timeToleranceRemove: 1000 }
        let r1 = await one(fd, 'del', { ...opt, funBeforeEnd: () => w.delay(1300) })
        assert.strict.deepEqual(r1.seq, [
            'proc-remove-callfun-remove#k:start...', 'proc-remove-callfun-remove#k:add-tag',
            'proc-callfun-beforeEnd:start...', 'proc-callfun-beforeEnd:done',
            'end:done',
        ])
        assert.strict.deepEqual([r1.state, r1.end.success.remove], ['101', ['k']])
        let r2 = await one(fd, 'gone', opt)
        assert.strict.deepEqual([r2.seq, r2.state], [[...msNoDiff, ...msRelease], '000'])
    })

    it('主階段長於容許時間而下一輪再現: 待刪取消, 其間不釋放', async function() {
        await withClock(async (clock) => {
            let fd = newCase('longMainBack')
            seed(fd, '011')
            let r1 = await one(fd, 'del', {
                funBeforeEnd: async () => {
                    clock.off += hour
                },
            })
            assert.strict.equal(r1.state, '101')
            let r2 = await one(fd, 'add')
            assert.strict.deepEqual([r2.seq, r2.state], [['proc-add-callfun-add#k:start...', 'proc-add-callfun-add#k:release-tag', 'proc-add-callfun-add#k:done', 'end:done'], '011'])
        })
    })

    it('前一輪之tag未到期而本輪funGetNew緩慢後失敗: 不釋放; 下一輪再現即取消待刪', async function() {
        await withClock(async (clock) => {
            let fd = newCase('slowFail')
            seed(fd, '101')
            let r1 = await one(fd, 'gone', {
                funGetNew: async () => {
                    clock.off += hour
                    throw new Error('mock failure')
                },
            })
            assert.strict.deepEqual([r1.seq, r1.state], [early[0].seq, '101'])
            let r2 = await one(fd, 'add')
            assert.strict.deepEqual([r2.state, r2.end.success.add], ['011', ['k']])
        })
    })

    it('前一輪之tag於本輪主階段執行期間才到期: 留待下一輪, 仍缺漏才釋放', async function() {
        await withClock(async (clock) => {
            let fd = newCase('dueInMain')
            seed(fd, '101')
            let r1 = await one(fd, 'gone', {
                funGetCurrent: async () => {
                    clock.off += hour
                    return dataOf('gone').funGetCurrent()
                },
            })
            assert.strict.deepEqual([r1.seq, r1.state], [msNoDiff, '101'])
            let r2 = await one(fd, 'gone')
            assert.strict.deepEqual([r2.seq, r2.state], [[...msNoDiff, ...msRelease], '000'])
        })
    })

    //tag之時間只到秒: 輪起始於某秒之末者, 本輪所寫tag之時間早於輪起始時刻將近1秒
    for (let tol of [1, 500]) {
        it(`容許時間為${tol}毫秒而本輪起始於某秒之末: 本輪寫入之tag保留, 下一輪釋放`, async function() {
            let t = 1700000000999
            await withDate(() => t, async () => {
                for (let [label, mode, seq] of [
                    ['011', 'del', ['proc-remove-callfun-remove#k:start...', 'proc-remove-callfun-remove#k:add-tag', 'end:done']],
                    ['001', 'gone', ['proc-retake-remove#k@debounce:add-tag', ...msNoDiff]],
                ]) {
                    let fd = newCase(`tol${tol}-${label}`)
                    seed(fd, label)
                    let r1 = await one(fd, mode, { timeToleranceRemove: tol })
                    assert.strict.deepEqual([r1.seq, r1.state], [seq, '101'], label)
                    let r2 = await one(fd, 'gone', { timeToleranceRemove: tol })
                    assert.strict.deepEqual([r2.seq, r2.state], [[...msNoDiff, ...msRelease], '000'], label)
                }
                //數字主鍵
                let fd = newCase(`tol${tol}-num`)
                await one(fd, 'add', { timeToleranceRemove: tol }, 123)
                let states = []
                for (let mode of ['del', 'gone']) {
                    states.push((await one(fd, mode, { timeToleranceRemove: tol }, 123)).state)
                }
                assert.strict.deepEqual(states, ['101', '000'], 'numeric key')
            })
        })
    }

    it('輪內系統時間被往回調整逾容許時間: 本輪寫入之tag保留, 無error事件', async function() {
        await withClock(async (clock) => {
            let fd = newCase('clockBack')
            seed(fd, '011')
            let t0 = Date.now()
            let r = await one(fd, 'del', {
                funRemove: async () => {
                    clock.off -= hour
                },
            })
            assert.strict.deepEqual([r.seq, r.state], [['proc-remove-callfun-remove#k:start...', 'proc-remove-callfun-remove#k:add-tag', 'end:done'], '101'])
            let time = new Date(JSON.parse(fs.readFileSync(fpTagOf(fd), 'utf8')).time).getTime()
            assert.ok(t0 - time > timeToleranceCell, 'the time of the tag is earlier than the start of the round by more than the tolerance')
        })
    })

    //O6
    let reTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/

    it('funGetNew耗時1300毫秒(暫換之時鐘): timeRunSpent為1s, timeRunStart與timeRunEnd為本地時區之時間字串', async function() {
        let t0 = 1700000000000
        let t1 = t0 + 1300
        let now = t0
        let s = await withDate(() => now, async () => {
            let s = await startRound(newCase('time'), {
                ...dataOf('gone'),
                funGetNew: async () => {
                    now = t1
                    return dataOf('gone').funGetNew()
                },
            })
            assert.strict.equal(await s.waitEnd(), true)
            return s
        })
        let vStart = s.msRaw.find((v) => v.event === 'start')
        let vEnd = s.msRaw.find((v) => v.event === 'end')
        assert.strict.deepEqual(vStart, { type: 'info', event: 'start', timeRunStart: vEnd.timeRunStart, msg: 'running...' })
        assert.strict.deepEqual(Object.keys(vEnd), ['type', 'event', 'timeRunStart', 'timeRunEnd', 'timeRunSpent', 'msg'])
        assert.strict.equal(vEnd.timeRunSpent, '1s')
        for (let [k, t] of [['timeRunStart', t0], ['timeRunEnd', t0 + 1000]]) {
            assert.ok(reTime.test(vEnd[k]), `format of ${k}`)
            assert.strict.equal(new Date(vEnd[k]).getTime(), t, `${k} is truncated to seconds`)
        }
        //時間字串之時區偏移為執行主機於該時刻之偏移
        let m = -new Date(vEnd.timeRunStart).getTimezoneOffset()
        let pad = (n) => String(n).padStart(2, '0')
        assert.strict.equal(vEnd.timeRunStart.slice(19), `${m < 0 ? '-' : '+'}${pad(Math.trunc(Math.abs(m) / 60))}:${pad(Math.abs(m) % 60)}`)
    })

    for (let [spent, expected] of [[999, '0s'], [1999, '1s'], [2000, '2s']]) {
        it(`開始與結束相差${spent}毫秒: timeRunSpent為${expected}(捨去小數)`, async function() {
            let base = 1700000000000
            let s = await withDate((n) => n === 1 ? base : base + spent, async () => {
                let s = await startRound(newCase(`spent${spent}`), dataOf('gone'))
                await s.waitEnd()
                return s
            })
            let v = s.msRaw.find((v) => v.event === 'end')
            assert.strict.equal(v.timeRunSpent, expected)
            assert.strict.equal(new Date(v.timeRunStart).getTime(), base)
            assert.strict.equal(new Date(v.timeRunEnd).getTime(), Math.trunc((base + spent) / 1000) * 1000)
        })
    }

})
