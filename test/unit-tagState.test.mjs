import fs from 'fs'
import path from 'path'
import { isDeepStrictEqual } from 'util'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf } from './tools/runScheduler.mjs'
import { labels, stateOf, fpTagOf, failOn, isActualRecord, itemOf } from './tools/tagCell.mjs'
import { seedAt, mkWorld, roundAt, eventsOf, tBase, tol } from './tools/world.mjs'


//規格對應(R-14, tag檔之狀態讀不到者不得當成沒有tag):
//  S1. 取tag狀態之五個呼叫處(刪除階段於funRemove之前與之後、新增階段與補掃之判定、釋放、收斂步驟)讀不到狀態(權限、占用等)者, 以固定訊息'failed to read the state of a tag file'記error事件(code為系統錯誤碼): 逐項處理者該項失敗(failed to update task state), 其餘者該主鍵本輪不處理; 其餘主鍵照常
//  S2. 讀不到之該輪, 自己與他鍵之tag內容一位元組不變: 不重寫(待刪中之起算時間不得刷新)、不刪除; 不得回報已釋放而tag仍在
//  S3. 只影響該輪: 下一輪能讀到者, 其後各輪之狀態與未曾失敗者相同
//  S4. 真的不存在(ENOENT、ENOTDIR)者照舊為無tag
//  S5. 取消待刪(取得最新數據後隨即執行)失敗者不記錄, 由其後之步驟再試(R-11)
//  S6. 例外: 名稱或路徑超過檔案系統上限(ENAMETOOLONG)之tag不可能存在, 視為無tag, 不視為讀不到: funAdd成功者列入成功, 來源已無該筆時funRemove照常被呼叫(其後寫不入tag而該項失敗), 其餘主鍵照常
describe('tagState', function() {

    this.timeout(120000)

    let fdBase = './test/_tmp/tagState'
    let msgState = 'failed to update task state'
    let msgRead = 'failed to read the state of a tag file'
    let evRemove = 'proc-remove-callfun-remove'
    let evAdd = 'proc-add-callfun-add'
    let evRetake = 'proc-coreRetake'

    //caseInsensitive, 本機測試資料夾是否為不分大小寫之檔案系統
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

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    //withStateFail, 執行fun期間, 對主鍵id之tag檔(路徑逐字相同, 只差大小寫者不算)取狀態之第ks次(自1起; 'all'為每次)拋出系統錯誤code; 回傳fun之結果, 並斷言所指之各次皆有發生
    let withStateFail = async (fd, ks, code, fun, id = 'k') => {
        let ori = fs.lstatSync
        let fp = path.resolve(fpTagOf(fd, id))
        let n = 0
        let hits = []
        fs.lstatSync = function(...args) {
            if (path.resolve(String(args[0])) === fp) {
                n++
                if (ks === 'all' || ks.includes(n)) {
                    hits.push(n)
                    throw Object.assign(new Error(`${code}: mock, lstat '${fp}'`), { code })
                }
            }
            return ori.apply(this, args)
        }
        try {
            return { r: await fun(), hits }
        }
        finally {
            fs.lstatSync = ori
        }
    }

    let readTag = (fd, id = 'k') => fs.readFileSync(fpTagOf(fd, id), 'utf8')

    let errorsOf = (r) => r.msLog.error

    //各站點: label為起點狀態('TAS'三碼: tag、完整任務、觸發任務), hasNew與hasCur為主鍵是否在最新數據與既有數據, ks為該輪取狀態之第幾次失敗
    //  failed與errors為該輪應有之失敗項與error事件; state為該輪後之狀態; calls為該輪對該主鍵所呼叫之使用端函數; next為其後各輪之[時刻, 狀態]
    let sites = [
        {
            name: '收斂步驟, 待刪中',
            tag: 'converge-pending',
            seed: ['101', false, false],
            t: tBase + 1000,
            ks: [1],
            failed: [],
            errors: (code) => [{ event: evRetake, id: 'k', from: 'debounce', code, msg: msgRead }],
            state: '101',
            calls: [],
            next: [[tBase + tol - 1000, '101'], [tBase + tol, '000']], //起算時間未被刷新
        },
        {
            name: '收斂步驟, 兩份數據皆有而有殘留之tag',
            tag: 'converge-left',
            seed: ['111', true, true],
            t: tBase + 1000,
            ks: [1],
            failed: [],
            errors: (code) => [{ event: evRetake, id: 'k', from: 'debounce', code, msg: msgRead }],
            state: '111',
            calls: [],
            next: [[tBase + 2000, '011']],
        },
        {
            name: '收斂步驟之釋放',
            tag: 'converge-release',
            seed: ['111', true, true],
            t: tBase + 1000,
            ks: [2],
            failed: [],
            errors: (code) => [{ event: evRetake, id: 'k', from: 'debounce', code, msg: msgRead }],
            state: '111',
            calls: [],
            next: [[tBase + 2000, '011']],
        },
        {
            name: '刪除階段, 呼叫funRemove之前, 待刪中',
            tag: 'del-before-pending',
            seed: ['101', false, true],
            t: tBase + 1000,
            ks: [1],
            failed: [{ id: 'k', mode: 'remove', event: evRemove, msg: msgState }],
            errors: (code) => [{ event: evRemove, id: 'k', code, msg: msgRead }],
            state: '101',
            calls: [],
            next: [[tBase + 2000, '101'], [tBase + tol, '000']],
        },
        {
            name: '刪除階段, 呼叫funRemove之後, 待刪中',
            tag: 'del-after-pending',
            seed: ['101', false, true],
            t: tBase + 1000,
            ks: [2],
            failed: [{ id: 'k', mode: 'remove', event: evRemove, msg: msgState }],
            errors: (code) => [{ event: evRemove, id: 'k', code, msg: msgRead }],
            state: '101',
            calls: ['remove k'],
            next: [[tBase + tol - 1000, '101'], [tBase + tol, '000']], //起算時間未被刷新
        },
        {
            name: '刪除階段, 移除完整任務失敗後刪除本次新建之tag',
            tag: 'del-rollback',
            seed: ['011', false, true],
            t: tBase + 1000,
            ks: [5], //第1、2次為funRemove之前與之後, 第3、4次為寫入tag
            inject: (fd) => failOn('renameSync', isActualRecord(fd), 'ENOSPC'),
            failed: [{ id: 'k', mode: 'remove', event: evRemove, msg: msgState }],
            errors: (code) => [{ event: evRemove, id: 'k', code: 'ENOSPC', msg: 'failed to write task record' }, { event: evRemove, id: 'k', code, msg: msgRead }],
            state: '111',
            calls: ['remove k'],
            next: [[tBase + 2000, '101'], [tBase + 2000 + tol, '000']],
        },
        {
            name: '新增階段之判定',
            tag: 'add-check',
            seed: ['101', true, false],
            t: tBase + 1000,
            ks: [1, 2], //第1次為取消待刪(不記錄)
            failed: [{ id: 'k', mode: 'add', event: evAdd, msg: msgState }],
            errors: (code) => [{ event: evAdd, id: 'k', code, msg: msgRead }],
            state: '111',
            calls: ['add k'],
            next: [[tBase + 2000, '011']],
        },
        {
            name: '新增階段之釋放',
            tag: 'add-release',
            seed: ['101', true, false],
            t: tBase + 1000,
            ks: [1, 3], //第1次為取消待刪(不記錄)
            failed: [{ id: 'k', mode: 'add', event: evAdd, msg: msgState }],
            errors: (code) => [{ event: evAdd, id: 'k', code, msg: msgRead }],
            state: '111',
            calls: ['add k'],
            next: [[tBase + 2000, '011']],
        },
        {
            name: '補掃之判定, 已到期',
            tag: 'retake-check',
            seed: ['101', false, false],
            t: tBase + tol,
            ks: [2],
            failed: [],
            errors: (code) => [{ event: evRetake, id: 'k', from: 'debounce', code, msg: msgRead }],
            state: '101',
            calls: [],
            next: [[tBase + tol, '000']],
        },
        {
            name: '補掃之釋放, 已到期',
            tag: 'retake-release',
            seed: ['101', false, false],
            t: tBase + tol,
            ks: [3],
            failed: [],
            errors: (code) => [{ event: evRetake, id: 'k', from: 'debounce', code, msg: msgRead }],
            state: '101', //已移除之觸發任務須還原
            calls: [],
            next: [[tBase + tol, '000']],
        },
    ]
    for (let c of sites) {
        for (let code of ['EPERM', 'EBUSY']) {

            //S1, S2, S3
            it(`${c.name}讀不到狀態(${code}): 記固定訊息, tag不變且不回報已釋放; 下一輪自行補做`, async function() {
                let fd = newCase(`${c.tag}-${code}`)
                let [label, hasNew, hasCur] = c.seed
                seedAt(fd, label, tBase)
                let world = mkWorld(hasNew, hasCur)
                let before = label[0] === '1' ? readTag(fd) : null

                let restore = c.inject ? c.inject(fd) : () => {}
                let q = null
                try {
                    q = await withStateFail(fd, c.ks, code, () => roundAt(c.t, fd, world))
                }
                finally {
                    restore()
                }

                assert.deepEqual(q.hits, c.ks, 'the injection is reached')
                assert.deepEqual(q.r.endArg.failed, c.failed)
                assert.deepEqual(errorsOf(q.r), c.errors(code))
                assert.equal(stateOf(fd), c.state)
                assert.deepEqual(eventsOf(q.r).filter((s) => /:(release-tag|add-tag|done|remove-record|restore-record)$/.test(s)), [])
                assert.deepEqual(world.calls, c.calls)
                if (before !== null) {
                    assert.equal(readTag(fd), before)
                }

                for (let [t, state] of c.next) {
                    let r = await roundAt(t, fd, world)
                    assert.deepEqual([stateOf(fd), errorsOf(r), r.endArg.failed], [state, [], []], `at ${t - tBase}`)
                }
            })

        }
    }

    describe('同位置為只差大小寫之他鍵tag(不分大小寫之檔案系統)', function() {

        beforeEach(function() {
            if (!caseInsensitive) {
                this.skip()
            }
        })

        //conflicts, 他鍵K待刪中, 主鍵k讀不到狀態
        let conflicts = [
            {
                name: '收斂步驟',
                tag: 'conflict-converge',
                hasCur: false,
                ks: [1],
                failed: [],
                errors: (code) => [{ event: evRetake, id: 'k', from: 'debounce', code, msg: msgRead }],
                calls: [],
            },
            {
                name: '刪除階段, 呼叫funRemove之前',
                tag: 'conflict-before',
                hasCur: true,
                ks: [1],
                failed: [{ id: 'k', mode: 'remove', event: evRemove, msg: msgState }],
                errors: (code) => [{ event: evRemove, id: 'k', code, msg: msgRead }],
                calls: [],
            },
        ]
        for (let c of conflicts) {
            for (let code of ['EPERM', 'EBUSY']) {

                //S2, S3
                it(`${c.name}讀不到狀態(${code}): 不覆寫他鍵之tag, 不呼叫funRemove; 他鍵依原時間到期釋放後, 該主鍵由其後之輪補做`, async function() {
                    let fd = newCase(`${c.tag}-${code}`)
                    seedAt(fd, '101', tBase, 'K')
                    seedAt(fd, '011', tBase, 'k')
                    let world = mkWorld(false, c.hasCur)
                    let before = readTag(fd, 'K')

                    let { r, hits } = await withStateFail(fd, c.ks, code, () => roundAt(tBase + 1000, fd, world))
                    assert.deepEqual(hits, c.ks, 'the injection is reached')
                    assert.deepEqual([r.endArg.failed, errorsOf(r), world.calls], [c.failed, c.errors(code), c.calls])
                    assert.deepEqual([fs.readdirSync(dirsOf(fd).fdTagRemove), readTag(fd, 'K')], [['K'], before])
                    assert.equal(stateOf(fd, 'k').slice(1), '11')

                    //K依原時間到期
                    await roundAt(tBase + tol, fd, world)
                    assert.deepEqual([fs.readdirSync(dirsOf(fd).fdTagRemove), stateOf(fd, 'K')], [[], '000'])

                    //k補做
                    await roundAt(tBase + tol + 1000, fd, world)
                    assert.deepEqual([fs.readdirSync(dirsOf(fd).fdTagRemove), stateOf(fd, 'k')], [['k'], '101'])
                    await roundAt(tBase + tol * 2 + 1000, fd, world)
                    assert.equal(stateOf(fd, 'k'), '000')
                })

            }
        }

    })

    //S1
    it('一主鍵讀不到狀態時其餘主鍵照常處理', async function() {
        for (let [mode, hasCur] of [['gone', false], ['del', true]]) {
            let fd = newCase(`others-${mode}`)
            let world = mkWorld(false, hasCur)
            for (let id of ['a', 'k', 'z']) {
                seedAt(fd, '011', tBase, id)
            }
            if (hasCur) {
                world.cur = [itemOf('keep'), itemOf('a'), itemOf('k'), itemOf('z')]
            }
            let { r } = await withStateFail(fd, 'all', 'EPERM', () => roundAt(tBase + 1000, fd, world))
            assert.deepEqual(['a', 'k', 'z'].map((id) => stateOf(fd, id)), ['101', '011', '101'], mode)
            assert.deepEqual(errorsOf(r).map((v) => [v.id, v.msg]), [['k', msgRead]], mode)
            assert.deepEqual(world.calls, hasCur ? ['remove a', 'remove z'] : [], mode)
        }
    })

    //S5
    it('取消待刪讀不到狀態而該輪其後取消: 不記錄, tag不變; 下一輪再試', async function() {
        let fd = newCase('returned')
        seedAt(fd, '101', tBase)
        let world = mkWorld(true, false)
        let before = readTag(fd)
        let { r, hits } = await withStateFail(fd, [1], 'EPERM', () => roundAt(tBase + 1000, fd, world, {
            funGetCurrent: async () => {
                throw new Error('mock')
            },
        }))
        assert.deepEqual(hits, [1])
        assert.deepEqual(errorsOf(r).filter((v) => v.msg === msgRead), [])
        assert.deepEqual([stateOf(fd), readTag(fd)], ['101', before])
        await roundAt(tBase + 2000, fd, world)
        assert.equal(stateOf(fd), '011')
    })

    //S1
    it('只有tag而兩紀錄與兩份數據皆無者: 只於補掃記錄1次', async function() {
        let fd = newCase('orphan')
        seedAt(fd, '100', tBase)
        let world = mkWorld(false, false)
        let { r } = await withStateFail(fd, 'all', 'EPERM', () => roundAt(tBase + tol, fd, world))
        assert.deepEqual([stateOf(fd), errorsOf(r)], ['100', [{ event: evRetake, id: 'k', from: 'debounce', code: 'EPERM', msg: msgRead }]])
        await roundAt(tBase + tol, fd, world)
        assert.equal(stateOf(fd), '000')
    })

    //S1, S2, S3; 不依賴各站點之次序
    it('八種起點狀態 × 四種數據情境, 逐一令第1次至最後1次與每次取狀態失敗: 不留下已回報釋放而仍在之tag, 其後各輪之狀態與未曾失敗者相同', async function() {
        let modes = [['gone', false, false], ['del', false, true], ['add', true, false], ['alive', true, true]]
        let times = [tBase + 2000, tBase + tol, tBase + 2000 + tol, tBase + 2000 + tol * 2]
        let num = 0
        for (let label of labels) {
            for (let [mode, hasNew, hasCur] of modes) {

                let run = async (name, ks) => {
                    let fd = newCase(`sweep-${label}-${mode}-${name}`)
                    seedAt(fd, label, tBase)
                    let world = mkWorld(hasNew, hasCur)
                    let q = await withStateFail(fd, ks, 'EPERM', () => roundAt(tBase + 1000, fd, world))
                    if (eventsOf(q.r).some((s) => s.endsWith(':release-tag'))) {
                        assert.equal(stateOf(fd)[0], '0', `${label} ${mode} ${name}: reported as released`)
                    }
                    let states = []
                    for (let t of times) {
                        await roundAt(t, fd, world)
                        let state = stateOf(fd)
                        states.push(t < times.at(-1) && state === '100' ? '000' : state) //兩紀錄皆無者其tag只待到期刪除, 途中之有無不論, 末了須已刪除
                    }
                    w.fsDeleteFolder(fd)
                    return { n: q.hits.length, states }
                }

                let control = await run('control', [])
                for (let k = 1; k <= 10; k++) {
                    let q = await run(k, [k])
                    if (q.n === 0) {
                        break
                    }
                    num++
                    assert.deepEqual(q.states, control.states, `${label} ${mode} ${k}`)
                }
                let q = await run('all', 'all')
                assert.deepEqual(q.states, control.states, `${label} ${mode} all`)
            }
        }
        assert.ok(num >= 60, `num[${num}]`)
    })

    //withNameLimit, 執行fun期間, 模擬單一名稱上限為255位元組之檔案系統(Linux與macOS): 逾限之路徑一律拋出ENAMETOOLONG; 回傳fun之結果與發生次數
    let withNameLimit = async (fun) => {
        let oris = {}
        let n = 0
        for (let name of ['lstatSync', 'statSync', 'openSync', 'readFileSync', 'writeFileSync', 'renameSync', 'unlinkSync', 'rmSync']) {
            let ori = fs[name]
            oris[name] = ori
            fs[name] = function(...args) {
                let fps = name === 'renameSync' ? args.slice(0, 2) : args.slice(0, 1)
                if (fps.some((v) => typeof v === 'string' && Buffer.byteLength(path.basename(v)) > 255)) {
                    n++
                    throw Object.assign(new Error(`ENAMETOOLONG: mock, ${name}`), { code: 'ENAMETOOLONG' })
                }
                return ori.apply(this, args)
            }
        }
        try {
            return { r: await fun(), n }
        }
        finally {
            Object.assign(fs, oris)
        }
    }

    //longs, 名稱過長之主鍵: 真檔案系統(33000字元, 逾Windows完整路徑上限32767字元與其他平台之名稱上限), 與模擬名稱上限(90個中文字為270位元組, 而字元數未逾255)
    let longs = [
        {
            name: '真檔案系統, 路徑逾上限',
            tag: 'long-real',
            id: 'L'.repeat(33000),
            wrap: async (fun) => ({ r: await fun(), n: null }),
        },
        {
            name: '模擬單一名稱上限255位元組',
            tag: 'long-255',
            id: '長'.repeat(90),
            wrap: withNameLimit,
        },
    ]
    for (let c of longs) {

        //S6
        it(`主鍵過長(${c.name}): funAdd成功者列入成功, 來源已無該筆時funRemove被呼叫, 其餘主鍵照常`, async function() {
            let fd = newCase(c.tag)
            let long = c.id
            let world = mkWorld(false, false)
            let ids = ['a', long, 'z']
            let all = [...world.src, ...ids.map((id) => itemOf(id))]
            let none = world.src

            //one, 於時刻t執行一輪; 案名與訊息不內插主鍵(過長), 以ok比對
            let one = async (t, src) => {
                world.src = src
                world.calls.length = 0
                let { r, n } = await c.wrap(() => roundAt(t, fd, world))
                assert.ok(n === null || n > 0, 'the limit is reached')
                return { success: r.endArg.success, failed: r.endArg.failed, errors: errorsOf(r), calls: [...world.calls], cur: world.cur.map((v) => v.id) }
            }
            let same = (a, b, msg) => assert.ok(isDeepStrictEqual(a, b), msg)

            //前提: 該位置之狀態為名稱過長而讀不到
            let code = ''
            await c.wrap(async () => {
                try {
                    fs.lstatSync(fpTagOf(fd, long))
                }
                catch (err) {
                    code = err.code
                }
            })
            assert.equal(code, 'ENAMETOOLONG')

            //新增
            let q = await one(tBase, all)
            same(q.success, { remove: [], add: ids, modify: [] }, 'round 1: all are added')
            same([q.failed, q.errors], [[], []], 'round 1: no failure')
            same(q.calls, ids.map((id) => `add ${id}`), 'round 1: calls')

            //來源已無該三筆: 皆呼叫funRemove; 過長者寫不入tag, 其任務狀態未更新
            q = await one(tBase + 1000, none)
            same(q.calls, ids.map((id) => `remove ${id}`), 'round 2: funRemove is called for every key')
            same(q.cur, ['keep'], 'round 2: the data of the user')
            same(q.success, { remove: ['a', 'z'], add: [], modify: [] }, 'round 2: success')
            same(q.failed, [{ id: long, mode: 'remove', event: evRemove, msg: msgState }], 'round 2: failed')
            same(q.errors, [{ event: evRemove, id: long, code: 'ENAMETOOLONG', msg: 'failed to write tag file' }], 'round 2: errors')
            assert.deepEqual(['a', 'z'].map((id) => stateOf(fd, id)), ['101', '101'])

            //其餘主鍵依原時間到期釋放; 過長者只記錄錯誤, 不再呼叫使用端函數
            q = await one(tBase + 1000 + tol, none)
            assert.deepEqual(['a', 'z'].map((id) => stateOf(fd, id)), ['000', '000'])
            same([q.calls, q.failed], [[], []], 'round 3: nothing is called')
            same(q.errors, [{ event: evRetake, id: long, from: 'debounce', code: 'ENAMETOOLONG', msg: 'failed to write tag file' }], 'round 3: errors')

            //該筆再次出現: 照常新增
            q = await one(tBase + 2000 + tol, [...none, itemOf(long)])
            same([q.calls, q.success.add, q.failed, q.errors], [[`add ${long}`], [long], [], []], 'round 4: added again')
        })

        //S6, 完整任務不在而只有觸發任務者: 仍視為無tag而須新建, 寫不入者不得列入成功
        it(`主鍵過長(${c.name})而只有觸發任務紀錄: 寫不入tag, 該項失敗而不列入成功`, async function() {
            let fd = newCase(`${c.tag}-001`)
            let long = c.id
            seedAt(fd, '001', tBase, long)
            let world = mkWorld(false, true, long)

            let { r } = await c.wrap(() => roundAt(tBase + 1000, fd, world))

            //案名與訊息不內插主鍵(過長), 以ok比對
            assert.ok(isDeepStrictEqual(world.calls, [`remove ${long}`]), 'funRemove is called once')
            assert.equal(r.endArg.success.remove.length, 0)
            assert.ok(isDeepStrictEqual(r.endArg.failed, [{ id: long, mode: 'remove', event: evRemove, msg: msgState }]), 'the key is listed in failed')
            assert.equal(stateOf(fd, long), '001')
        })

    }

    //S4
    it('對照: 真的不存在(ENOENT、ENOTDIR)者照舊為無tag, 刪除階段新建tag', async function() {
        for (let code of ['ENOENT', 'ENOTDIR']) {
            let fd = newCase(`none-${code}`)
            seedAt(fd, '011', tBase)
            let world = mkWorld(false, true)
            let { r, hits } = await withStateFail(fd, [1, 2], code, () => roundAt(tBase + 1000, fd, world))
            assert.deepEqual([hits, stateOf(fd), errorsOf(r), r.endArg.success.remove], [[1, 2], '101', [], ['k']], code)
        }
    })

})
