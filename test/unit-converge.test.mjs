import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf, startRound } from './tools/runScheduler.mjs'
import { labels, itemOf, fpTagOf, stateOf, failOn, isTagFile, isActualRecord, pending } from './tools/tagCell.mjs'
import { withFsFail, withDate } from './tools/mockEnv.mjs'
import { mountMem } from './tools/memFs.mjs'
import { tol, tBase as t0, hashOf, mkWorld, seedAt, optOf, roundAt, eventsOf, snapOf, hookWrites, faultAt } from './tools/world.mjs'


//規格對應(R-11 4～7, 收斂步驟; 使用端#任務狀態):
//  S1. 起點(tag之有無、完整任務之無／註記值／雜湊、觸發任務之有無) × 主鍵於兩份數據之情形(皆無、皆有且相同、皆有而內容不同、只在最新、只在既有): 啟用刪除防抖60格, 未啟用者無tag而30格; 每格經其後各輪皆到達與兩份數據相符之終態, 唯一例外為兩份數據皆有且相同而無任何紀錄與tag者(啟用前之既有數據, 不處理)
//  S2. 主鍵同時在兩份數據且相同, 或皆不在者, 不呼叫funAdd、funRemove、funModify; 其餘照新增、刪除、變更階段, 只呼叫1次
//  S3. 任一寫檔點失敗1次, 或行程於任一寫檔點之前中止, 其後各輪正常時必收斂; 其間觸發任務之移除距首次確知缺漏須滿容許時間, 例外為行程死於該輪第1個寫檔之前者(該輪視同未執行)
//  S4. 來源仍有之項目, 不論何種原因皆不於補掃移除其觸發任務; 主鍵讀不全者不移除任何觸發任務; 待刪中之項目再現於所取得之最新數據者, 該輪即刪除其tag, 其後真正缺漏時以缺漏之時起算
//  S5. funGetNew或funGetCurrent失敗、回傳無效、無數據, 或tag資料夾無法列舉之輪, 不執行收斂步驟; 其中最新數據已取得且比對接受者仍刪除再現項目之tag(觸發任務讀不到者除外)
//  S6. 補寫之紀錄: 完整任務為雜湊者以其為準; 為註記值者由既有數據計算, 先寫觸發任務後寫完整任務; 不在者由該筆數據計算(兩份內容不同者取既有數據), 先寫完整任務後寫觸發任務; 為註記值而無觸發任務與tag且兩份內容不同者不補寫, 交變更階段; 待刪中者先刪除tag再補寫, 其餘於紀錄補齊後才釋放tag; 寫入失敗者下輪再試
//  S7. 只差大小寫之他鍵tag不覆寫、不刪除; 單一主鍵失敗不影響其他; 穩態下不寫檔, 讀取次數不隨項目數增加; 未啟用刪除防抖者不讀取亦不建立tag資料夾
//  S8. 觸發任務已不在之tag於到期後刪除, 須確知兩份數據皆無該主鍵; 原子寫入所殘留之暫存檔不刪除
//多個故障輪之組合見unit-stateSearch, 註記之寫入與使用端函數自身之失敗見unit-pending
describe('converge', function() {

    this.timeout(180000)

    let fdBase = './test/_tmp/converge'
    let fdMem = './test/_tmp/converge-mem'
    let fdNow = fdBase
    let num = 0
    let caseInsensitive = false

    before(() => {
        w.fsDeleteFolder(fdBase)
        w.fsCreateFolder(fdBase)
        fs.writeFileSync(`${fdBase}/probe-x`, '', 'utf8')
        caseInsensitive = fs.existsSync(`${fdBase}/PROBE-X`)
    })

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //newCase, 各次使用獨立子夾
    let newCase = () => {
        num++
        return `${fdNow}/c${num}`
    }

    let hK = hashOf(itemOf('k'))
    let old = { id: 'k', hash: 'h-old' }
    let hOld = hashOf(old)

    //wheres, 主鍵於兩份數據之情形: 首碼為最新數據之有無, 次碼為既有數據之有無; 'dd'為皆有而內容不同(既有數據與紀錄為舊內容)
    let nameOf = { '00': '兩份數據皆無', '11': '兩份數據皆有', 'dd': '兩份數據皆有而內容不同', '10': '只在最新數據', '01': '只在既有數據' }
    let wheres = Object.keys(nameOf)

    //labelsAll, 12種起點狀態(完整任務另有註記值, 第2碼為'p'); 未啟用刪除防抖者無tag而6種
    let labelsAll = [...labels, '0p0', '0p1', '1p0', '1p1']
    let labelsOff = labelsAll.filter((v) => v[0] === '0')

    //ages, tag之時間(相對於第1輪): 未到期、已到期
    let ages = { 未到期: 1000, 已到期: tol * 10 }

    //settleRounds, 第1輪之後各輪之時刻
    let tNext = [t0 + 1000, t0 + tol, t0 + tol * 2]

    //finalOf, 與兩份數據相符之終態
    let finalOf = (world) => world.src.some((v) => v.id === 'k') ? { state: '011', actual: hK, trigger: hK } : { state: '000', actual: '', trigger: '' }

    //gridOn, 啟用刪除防抖之60格: [第1輪後之狀態, 第1輪該主鍵之事件]; tag已到期時與未到期不同者另列於gridExpired
    let add = (tag) => ['011', ['add:start...', ...(tag ? ['add:release-tag'] : []), 'add:done']]
    let modify = (...events) => ['011', [...events, 'modify:start...', 'modify:done']]
    let del = (state, tag = true) => [state, ['remove:start...', ...(tag ? ['remove:add-tag'] : [])]]
    let gridOn = {
        '00': {
            '000': ['000', []],
            '001': ['101', ['retake:add-tag']],
            '010': ['000', ['retake:remove-record']],
            '011': ['101', ['retake:add-tag']],
            '0p0': ['000', ['retake:remove-record']],
            '0p1': ['101', ['retake:add-tag']],
            '100': ['100', []],
            '101': ['101', []],
            '110': ['100', ['retake:remove-record']],
            '111': ['101', ['retake:add-tag']],
            '1p0': ['100', ['retake:remove-record']],
            '1p1': ['101', ['retake:add-tag']],
        },
        '11': {
            '000': ['000', []],
            '001': ['011', ['retake:restore-record']],
            '010': ['011', ['retake:restore-record']],
            '011': ['011', []],
            '0p0': ['011', ['retake:restore-record']],
            '0p1': ['011', []],
            '100': ['011', ['retake:restore-record', 'retake:release-tag']],
            '101': ['011', ['retake:release-tag', 'retake:restore-record']],
            '110': ['011', ['retake:restore-record', 'retake:release-tag']],
            '111': ['011', ['retake:release-tag']],
            '1p0': ['011', ['retake:restore-record', 'retake:release-tag']],
            '1p1': ['011', ['retake:release-tag']],
        },
        'dd': {
            '000': modify(),
            '001': modify('retake:restore-record'),
            '010': modify('retake:restore-record'),
            '011': modify(),
            '0p0': modify(),
            '0p1': modify(),
            '100': modify('retake:restore-record', 'retake:release-tag'),
            '101': modify('retake:release-tag', 'retake:restore-record'),
            '110': modify('retake:restore-record', 'retake:release-tag'),
            '111': modify('retake:release-tag'),
            '1p0': modify('retake:restore-record', 'retake:release-tag'),
            '1p1': modify('retake:release-tag'),
        },
        '10': Object.fromEntries(labelsAll.map((v) => [v, add(v[0] === '1')])),
        '01': {
            '000': del('100'),
            '001': del('101'),
            '010': del('100'),
            '011': del('101'),
            '0p0': del('100'),
            '0p1': del('101'),
            '100': del('100', false),
            '101': del('101', false),
            '110': del('100'),
            '111': del('101'),
            '1p0': del('100'),
            '1p1': del('101'),
        },
    }
    let release = ['retake:release-tag', 'retake:done']
    let gridExpired = {
        '00': {
            '100': ['000', release],
            '101': ['000', release],
            '110': ['000', ['retake:remove-record', ...release]],
            '1p0': ['000', ['retake:remove-record', ...release]],
        },
        '01': {
            '101': ['000', ['remove:start...', ...release]],
        },
    }

    //gridOff, 未啟用刪除防抖之30格
    let gridOff = {
        '00': Object.fromEntries(labelsOff.map((v) => [v, ['000', v === '000' ? [] : ['retake:remove-record']]])),
        '11': Object.fromEntries(labelsOff.map((v) => [v, gridOn['11'][v]])),
        'dd': Object.fromEntries(labelsOff.map((v) => [v, gridOn.dd[v]])),
        '10': Object.fromEntries(labelsOff.map((v) => [v, add(false)])),
        '01': Object.fromEntries(labelsOff.map((v) => [v, ['000', ['remove:start...', 'remove:done']]])),
    }
    let callsOf = { '00': [], '11': [], 'dd': ['modify k'], '10': ['add k'], '01': ['remove k'] }

    //cellsOn, cellsOff, 各格; 有tag者另分未到期與已到期
    let cellsOn = []
    let cellsOff = []
    for (let where of wheres) {
        for (let label of labelsAll) {
            for (let age of label[0] === '1' ? Object.keys(ages) : ['無tag']) {
                cellsOn.push({ where, label, age, on: true, name: `${label} ${nameOf[where]}${label[0] === '1' ? `(tag${age})` : ''}` })
            }
        }
        for (let label of labelsOff) {
            cellsOff.push({ where, label, age: '無tag', on: false, name: `${label.slice(1)} ${nameOf[where]}` })
        }
    }

    //start, 建立一格之起點
    let start = ({ where, label, age }, opt = {}) => {
        let fd = newCase()
        let diff = where === 'dd'
        seedAt(fd, label, t0 - (ages[age] || 0), 'k', diff ? { hashActual: hOld, hashTrigger: hOld, ...opt } : opt)
        return { fd, world: mkWorld(where[0] !== '0', where[1] !== '0', 'k', diff ? old : itemOf('k')) }
    }

    //optOff, 未啟用刪除防抖之設定
    let optOff = { timeToleranceRemove: 0 }

    //S1、S2
    describe('狀態表, 啟用刪除防抖(60格)', function() {

        for (let cell of cellsOn) {
            let { where, label, age } = cell
            let [first, events] = (age === '已到期' && gridExpired[where] && gridExpired[where][label]) || gridOn[where][label]
            let untouched = where === '11' && label === '000'
            it(`${cell.name}: 第1輪後${first}, 終態${untouched ? '000(不處理)' : where[0] !== '0' ? '011' : '000'}`, async function() {
                let { fd, world } = start(cell)

                let r = await roundAt(t0, fd, world)
                assert.deepEqual([stateOf(fd), eventsOf(r), world.calls], [first, events, callsOf[where]])
                assert.deepEqual([r.endArg.failed, r.msLog.error, r.msLog.warn], [[], [], []])

                //補寫或重寫之tag以本輪起算, 待刪中者依原時間
                if (first[0] === '1') {
                    let time = new Date(JSON.parse(fs.readFileSync(fpTagOf(fd), 'utf8')).time).getTime()
                    assert.equal(time, events.some((v) => v.endsWith(':add-tag')) ? t0 : t0 - ages[age])
                }

                //未滿容許時間不釋放, 滿容許時間即釋放; 本輪仍在既有數據之100(已到期而未重寫tag)於下一輪即刪除其tag
                let kept = !(age === '已到期' && first === '100' && !events.some((v) => v.endsWith(':add-tag')))
                await roundAt(t0 + 1000, fd, world)
                assert.equal(stateOf(fd), kept ? first : '000', 'before the tolerance')
                let final = untouched ? { state: '000', actual: '', trigger: '' } : finalOf(world)
                for (let t of [t0 + tol, t0 + tol * 2]) {
                    let r = await roundAt(t, fd, world)
                    assert.deepEqual([snapOf(fd), r.msLog.error], [final, []])
                }

                //其後各輪不再呼叫使用端函數
                assert.deepEqual(world.calls, callsOf[where])
            })
        }

        it('60格皆有案, 有tag者另分未到期與已到期', function() {
            assert.deepEqual([new Set(cellsOn.map((v) => `${v.where}-${v.label}`)).size, cellsOn.length], [60, 90])
        })

    })

    describe('狀態表, 未啟用刪除防抖(30格)', function() {

        for (let cell of cellsOff) {
            let { where, label } = cell
            let [first, events] = gridOff[where][label]
            let untouched = where === '11' && label === '000'
            it(`${cell.name}: 第1輪後即為終態${first.slice(1)}${untouched ? '(不處理)' : ''}`, async function() {
                let { fd, world } = start(cell)
                w.fsDeleteFolder(dirsOf(fd).fdTagRemove)

                let r = await roundAt(t0, fd, world, optOff)
                assert.deepEqual([snapOf(fd), eventsOf(r), world.calls], [untouched ? { state: '000', actual: '', trigger: '' } : finalOf(world), events, callsOf[where]])
                assert.equal(stateOf(fd), first)
                assert.deepEqual([r.endArg.failed, r.msLog.error, r.msLog.warn], [[], [], []])

                //其後各輪無事, 不建立tag資料夾
                let snap = snapOf(fd)
                r = await roundAt(t0 + 1000, fd, world, optOff)
                assert.deepEqual([snapOf(fd), eventsOf(r), world.calls], [snap, [], callsOf[where]])
                assert.equal(fs.existsSync(dirsOf(fd).fdTagRemove), false)
            })
        }

        it('30格皆有案', function() {
            assert.equal(new Set(cellsOff.map((v) => `${v.where}-${v.label}`)).size, 30)
        })

    })

    //S3
    describe('任一寫檔點失敗或中止後之收斂', function() {

        //格點之各輪以記憶體檔案系統執行(輪數多而只驗狀態之走向); 實際磁碟與實際中止之行程見其後之子行程案
        describe('格點', function() {

            //plans, 各案第1輪之寫檔計數與故障, 鍵為案例資料夾名
            let plans = new Map()
            let mem = null

            before(() => {
                mem = mountMem(fdMem, (p) => {
                    let plan = plans.get(p.slice(path.resolve(fdMem).length + 1).split(path.sep)[0])
                    if (!plan) {
                        return
                    }
                    plan.n++
                    if (plan.at > 0 && (plan.n === plan.at || (plan.mode === 'abort' && plan.n > plan.at))) {
                        plan.hit = true
                        plan.world.dead = plan.mode === 'abort'
                        throw Object.assign(new Error('mock write'), { code: 'EIO' })
                    }
                })
                fdNow = fdMem
            })

            after(() => {
                mem.unmount()
                fdNow = fdBase
                assert.equal(fs.existsSync(fdMem), false, 'nothing is written to the disk')
            })

            //runCases, 各案於時刻t同時執行一輪, 各案互不相干; fun(案, 該輪結果)為執行後之檢查
            let runCases = async (t, cases, fun) => {
                await withDate(() => t, () => w.pmMap(cases, async (c) => {
                    let r = await startRound(c.fd, { ...optOf(c.world), ...(c.cell.on ? {} : optOff) })
                    assert.ok(await r.waitEnd(60000), `${c.name}: end`)
                    fun(c, r)
                }, 24))
            }

            //runFaults, 各格之第1輪於每一寫檔點各植入失敗1次而為一案, 其後各輪正常; flip為翻轉來源之有無之時機: ''為不翻轉, 'now'為次輪即翻轉, 'later'為先跑1輪再翻轉
            //途中檢查: 來源仍有之項目不得失去觸發任務, 補掃不得移除之; 真正缺漏者滿容許時間才移除觸發任務
            //回傳各案
            let atMax = 14
            let runFaults = async (cells, mode, flip) => {
                let cases = cells.flatMap((cell) => Array.from({ length: atMax + 1 }, (_, at) => {
                    let { fd, world } = start(cell)
                    let c = { cell, at, fd, world, name: `${cell.name} write#${at}`, plan: { at, mode, world, n: 0, hit: false } }
                    c.hasNew = () => world.src.some((v) => v.id === 'k')
                    c.hasTrigger = () => recordsOf(fd).trigger.get('k') !== ''
                    c.hadTrigger = c.hasTrigger()

                    //tMiss, 首次確知缺漏之時刻(null為來源仍有): 起點即為待刪中者為其tag之時間
                    c.tMiss = cell.label[0] === '1' && cell.label[1] === '0' ? t0 - ages[cell.age] : null
                    return c
                }))
                let check = (c, t, observed = true) => {
                    if (observed) {
                        c.tMiss = c.hasNew() ? null : c.tMiss === null ? t : c.tMiss
                    }
                    let hasTrigger = c.hasTrigger()
                    if (c.hadTrigger && !hasTrigger) {
                        assert.equal(c.hasNew(), false, `${c.name}: the trigger record is kept while the source has the item`)
                        assert.ok(!c.cell.on || (c.tMiss !== null && t - c.tMiss >= tol), `${c.name}: released at ${t - t0}, missing since ${c.tMiss - t0}`)
                    }
                    c.hadTrigger = hasTrigger
                }

                cases.forEach((c) => plans.set(path.basename(c.fd), c.plan))
                await runCases(t0, cases, () => {})
                plans.clear()

                //植入者皆到達: at為0者未植入失敗, 其寫檔點數即為該格之寫檔點全集
                for (let c of cases) {
                    let writes = cases.find((v) => v.cell === c.cell && v.at === 0).plan.n
                    assert.ok(writes < atMax, c.name)
                    assert.equal(c.plan.hit, c.at > 0 && c.at <= writes, c.name)
                    c.world.dead = false
                }
                cases = cases.filter((c) => c.plan.hit)

                //行程死於第1輪第1個寫檔之前者, 該輪視同未執行
                cases.forEach((c) => check(c, t0, !(mode === 'abort' && c.at === 1)))
                for (let i = 0; i < tNext.length; i++) {
                    if ((flip === 'now' && i === 0) || (flip === 'later' && i === 1)) {
                        for (let { world, hasNew } of cases) {
                            world.src = hasNew() ? world.src.filter((v) => v.id !== 'k') : [...world.src, itemOf('k')]
                        }
                    }
                    await runCases(tNext[i], cases, (c, r) => {
                        assert.deepEqual([r.ends[0].failed, r.msLog.error], [[], []], c.name)
                        check(c, tNext[i])
                        if (c.hasNew()) {
                            assert.equal(eventsOf(r).includes('retake:done'), false, `${c.name}: the item is still in the latest data`)
                        }
                    })
                }
                return cases
            }

            for (let [cells, nameOn] of [[cellsOn, '啟用刪除防抖'], [cellsOff, '未啟用刪除防抖']]) {
                for (let where of wheres) {
                    for (let mode of ['once', 'abort']) {
                        for (let flip of ['', 'now', 'later']) {
                            it(`${nameOn}, ${nameOf[where]}: 各狀態之每一寫檔點${mode === 'once' ? '失敗1次' : '前中止'}${{ '': '', 'now': ', 次輪即翻轉來源之有無', 'later': ', 次輪後翻轉來源之有無' }[flip]}`, async function() {
                                let cases = await runFaults(cells.filter((v) => v.where === where), mode, flip)
                                assert.ok(cases.length > 0)
                                for (let { name, fd, world, hasNew } of cases) {
                                    assert.deepEqual(snapOf(fd), finalOf(world), name)
                                    assert.equal(world.cur.some((v) => v.id === 'k'), hasNew(), `${name}: the current data follows the source`)
                                    if (where === '00' || where === '11') {
                                        assert.ok(world.calls.length <= (flip ? 1 : 0), `${name}: ${world.calls}`)
                                    }
                                }
                                mem.clear()
                            })
                        }
                    }
                }
            }

        })

        //以真的結束子行程(實際磁碟)核對上列之中止模擬
        for (let cell of [
            { where: '10', label: '000', age: '無tag', on: true },
            { where: '10', label: '101', age: '未到期', on: true },
            { where: 'dd', label: '011', age: '無tag', on: true },
            { where: '00', label: '011', age: '無tag', on: true },
            { where: '00', label: '101', age: '已到期', on: true },
            { where: '10', label: '000', age: '無tag', on: false },
            { where: 'dd', label: '011', age: '無tag', on: false },
            { where: '01', label: '011', age: '無tag', on: false },
        ]) {
            it(`子行程於各寫檔點之前結束(${cell.on ? '啟用' : '未啟用'}刪除防抖, ${cell.label} ${nameOf[cell.where]}): 留下之狀態與中止模擬相同, 其後收斂`, async function() {
                let opt = cell.on ? {} : optOff
                for (let at = 1; ; at++) {
                    let a = start(cell)
                    let fpWorld = `${a.fd}.json`
                    fs.writeFileSync(fpWorld, JSON.stringify(a.world), 'utf8')
                    let p = spawnSync(process.execPath, ['./test/tools/abortChild.mjs', a.fd, fpWorld, String(at), String(t0), String(cell.on ? tol : 0)], { windowsHide: true, encoding: 'utf8' })
                    assert.ok(p.status === 7 || p.status === 0, `${p.status} ${p.stderr}`)

                    let b = start(cell)
                    let hit = await faultAt(b.fd, b.world, at, 'abort', () => roundAt(t0, b.fd, b.world, opt))
                    assert.equal(p.status === 7, hit)
                    if (!hit) {
                        assert.ok(at > 2, 'the write points are reached')
                        return
                    }

                    let world = JSON.parse(fs.readFileSync(fpWorld, 'utf8'))
                    assert.deepEqual([snapOf(a.fd), world.cur, world.calls], [snapOf(b.fd), b.world.cur, b.world.calls], `write#${at}`)
                    for (let t of tNext) {
                        await roundAt(t, a.fd, world, opt)
                    }
                    assert.deepEqual(snapOf(a.fd), finalOf(world), `write#${at}`)
                }
            })
        }

    })

    //S4
    describe('來源仍有之項目不移除觸發任務', function() {

        it('待刪中之項目再現而補寫紀錄每輪皆失敗, tag早已到期: 首輪即刪除tag, 各輪皆不移除觸發任務, 每輪記1則error事件而不列failed; 恢復後即收斂', async function() {
            let { fd, world } = start({ where: '11', label: '101', age: '已到期' })
            for (let t of [t0, ...tNext]) {
                let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
                let r = null
                try {
                    r = await roundAt(t, fd, world)
                }
                finally {
                    restore()
                }
                assert.deepEqual(snapOf(fd), { state: '001', actual: '', trigger: hK })
                assert.deepEqual(eventsOf(r), [...(t === t0 ? ['retake:release-tag'] : []), 'retake-error:failed to write task record'])
                assert.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', id: 'k', from: 'debounce', code: 'ENOSPC', msg: 'failed to write task record' }])
                assert.deepEqual([r.endArg.failed, r.endArg.msgCancel, r.msLog.warn], [[], 'no difference', []])
            }
            let r = await roundAt(t0 + tol * 5, fd, world)
            assert.deepEqual([snapOf(fd), eventsOf(r), world.calls], [finalOf(world), ['retake:restore-record'], []])
        })

        it('待刪中之項目再現而補寫紀錄失敗, 次輪即真正缺漏: 以次輪起算, 滿容許時間才釋放', async function() {
            let { fd, world } = start({ where: '11', label: '101', age: '已到期' })
            let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
            try {
                await roundAt(t0, fd, world)
            }
            finally {
                restore()
            }
            world.src = world.src.filter((v) => v.id !== 'k')
            let t1 = t0 + 1000
            for (let [t, state] of [[t1, '101'], [t1 + tol - 1000, '101'], [t1 + tol, '000']]) {
                await roundAt(t, fd, world)
                assert.equal(stateOf(fd), state, String(t - t1))
            }
        })

        it('項目只在最新數據而funAdd每輪皆失敗, tag早已到期: 首輪即刪除tag, 不移除觸發任務; 其後真正缺漏時滿容許時間才釋放, funAdd成功則照常', async function() {
            let { fd, world } = start({ where: '10', label: '101', age: '已到期' })
            for (let t of [t0, ...tNext]) {
                let r = await roundAt(t, fd, world, {
                    funAdd: async () => {
                        throw new Error('mock failure')
                    },
                })
                assert.deepEqual([stateOf(fd), eventsOf(r)], ['0p1', ['add:start...', ...(t === t0 ? ['add:release-tag'] : []), 'add-error:mock failure']])
            }
            w.fsCopyFolder(fd, `${fd}-gone`)
            await roundAt(t0 + tol * 5, fd, world)
            assert.deepEqual(snapOf(fd), finalOf(world))

            let gone = mkWorld(false, false)
            for (let [t, state] of [[t0 + tol * 5, '101'], [t0 + tol * 6 - 1000, '101'], [t0 + tol * 6, '000']]) {
                await roundAt(t, `${fd}-gone`, gone)
                assert.equal(stateOf(`${fd}-gone`), state)
            }
        })

        //cur, funGetCurrent失敗或回傳無效
        let boom = async () => {
            throw new Error('mock failure')
        }
        for (let [name, funGetCurrent] of [['funGetCurrent拋錯', boom], ['funGetCurrent回傳非陣列', async () => undefined]]) {
            it(`${name}而最新數據仍有該主鍵: 該輪即刪除其tag而不移除其觸發任務, 其後真正缺漏時滿容許時間才釋放; 最新數據無者照常釋放`, async function() {
                let { fd, world } = start({ where: '11', label: '101', age: '已到期' })
                seedAt(fd, '101', t0 - tol * 10, 'x')
                let r = await roundAt(t0, fd, world, { funGetCurrent })
                assert.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['001', '000'])
                assert.deepEqual([eventsOf(r), eventsOf(r, 'x')], [['retake:release-tag'], release])

                let gone = mkWorld(false, false)
                for (let [t, state] of [[t0 + 1000, '101'], [t0 + tol, '101'], [t0 + tol + 1000, '000']]) {
                    await roundAt(t, fd, gone)
                    assert.equal(stateOf(fd), state, String(t - t0))
                }
            })
        }

        it('funGetCurrent改動最新數據後拋錯: 仍以funGetNew所回傳者判定, 刪除其tag而不移除其觸發任務', async function() {
            let { fd, world } = start({ where: '11', label: '101', age: '已到期' })
            let items = [itemOf('keep'), itemOf('k')]
            let r = await roundAt(t0, fd, world, {
                funGetNew: async () => items,
                funGetCurrent: async () => {
                    items.length = 0
                    throw new Error('mock failure')
                },
            })
            assert.deepEqual([stateOf(fd), eventsOf(r)], ['001', ['retake:release-tag']])
        })

        it('最新數據含無有效主鍵之列(比對不接受): 不移除任何觸發任務, 不執行收斂步驟; 數據恢復後照常', async function() {
            for (let bad of [{ hash: 'h' }, { id: '', hash: 'h' }, { id: NaN, hash: 'h' }, null, 'k']) {
                let { fd, world } = start({ where: '00', label: '101', age: '已到期' })
                seedAt(fd, '011', t0, 'x')
                let r = await roundAt(t0, fd, world, { funGetNew: async () => [itemOf('keep'), bad] })
                assert.equal(r.endArg.msgCancel, 'error at proc-compare')
                assert.deepEqual([stateOf(fd), stateOf(fd, 'x'), eventsOf(r), eventsOf(r, 'x')], ['101', '011', [], []], JSON.stringify(bad))
                await roundAt(t0 + 1000, fd, world)
                assert.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['000', '101'])
            }
        })

        it('最新數據之主鍵為數字: 補掃以其字串形式比對, 不移除觸發任務', async function() {
            let fd = newCase()
            seedAt(fd, '101', t0 - tol * 10, 123)
            let world = mkWorld(true, false, 123)
            let r = await roundAt(t0, fd, world, {
                funAdd: async () => {
                    throw new Error('mock failure')
                },
            })
            assert.deepEqual([stateOf(fd, 123), eventsOf(r, 123)], ['0p1', ['add:start...', 'add:release-tag', 'add-error:mock failure']])
        })

    })

    //S5
    describe('不執行收斂步驟之輪', function() {

        //seedBoth, 兩份數據皆有而待刪中者(k), 與兩份數據皆無而紀錄仍在者(x)
        let seedBoth = () => {
            let fd = newCase()
            seedAt(fd, '101', t0 - 1000)
            seedAt(fd, '011', t0, 'x')
            return { fd, world: mkWorld(true, true) }
        }

        let boom = async () => {
            throw new Error('mock failure')
        }
        for (let [name, opt, msgCancel, hasNew = false] of [
            ['funGetNew拋錯', { funGetNew: boom }, 'error at proc-callfun-getNew'],
            ['funGetNew回傳非陣列', { funGetNew: async () => null }, 'error at proc-callfun-getNew'],
            ['funGetCurrent拋錯', { funGetCurrent: boom }, 'error at proc-callfun-getCurrent', true],
            ['funGetCurrent回傳非陣列', { funGetCurrent: async () => ({}) }, 'error at proc-callfun-getCurrent', true],
            ['funGetCurrent之列無主鍵', { funGetCurrent: async () => [{ hash: 'h' }] }, 'error at proc-compare', true],
            ['funGetCurrent之主鍵重複', { funGetCurrent: async () => [itemOf('k'), itemOf('k')] }, 'error at proc-compare', true],
            ['主鍵重複', { funGetNew: async () => [itemOf('k'), itemOf('k')] }, 'error at proc-compare'],
            ['主鍵之數字與文字重複', { funGetNew: async () => [itemOf('k'), itemOf(1), itemOf('1')] }, 'error at proc-compare'],
            ['最新數據之列無主鍵', { funGetNew: async () => [itemOf('k'), { hash: 'h' }] }, 'error at proc-compare'],
            ['無數據', { funGetNew: async () => [] }, 'no data'],
            ['funAfterStart拋錯', { funAfterStart: boom }, 'error at proc-callfun-afterStart'],
        ]) {
            //最新數據已取得且比對接受者(hasNew), 再現之項目(k)仍刪除其tag, 於補掃開始時發出事件; 其餘不變
            it(`${name}: ${hasNew ? '只刪除再現項目之tag, 其餘' : ''}狀態不變, 無收斂之事件; 下一輪正常時收斂`, async function() {
                let { fd, world } = seedBoth()
                let r = await roundAt(t0, fd, world, opt)
                assert.equal(r.endArg.msgCancel, msgCancel)
                assert.deepEqual([stateOf(fd), stateOf(fd, 'x'), eventsOf(r), eventsOf(r, 'x')], [hasNew ? '001' : '101', '011', hasNew ? ['retake:release-tag'] : [], []])
                await roundAt(t0 + 1000, fd, world)
                assert.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['011', '101'])
            })
        }

        it('tag資料夾無法列舉: 狀態不變, 只由補掃記1則error事件; 恢復後收斂', async function() {
            let { fd, world } = seedBoth()
            let err = Object.assign(new Error('mock'), { code: 'EACCES' })
            let r = await withFsFail('readdirSync', dirsOf(fd).fdTagRemove, err, () => roundAt(t0, fd, world))
            assert.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', code: 'EACCES', msg: 'failed to read tag folder' }])
            assert.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['101', '011'])
            await roundAt(t0 + 1000, fd, world)
            assert.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['011', '101'])
        })

        for (let name of ['actual', 'trigger']) {
            it(`${name === 'actual' ? '完整任務之紀錄讀不到: 視同不在, 只刪除再現項目之tag, 不改寫任何紀錄' : '觸發任務之紀錄讀不到: 不改寫任何紀錄與tag, 只由補掃記1則error事件'}; 恢復後收斂`, async function() {
                let { fd, world } = seedBoth()
                let fp = `${name === 'actual' ? dirsOf(fd).fdTaskCpActualSrc : dirsOf(fd).fdTaskCpSrc}/fpHash.json`
                let n = 0
                let restore = hookWrites(fd, () => {
                    n++
                })
                let r = null
                try {
                    r = await withFsFail('readFileSync', fp, Object.assign(new Error('mock'), { code: 'EACCES' }), () => roundAt(t0, fd, world))
                }
                finally {
                    restore()
                }
                assert.equal(n, name === 'actual' ? 1 : 0, 'only the tag is deleted, or nothing is written')
                assert.deepEqual([stateOf(fd), stateOf(fd, 'x'), eventsOf(r)], name === 'actual' ? ['001', '011', ['retake:release-tag']] : ['101', '011', ['retake-error:failed to read task record']])

                //完整任務讀不到而tag已刪除者, 補掃無該項目可處理而不讀取該紀錄
                assert.deepEqual(r.msLog.error.map((v) => [v.event, v.id, v.code]), name === 'actual' ? [] : [['proc-coreRetake', 'k', 'EACCES']])
                await roundAt(t0 + 1000, fd, world)
                assert.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['011', '101'])
            })
        }

        it('未啟用刪除防抖而取數據失敗、無數據或比對不接受: 兩紀錄不變; 下一輪正常時收斂', async function() {
            for (let opt of [{ funGetNew: boom }, { funGetCurrent: boom }, { funGetNew: async () => [] }, { funGetNew: async () => [itemOf('k'), itemOf('k')] }]) {
                let { fd, world } = start({ where: '00', label: '011', age: '無tag' })
                let r = await roundAt(t0, fd, world, { ...optOff, ...opt })
                assert.deepEqual([stateOf(fd), eventsOf(r)], ['011', []])
                r = await roundAt(t0, fd, world, optOff)
                assert.deepEqual([stateOf(fd), eventsOf(r)], ['000', ['retake:remove-record']])
            }
        })

        it('容許時間為最小之1毫秒: 照常執行', async function() {
            let { fd, world } = seedBoth()
            await roundAt(t0, fd, world, { timeToleranceRemove: 1 })
            assert.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['011', '101'])
        })

    })

    //S6
    describe('補寫之內容與順序', function() {

        it('完整任務不在: 兩紀錄皆為該筆最新數據之內容, 觸發任務原為舊內容者一併更新', async function() {
            for (let label of ['001', '101']) {
                let { fd, world } = start({ where: '11', label, age: '未到期' }, { hashTrigger: hOld })
                await roundAt(t0, fd, world)
                assert.deepEqual(snapOf(fd), { state: '011', actual: hK, trigger: hK }, label)
            }
        })

        it('兩份內容相同而欄位順序不同: 完整任務不在者取最新數據該筆, 為註記值者取既有數據該筆', async function() {
            let cur = { hash: 'h-k', id: 'k' }
            for (let [label, hash] of [['101', hK], ['1p1', hashOf(cur)], ['0p0', hashOf(cur)]]) {
                let { fd, world } = start({ where: '11', label, age: '未到期' })
                world.cur = [itemOf('keep'), cur]
                await roundAt(t0, fd, world)
                assert.deepEqual(snapOf(fd), { state: '011', actual: hash, trigger: hash }, label)
            }
        })

        it('完整任務為註記值: 由既有數據重算, 觸發任務原為他值者一併更新; 觸發任務已相同者只改寫註記值而不發事件', async function() {
            for (let opt of [{}, optOff]) {
                let { fd, world } = start({ where: '11', label: '0p1', age: '無tag' }, { hashTrigger: 'hS' })
                let r = await roundAt(t0, fd, world, opt)
                assert.deepEqual([snapOf(fd), eventsOf(r)], [finalOf(world), ['retake:restore-record']])
            }
        })

        it('完整任務在: 以其內容補寫觸發任務, 不由數據重新計算(使用端函數可能改動該筆數據); 兩紀錄內容不同者亦同', async function() {
            for (let [label, events] of [['010', ['retake:restore-record']], ['011', ['retake:restore-record']], ['110', ['retake:restore-record', 'retake:release-tag']], ['111', ['retake:restore-record', 'retake:release-tag']]]) {
                let { fd, world } = start({ where: '11', label, age: '未到期' }, { hashActual: 'hA', hashTrigger: hOld })
                let r = await roundAt(t0, fd, world)
                assert.deepEqual([snapOf(fd), eventsOf(r)], [{ state: '011', actual: 'hA', trigger: 'hA' }, events], label)
            }
        })

        it('兩份內容不同(待變更): 補寫既有數據之內容, funModify成功後為最新內容; funModify失敗則觸發任務停在既有數據之內容, 完整任務為註記值', async function() {
            for (let ok of [true, false]) {
                let { fd, world } = start({ where: 'dd', label: '101', age: '已到期' }, { hashTrigger: 'hS' })
                let seen = null
                let r = await roundAt(t0, fd, world, {
                    funModify: async () => {
                        seen = snapOf(fd)
                        if (!ok) {
                            throw new Error('mock failure')
                        }
                    },
                })
                assert.deepEqual(seen, { state: '0p1', actual: pending, trigger: hOld })
                assert.deepEqual(snapOf(fd), ok ? { state: '011', actual: hK, trigger: hK } : seen)
                assert.deepEqual(eventsOf(r), ['retake:release-tag', 'retake:restore-record', 'modify:start...', ok ? 'modify:done' : 'modify-error:mock failure'])
            }
        })

        //writesOf, 一輪內依序之寫入目的(tag、actual、trigger; 刪除tag為-tag)
        let writesOf = async (fd, fun) => {
            let out = []
            let nameOfPath = (p) => {
                let fp = path.resolve(p)
                return isTagFile(fd)(fp) ? 'tag' : isActualRecord(fd)(fp) ? 'actual' : fp === path.resolve(`${dirsOf(fd).fdTaskCpSrc}/fpHash.json`) ? 'trigger' : fp
            }
            let oris = { renameSync: fs.renameSync, unlinkSync: fs.unlinkSync }
            fs.renameSync = function(...args) {
                out.push(nameOfPath(args[1]))
                return oris.renameSync.apply(this, args)
            }
            fs.unlinkSync = function(...args) {
                out.push(`-${nameOfPath(args[0])}`)
                return oris.unlinkSync.apply(this, args)
            }
            try {
                await fun()
            }
            finally {
                Object.assign(fs, oris)
            }
            return out
        }

        it('寫入順序: 待刪中者先刪除tag; 註記值者先寫觸發任務後改寫完整任務, 完整任務不在者相反; 應刪者先寫tag後移除完整任務, 未啟用刪除防抖者先移除觸發任務; 相同之內容不重寫', async function() {
            for (let [where, label, opt, expected, age = '未到期', on = true] of [
                ['11', '101', { hashTrigger: hOld }, ['-tag', 'actual', 'trigger']],
                ['11', '101', {}, ['-tag', 'actual']],
                ['11', '100', {}, ['actual', 'trigger', '-tag']],
                ['11', '111', {}, ['-tag']],
                ['11', '010', {}, ['trigger']],
                ['11', '0p0', {}, ['trigger', 'actual']],
                ['11', '0p1', {}, ['actual']],
                ['11', '1p0', {}, ['trigger', 'actual', '-tag']],
                ['11', '1p1', {}, ['actual', '-tag']],
                ['10', '000', {}, ['actual', 'trigger', 'actual']],
                ['10', '101', {}, ['-tag', 'actual', 'trigger', 'actual']],
                ['dd', '011', {}, ['actual', 'trigger', 'actual']],
                ['00', '011', {}, ['tag', 'actual']],
                ['00', '0p1', {}, ['tag', 'actual']],
                ['00', '111', {}, ['tag', 'actual']],
                ['00', '1p1', {}, ['tag', 'actual']],
                ['00', '001', {}, ['tag']],
                ['00', '010', {}, ['actual']],
                ['00', '110', {}, ['actual']],
                ['00', '100', {}, ['-tag'], '已到期'], //觸發任務已不在者不重寫其紀錄檔(觸發端監看該檔)
                ['00', '101', {}, ['trigger', '-tag'], '已到期'],
                ['00', '011', {}, ['trigger', 'actual'], '無tag', false],
                ['00', '0p1', {}, ['trigger', 'actual'], '無tag', false],
                ['00', '001', {}, ['trigger'], '無tag', false],
                ['00', '010', {}, ['actual'], '無tag', false],
                ['01', '011', {}, ['trigger', 'actual'], '無tag', false],
                ['10', '000', {}, ['actual', 'trigger', 'actual'], '無tag', false],
                ['dd', '011', {}, ['actual', 'trigger', 'actual'], '無tag', false],
            ]) {
                let { fd, world } = start({ where, label, age }, opt)
                assert.deepEqual(await writesOf(fd, () => roundAt(t0, fd, world, on ? {} : optOff)), expected, `${where} ${label} ${on}`)
            }
        })

        it('寫入失敗: 停在該次寫入之前之狀態, 記1則error事件(proc-coreRetake, 含主鍵與code), 不列failed, 本輪其餘照常; 下輪收斂', async function() {
            for (let [where, label, name, isTarget, msg, stateFail, on = true] of [
                ['11', '101', 'renameSync', isActualRecord, 'failed to write task record', '001'],
                ['11', '0p0', 'renameSync', isActualRecord, 'failed to write task record', '0p1'],
                ['11', '1p0', 'renameSync', isActualRecord, 'failed to write task record', '1p1'],
                ['11', '101', 'unlinkSync', isTagFile, 'failed to delete tag file', '111'],
                ['00', '011', 'writeFileSync', isTagFile, 'failed to write tag file', '011'],
                ['00', '111', 'writeFileSync', isTagFile, 'failed to write tag file', '111'],
                ['00', '011', 'renameSync', isActualRecord, 'failed to write task record', '111'],
                ['00', '010', 'renameSync', isActualRecord, 'failed to write task record', '010'],
                ['00', '011', 'renameSync', isActualRecord, 'failed to write task record', '010', false],
                ['00', '0p1', 'renameSync', isActualRecord, 'failed to write task record', '0p0', false],
            ]) {
                let opt = on ? {} : optOff
                let { fd, world } = start({ where, label, age: '未到期' })
                world.src.push(itemOf('new'))
                let restore = failOn(name, isTarget(fd), 'EIO')
                let r = null
                try {
                    //進入新增階段時恢復
                    r = await roundAt(t0, fd, world, opt, {
                        onChange: (v) => {
                            if (v.event === 'proc-add-callfun-add') {
                                restore()
                            }
                        },
                    })
                }
                finally {
                    restore()
                }
                assert.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', id: 'k', from: 'debounce', code: 'EIO', msg }], `${where} ${label}`)
                assert.deepEqual([stateOf(fd), r.endArg.failed, r.endArg.success.add], [stateFail, [], ['new']], `${where} ${label}`)
                for (let t of tNext) {
                    await roundAt(t, fd, world, opt)
                }
                assert.deepEqual([snapOf(fd), world.calls.filter((v) => v.endsWith(' k'))], [finalOf(world), []], `${where} ${label}`)
            }
        })

    })

    //S7
    describe('隔離與成本', function() {

        it('只差大小寫之他鍵tag存在: 他鍵tag不變; 應刪而須寫tag者不處理, 他鍵tag排除後收斂; 其餘照常', async function() {
            if (!caseInsensitive) {
                this.skip()
            }
            for (let [where, label, state] of [['00', '011', '11'], ['00', '001', '01'], ['00', '010', '00'], ['11', '001', '11'], ['11', '011', '11']]) {
                let fd = newCase()
                seedAt(fd, '100', t0, 'K')
                let txt = fs.readFileSync(fpTagOf(fd, 'K'), 'utf8')
                seedAt(fd, label, t0)
                let world = mkWorld(where[0] === '1', where[1] === '1')
                let r = await roundAt(t0 + 1000, fd, world)
                assert.deepEqual(r.msLog.error, [])
                assert.deepEqual([fs.readdirSync(dirsOf(fd).fdTagRemove), fs.readFileSync(fpTagOf(fd, 'K'), 'utf8')], [['K'], txt])
                assert.equal(stateOf(fd).slice(1), state, `${where} ${label}`)
                fs.unlinkSync(fpTagOf(fd, 'K'))
                for (let t of [t0 + 2000, t0 + tol * 2]) {
                    await roundAt(t, fd, world)
                }
                assert.deepEqual(snapOf(fd), finalOf(world), `${where} ${label}`)
            }
        })

        it('單一主鍵寫入失敗: 其餘主鍵照常收斂', async function() {
            let fd = newCase()
            for (let id of ['k1', 'k2', 'k3']) {
                seedAt(fd, '011', t0, id)
            }
            let restore = failOn('writeFileSync', isTagFile(fd, 'k2'), 'ENOSPC')
            let r = null
            try {
                r = await roundAt(t0, fd, mkWorld(false, false))
            }
            finally {
                restore()
            }
            assert.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', id: 'k2', from: 'debounce', code: 'ENOSPC', msg: 'failed to write tag file' }])
            assert.deepEqual(['k1', 'k2', 'k3'].map((id) => stateOf(fd, id)), ['101', '011', '101'])
        })

        it('數字主鍵: 補寫、應刪皆與字串主鍵相同', async function() {
            for (let [where, state] of [['11', '011'], ['00', '101']]) {
                let fd = newCase()
                seedAt(fd, where === '11' ? '101' : '011', t0 - 1000, 123)
                let r = await roundAt(t0, fd, mkWorld(where === '11', where === '11', 123))
                assert.deepEqual([stateOf(fd, 123), r.msLog.error], [state, []])
            }
        })

        it('tag資料夾內與主鍵同名之子資料夾不是tag: 兩份數據皆有而無紀錄者不處理', async function() {
            let { fd, world } = start({ where: '11', label: '000', age: '無tag' })
            w.fsCreateFolder(fpTagOf(fd))
            let r = await roundAt(t0, fd, world)
            assert.deepEqual([recordsOf(fd).actual.get('k'), recordsOf(fd).trigger.get('k'), eventsOf(r), r.msLog.error], ['', '', [], []])
            assert.ok(fs.statSync(fpTagOf(fd)).isDirectory())
        })

        it('主鍵不可作為tag檔名: 兩紀錄不變, 無error事件', async function() {
            for (let where of ['00', '11']) {
                for (let label of ['001', '010', '011']) {
                    let fd = newCase()
                    w.fsCreateFolder(dirsOf(fd).fdTagRemove)
                    let rec = recordsOf(fd)
                    label[1] === '1' && rec.actual.set('a/b', 'hA')
                    label[2] === '1' && rec.trigger.set('a/b', 'hS')
                    let r = await roundAt(t0, fd, mkWorld(where === '11', where === '11', 'a/b'))
                    assert.deepEqual([rec.actual.get('a/b'), rec.trigger.get('a/b'), r.msLog.error], [label[1] === '1' ? 'hA' : '', label[2] === '1' ? 'hS' : '', []])
                }
            }
        })

        it('主鍵不可作為tag檔名而完整任務為註記值(變更階段所留): 主鍵同時在兩份數據者補齊, 皆不在者不處理', async function() {
            for (let [has, expected] of [[true, [hashOf(itemOf('a/b')), hashOf(itemOf('a/b'))]], [false, [pending, 'hS']]]) {
                let fd = newCase()
                w.fsCreateFolder(dirsOf(fd).fdTagRemove)
                let rec = recordsOf(fd)
                rec.actual.set('a/b', pending)
                rec.trigger.set('a/b', 'hS')
                let r = await roundAt(t0, fd, mkWorld(has, has, 'a/b'))
                assert.deepEqual([rec.actual.get('a/b'), rec.trigger.get('a/b'), r.msLog.error], [...expected, []])
            }
        })

        it('未啟用刪除防抖: 主鍵不可作為tag檔名者與他主鍵處置相同', async function() {
            let hash = hashOf(itemOf('a/b'))
            for (let [has, label] of [[true, '001'], [true, '010'], [false, '001'], [false, '010'], [false, '011']]) {
                let fd = newCase()
                let rec = recordsOf(fd)
                if (label[1] === '1') {
                    rec.actual.set('a/b', hash)
                }
                if (label[2] === '1') {
                    rec.trigger.set('a/b', hash)
                }
                let r = await roundAt(t0, fd, mkWorld(has, has, 'a/b'), optOff)
                assert.deepEqual([rec.actual.get('a/b'), rec.trigger.get('a/b'), r.msLog.error], [has ? hash : '', has ? hash : '', []], `${has} ${label}`)
            }
        })

        it('穩態(兩紀錄與數據相符, 無tag): 不寫任何檔; 讀取紀錄與列舉tag資料夾之次數不隨項目數增加, 未啟用刪除防抖者不列舉', async function() {
            let counts = []
            for (let [n, opt] of [[1, {}], [30, {}], [1, optOff], [30, optOff]]) {
                let fd = newCase()
                let ids = Array.from({ length: n }, (v, i) => `k${i}`)
                w.fsCreateFolder(dirsOf(fd).fdTagRemove)
                let kp = Object.fromEntries(ids.map((id) => [id, hashOf(itemOf(id))]))
                recordsOf(fd).actual.writeKp(kp)
                recordsOf(fd).trigger.writeKp(kp)
                let items = ids.map(itemOf)
                let c = { read: 0, list: 0, stat: 0, write: 0 }
                let oris = { readFileSync: fs.readFileSync, readdirSync: fs.readdirSync, lstatSync: fs.lstatSync }
                for (let [name, key] of [['readFileSync', 'read'], ['readdirSync', 'list'], ['lstatSync', 'stat']]) {
                    fs[name] = function(...args) {
                        if (path.resolve(String(args[0])).startsWith(path.resolve(fd))) {
                            c[key]++
                        }
                        return oris[name].apply(this, args)
                    }
                }
                let restore = hookWrites(fd, () => {
                    c.write++
                })
                try {
                    await roundAt(t0, fd, { src: items, cur: items, calls: [] }, opt)
                }
                finally {
                    restore()
                    Object.assign(fs, oris)
                }
                counts.push(c)
            }
            assert.deepEqual([counts[1], counts[3]], [counts[0], counts[2]])
            assert.deepEqual([counts[0].read, counts[0].list, counts[0].write], [4, 2, 0], 'each record is read once after the latest data is obtained and once by this step, and the folder is listed once here and once by the retake')
            assert.deepEqual([counts[2].read, counts[2].list, counts[2].write], [2, 0, 0], 'without the debounce the tag folder is not listed')
        })

    })

    //S7, 待刪中者皆有tag
    it('待刪中(101)之項目數增加: 收斂步驟仍只列舉tag資料夾1次, 不逐一列舉', async function() {
        for (let n of [1, 20]) {
            let fd = newCase()
            for (let i = 0; i < n; i++) {
                seedAt(fd, '101', t0, `k${i}`)
            }
            let lists = []
            let ori = fs.readdirSync
            fs.readdirSync = function(...args) {
                if (path.resolve(String(args[0])) === path.resolve(dirsOf(fd).fdTagRemove)) {
                    lists.push(1)
                }
                return ori.apply(this, args)
            }
            try {
                await roundAt(t0 + 1000, fd, mkWorld(false, false))
            }
            finally {
                fs.readdirSync = ori
            }
            assert.equal(lists.length, 1 + 1 + n, 'converge 1, retake 1, and 1 per tag checked by the retake')
        }
    })

    //S8
    describe('觸發任務已不在之tag', function() {

        it('取不到數據之輪: 已到期亦不刪除該tag; 取得後確知兩份數據皆無才刪除', async function() {
            let boom = async () => {
                throw new Error('mock failure')
            }
            for (let opt of [{ funGetNew: boom }, { funGetCurrent: boom }, { funGetNew: async () => [] }]) {
                let { fd, world } = start({ where: '00', label: '100', age: '已到期' })
                let r = await roundAt(t0, fd, world, opt)
                assert.deepEqual([stateOf(fd), eventsOf(r)], ['100', []])
                r = await roundAt(t0 + 1000, fd, world)
                assert.deepEqual([stateOf(fd), eventsOf(r)], ['000', release])
            }
        })

        it('刪除該tag失敗: 不寫入觸發任務, 記error事件, 下輪再試', async function() {
            let { fd, world } = start({ where: '00', label: '100', age: '已到期' })
            let restore = failOn('unlinkSync', isTagFile(fd), 'EIO')
            let r = null
            try {
                r = await roundAt(t0, fd, world)
            }
            finally {
                restore()
            }
            assert.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', id: 'k', from: 'debounce', code: 'EIO', msg: 'failed to delete tag file' }])
            assert.deepEqual([stateOf(fd), Object.keys(recordsOf(fd).trigger.readKp())], ['100', []])
            await roundAt(t0 + 1000, fd, world)
            assert.equal(stateOf(fd), '000')
        })

        it('內容完整之殘留暫存檔(行程於改名前中止)與內容無法判讀之檔: 不刪除', async function() {
            let { fd, world } = start({ where: '00', label: '000', age: '無tag' })
            let tag = JSON.stringify({ time: '2000-01-01T00:00:00Z', hash: '' })
            let files = { 'k.123-abc123-x1y2.tmp': tag, 'note.txt': 'not a tag' }
            for (let name of Object.keys(files)) {
                fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/${name}`, files[name], 'utf8')
            }
            for (let t of [t0, ...tNext]) {
                let r = await roundAt(t, fd, world)
                assert.deepEqual(r.msLog.error.map((v) => [v.id, v.msg]), [['note.txt', 'invalid json in tag file']])
            }
            assert.deepEqual(Object.fromEntries(fs.readdirSync(dirsOf(fd).fdTagRemove).map((name) => [name, fs.readFileSync(`${dirsOf(fd).fdTagRemove}/${name}`, 'utf8')])), files)
        })

    })

    //使用端函數改動所收數據
    it('funAdd改動所收之數據後, 其後各輪不因內容不同而重寫紀錄', async function() {
        let { fd, world } = start({ where: '10', label: '000', age: '無tag' })
        let opt = optOf(world)
        let funAdd = async (v) => {
            await opt.funAdd({ ...v })
            v.extra = 1
        }
        await roundAt(t0, fd, world, { funAdd })
        let snap = snapOf(fd)
        assert.deepEqual(snap, { state: '011', actual: hashOf({ ...itemOf('k'), extra: 1 }), trigger: hashOf({ ...itemOf('k'), extra: 1 }) })
        let r = await roundAt(t0 + 1000, fd, world, { funAdd })
        assert.deepEqual([snapOf(fd), eventsOf(r)], [snap, []])
    })

})
