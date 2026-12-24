import fs from 'fs'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf } from './tools/runScheduler.mjs'
import { failOn, fpTagOf, isTagFile, itemOf, stateOf } from './tools/tagCell.mjs'
import { withFsFail } from './tools/mockEnv.mjs'
import { tol, tBase as t0, eventsOf, hashOf, mkWorld, roundAt, seedAt } from './tools/world.mjs'


//規格對應(R-11 4「取消待刪」, 待刪中之項目再現於最新數據):
//  C1. 取得最新數據並經驗收(陣列、非空、比對所接受)後即刪除該項目之tag, 於呼叫funGetCurrent之前
//  C2. 只處理觸發任務在而完整任務不在(含讀不到)者; 觸發任務讀不到或不在者、完整任務在者不在此刪除
//  C3. 該輪其後取既有數據失敗或被拒收、完整任務讀不到者亦已刪除, 其後真正缺漏時以缺漏之時起算而滿容許時間才釋放
//  C4. 事件release-tag每次只發1則: 該項由收斂步驟或新增階段處理者於該處發出, 本輪未處理到者於補掃開始時發出
//  C5. 刪除失敗者不記錄, 其後於補齊紀錄或新增成功時再刪除1次; 該輪未處理到者留待下一輪
//  C6. 只差大小寫之他鍵tag不刪除; 數字主鍵以其字串形式; 未啟用刪除防抖者不讀寫tag資料夾
//各起點 × 數據情形之處置與終態見unit-converge, 多個故障輪之組合見unit-stateSearch
describe('returned', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/returned'
    let num = 0

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //start, 主鍵k於label之起點而tag早已到期, 最新數據有該主鍵; hasCur為既有數據是否仍有
    let start = (label, hasCur = true, id = 'k') => {
        num++
        let fd = `${fdBase}/c${num}`
        seedAt(fd, label, t0 - tol * 10, id)
        return { fd, world: mkWorld(true, hasCur, id) }
    }

    let boom = async () => {
        throw new Error('mock failure')
    }
    let eio = () => Object.assign(new Error('mock'), { code: 'EIO' })

    //fails, 最新數據已取得而該輪其後失敗之各情形: [該輪之設定, 本輪未進入逐項處理之訊息]
    let fails = {
        'funGetCurrent拋錯': [{ funGetCurrent: boom }, 'error at proc-callfun-getCurrent'],
        'funGetCurrent回傳非陣列': [{ funGetCurrent: async () => null }, 'error at proc-callfun-getCurrent'],
        '既有數據之列無主鍵': [{ funGetCurrent: async () => [{ hash: 'h' }] }, 'error at proc-compare'],
        '既有數據之主鍵重複': [{ funGetCurrent: async () => [itemOf('k'), itemOf('k')] }, 'error at proc-compare'],
    }

    //C1、C2
    it('呼叫funGetCurrent之前已刪除其tag: 只限觸發任務在而完整任務不在者, 其餘各狀態不變', async function() {
        for (let [label, expected] of [['101', '001'], ['001', '001'], ['100', '100'], ['110', '110'], ['111', '111'], ['1p0', '1p0'], ['1p1', '1p1'], ['011', '011']]) {
            for (let hasCur of [true, false]) {
                let { fd, world } = start(label, hasCur)
                let seen = null
                await roundAt(t0, fd, world, {
                    funGetCurrent: async () => {
                        seen = stateOf(fd)
                        return boom()
                    },
                })
                assert.deepEqual([seen, stateOf(fd)], [expected, expected], label)
            }
        }
    })

    it('最新數據未取得或被拒收: 不刪除其tag, 亦不釋放觸發任務, 無事件', async function() {
        for (let funGetNew of [boom, async () => null, async () => [], async () => [itemOf('k'), itemOf('k')], async () => [itemOf('k'), { hash: 'h' }], async () => [itemOf('k'), { id: '', hash: 'h' }]]) {
            let { fd, world } = start('101')
            let r = await roundAt(t0, fd, world, { funGetNew })
            assert.deepEqual([stateOf(fd), eventsOf(r)], ['101', []])
        }
    })

    //C3、C4
    for (let name of [...Object.keys(fails), '完整任務紀錄讀不到']) {
        it(`${name}之輪: 已刪除其tag而觸發任務不變, 事件1則; 次輪起真正缺漏者滿容許時間才釋放, 次輪恢復者照常收斂`, async function() {
            for (let hasCur of [true, false]) {
                let one = async () => {
                    let { fd, world } = start('101', hasCur)
                    let [opt, msgCancel] = fails[name] || [{}, null]
                    let fp = `${dirsOf(fd).fdTaskCpActualSrc}/fpHash.json`
                    fs.existsSync(fp) || fs.writeFileSync(fp, '{}', 'utf8')
                    let run = () => roundAt(t0, fd, world, { ...opt, funAdd: boom })
                    let r = msgCancel === null ? await withFsFail('readFileSync', fp, eio(), run) : await run()
                    if (msgCancel !== null) {
                        assert.equal(r.endArg.msgCancel, msgCancel)
                    }
                    assert.equal(stateOf(fd), '001')
                    assert.equal(eventsOf(r).filter((v) => v.endsWith(':release-tag')).length, 1)
                    assert.equal(recordsOf(fd).trigger.get('k'), hashOf(itemOf('k')))
                    return { fd, world }
                }

                let { fd } = await one()
                let gone = mkWorld(false, false)
                for (let [t, state] of [[t0 + 1000, '101'], [t0 + tol, '101'], [t0 + tol + 1000, '000']]) {
                    await roundAt(t, fd, gone)
                    assert.equal(stateOf(fd), state, `${hasCur} ${t - t0}`)
                }

                let b = await one()
                await roundAt(t0 + 1000, b.fd, b.world)
                assert.deepEqual([stateOf(b.fd), b.world.calls], ['011', hasCur ? [] : ['add k']])
            }
        })
    }

    it('事件之時點: 收斂步驟處理者於比對之後、逐項處理之前; 新增階段者於start...之後, funAdd之前; 該輪未處理到者於補掃開始時, 先於補掃之其他事件', async function() {
        let order = async (hasCur, opt) => {
            let { fd, world } = start('101', hasCur)
            seedAt(fd, '101', t0 - tol * 10, 'gone')
            world.src.push(itemOf('new'))
            let ms = []
            let funAdd = async (v) => {
                ms.push(`funAdd ${v.id}`)
            }
            await roundAt(t0, fd, world, { funAdd, ...opt }, {
                onChange: (v) => {
                    if (v.id !== undefined || v.event === 'proc-compare' || v.event === 'cancel-stage-beforeEnd') {
                        ms.push([v.event, v.id, v.msg].filter((x) => x !== undefined).join(' '))
                    }
                },
            })
            assert.equal(ms.filter((v) => v.endsWith(' k release-tag')).length, 1)
            let i = ms.findIndex((v) => v.endsWith(' k release-tag'))
            return ms.slice(i - 1, i + 2)
        }
        assert.deepEqual(await order(true, {}), ['proc-compare done', 'proc-retake-remove k release-tag', 'proc-retake-remove k restore-record'])
        assert.deepEqual(await order(false, {}), ['proc-add-callfun-add k start...', 'proc-add-callfun-add k release-tag', 'funAdd k'])
        for (let [opt, msgCancel] of Object.values(fails)) {
            //比對不接受之輪不釋放任何觸發任務, 其後無事件
            let next = msgCancel === 'error at proc-compare' ? [] : ['proc-retake-remove gone release-tag']
            assert.deepEqual(await order(true, opt), [`cancel-stage-beforeEnd ${msgCancel}`, 'proc-retake-remove k release-tag', ...next])
        }
    })

    //C5
    it('刪除失敗: 取既有數據失敗之輪不記錄亦無事件而狀態不變, 下一輪再刪除; 該輪可處理者於補齊紀錄或新增成功後再刪除', async function() {
        let failOnce = (fd, count) => {
            let n = 0
            let restore = failOn('unlinkSync', (p) => isTagFile(fd)(p) && ++n <= count, 'EIO')
            return { restore, times: () => n }
        }
        for (let [name, [opt]] of Object.entries(fails)) {
            let { fd, world } = start('101')
            let f = failOnce(fd, Infinity)
            let r = null
            try {
                r = await roundAt(t0, fd, world, opt)
            }
            finally {
                f.restore()
            }
            assert.deepEqual([f.times(), stateOf(fd), eventsOf(r), r.msLog.error.filter((v) => v.id !== undefined)], [1, '101', [], []], name)
            r = await roundAt(t0 + 1000, fd, world, opt)
            assert.deepEqual([stateOf(fd), eventsOf(r)], ['001', ['retake:release-tag']], name)
        }
        for (let [hasCur, events] of [[true, ['retake:restore-record', 'retake:release-tag']], [false, ['add:start...', 'add:release-tag', 'add:done']]]) {
            let { fd, world } = start('101', hasCur)
            let f = failOnce(fd, 1)
            let r = null
            try {
                r = await roundAt(t0, fd, world)
            }
            finally {
                f.restore()
            }
            assert.deepEqual([f.times(), stateOf(fd), eventsOf(r), r.msLog.error], [2, '011', events, []])
        }
    })

    //C2
    it('觸發任務讀不到、tag資料夾無法列舉: 不刪除; 完整任務在而該輪讀不到者視同不在, 刪除其殘留之tag', async function() {
        for (let [label, fn, fp, expected] of [
            ['101', 'readFileSync', (fd) => `${dirsOf(fd).fdTaskCpSrc}/fpHash.json`, '101'],
            ['101', 'readdirSync', (fd) => dirsOf(fd).fdTagRemove, '101'],
            ['111', 'readFileSync', (fd) => `${dirsOf(fd).fdTaskCpActualSrc}/fpHash.json`, '011'],
        ]) {
            let { fd, world } = start(label)
            await withFsFail(fn, fp(fd), eio(), () => roundAt(t0, fd, world, { funGetCurrent: boom }))
            assert.equal(stateOf(fd), expected, `${label} ${fn}`)
        }
    })

    //C6
    it('數字主鍵: 以其字串形式刪除自己之tag, 事件之主鍵同', async function() {
        let { fd, world } = start('101', true, 123)
        let r = await roundAt(t0, fd, world, { funGetCurrent: boom })
        assert.deepEqual([stateOf(fd, 123), eventsOf(r, 123)], ['001', ['retake:release-tag']])
    })

    it('只差大小寫之他鍵tag: 不刪除, 無事件', async function() {
        let { fd, world } = start('001')
        seedAt(fd, '100', t0, 'K')
        if (!fs.existsSync(fpTagOf(fd))) {
            this.skip() //區分大小寫之檔案系統
        }
        let r = await roundAt(t0, fd, world, { funGetCurrent: boom })
        assert.deepEqual([fs.readdirSync(dirsOf(fd).fdTagRemove), eventsOf(r)], [['K'], []])
    })

    it('未啟用刪除防抖: 不刪除其tag, 無事件', async function() {
        let { fd, world } = start('101')
        let r = await roundAt(t0, fd, world, { timeToleranceRemove: 0, funGetCurrent: boom })
        assert.deepEqual([stateOf(fd), eventsOf(r)], ['101', []])
    })

})
