import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf } from './tools/runScheduler.mjs'
import { failOn, isActualRecord, itemOf, pending, stateOf } from './tools/tagCell.mjs'
import { tol, tBase as t0, eventsOf, hashOf, mkWorld, roundAt, seedAt, snapOf } from './tools/world.mjs'


//規格對應(R-11 1、2, 前置註記與寫入順序; 使用端#任務狀態):
//  P1. 呼叫funAdd或funModify之前, 該項之完整任務紀錄已為註記值而觸發任務尚未變動; 註記值不可能與任一筆數據之hash相同, 且不出現於觸發任務紀錄
//  P2. 註記寫不出(讀取、解析或寫入失敗)者不呼叫使用端函數, 該項列failed('failed to update task state'), error事件為固定訊息, 兩紀錄不變, 其餘項照常; 下一輪重試
//  P3. funModify拋錯(既有數據未改動、已改動、改了一半)後之各輪: 觸發任務與既有數據實際之內容相符, 仍有差異者照變更階段重試, 最終與最新數據相符
//  P4. funAdd拋錯(既有數據未改動、已改動)後之各輪: 仍只在最新數據者照新增階段重試, 已在既有數據者補齊兩紀錄而不重複呼叫, 其後來源移除者視同完整任務仍在而移除紀錄
//  P5. 註記之寫入與改寫不另發事件: funModify每輪皆失敗者, 各輪之事件只有start...與error
//  P6. 使用端函數改動所收數據之主鍵者, 紀錄仍歸於原主鍵, 不留註記值
//  P7. 啟用刪除防抖而主鍵不可作為tag檔名者, 新增階段同樣先寫註記值, 成功後改寫; funAdd失敗者留註記值
//  P8. 啟用前之既有數據(兩份數據皆有而無任何紀錄與tag)其內容變更而funModify未成功者(既有數據未改動、改了一半): 各輪觸發任務皆無該筆, 觸發端不收到舊內容之新增; 成功後只收到1次最新內容之新增. funModify拋錯而既有數據實際已改動者, 次輪補寫即最新內容. 變更未成功而來源改回既有數據之內容者, 補寫1次該內容(限制)
//以上啟用與未啟用刪除防抖皆同; 各寫檔點失敗或中止之收斂見unit-converge, 多個故障輪之組合見unit-stateSearch
describe('pending', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/pending'
    let num = 0
    let msgState = 'failed to update task state'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = () => {
        num++
        return `${fdBase}/c${num}`
    }

    let boom = () => {
        throw new Error('mock failure')
    }

    //itemHalf, itemOld, itemNew, 變更案之三種內容: 兩欄位皆為舊值、只第1欄位為新值、皆為新值
    let itemOld = { id: 'k', a: 'a-old', b: 'b-old' }
    let itemHalf = { id: 'k', a: 'a-new', b: 'b-old' }
    let itemNew = { id: 'k', a: 'a-new', b: 'b-new' }

    //startModify, 兩份數據皆有而內容不同, 兩紀錄為舊內容
    let startModify = () => {
        let fd = newCase()
        seedAt(fd, '011', t0, 'k', { hashActual: hashOf(itemOld), hashTrigger: hashOf(itemOld) })
        return { fd, world: { src: [itemOf('keep'), itemNew], cur: [itemOf('keep'), itemOld], calls: [], dead: false } }
    }

    //startAdd, 只在最新數據, 兩紀錄皆無
    let startAdd = () => {
        let fd = newCase()
        seedAt(fd, '000', t0)
        return { fd, world: mkWorld(true, false) }
    }

    for (let [on, base] of [['啟用', {}], ['未啟用', { timeToleranceRemove: 0 }]]) {

        //P1
        it(`${on}刪除防抖: 呼叫funAdd與funModify時完整任務已為註記值而觸發任務未變動, 成功後兩紀錄皆為最新內容; 觸發任務紀錄自始至終不含註記值`, async function() {
            let texts = []
            let ori = fs.renameSync
            fs.renameSync = function(...args) {
                texts.push([path.resolve(String(args[1])), fs.readFileSync(args[0], 'utf8')])
                return ori.apply(this, args)
            }
            try {
                for (let [start, item, trigger] of [[startAdd, itemOf('k'), ''], [startModify, itemNew, hashOf(itemOld)]]) {
                    let { fd, world } = start()
                    let seen = []
                    let fun = async (v) => {
                        seen.push([v.id, recordsOf(fd).actual.get('k'), recordsOf(fd).trigger.get('k')])
                        world.cur = [itemOf('keep'), v]
                    }
                    let r = await roundAt(t0, fd, world, { ...base, funAdd: fun, funModify: fun })
                    assert.deepEqual([seen, r.endArg.failed], [[['k', pending, trigger]], []])
                    assert.deepEqual([snapOf(fd).actual, snapOf(fd).trigger], [hashOf(item), hashOf(item)])
                }
            }
            finally {
                fs.renameSync = ori
            }
            let has = (name) => texts.filter(([p, c]) => p.split(path.sep).includes(name) && c.includes(pending)).length
            assert.deepEqual([has('taskCpActualSrc'), has('taskCpSrc')], [2, 0])
        })

        //P2
        for (let mode of ['add', 'modify']) {
            for (let [kind, name, code, msg] of [
                ['讀取', 'readFileSync', { code: 'EPERM' }, 'failed to read task record'],
                ['解析', '', {}, 'invalid task record: must be a JSON object'],
                ['寫入', 'renameSync', { code: 'ENOSPC' }, 'failed to write task record'],
            ]) {
                it(`${on}刪除防抖, ${mode}階段之註記${kind}失敗: 不呼叫使用端函數, 該項失敗而兩紀錄不變, 其餘項照常; 下一輪重試成功`, async function() {
                    let { fd, world } = mode === 'add' ? startAdd() : startModify()
                    world.src.push(itemOf('next'))
                    let snap = snapOf(fd)
                    let fp = `${dirsOf(fd).fdTaskCpActualSrc}/fpHash.json`
                    if (!fs.existsSync(fp)) {
                        fs.writeFileSync(fp, '{}', 'utf8')
                    }
                    let txt = fs.readFileSync(fp, 'utf8')

                    //自該項之start...起失敗, 至其error事件止
                    let restore = null
                    let r = await roundAt(t0, fd, world, base, {
                        onChange: (v) => {
                            if (v.id === 'k' && v.msg === 'start...') {
                                if (name) {
                                    restore = failOn(name, isActualRecord(fd), code.code)
                                }
                                else {
                                    fs.writeFileSync(fp, 'not json', 'utf8')
                                    restore = () => fs.writeFileSync(fp, txt, 'utf8')
                                }
                            }
                            else if (v.id === 'k' && v.type === 'error') {
                                restore()
                            }
                        },
                    })
                    let event = mode === 'add' ? 'proc-add-callfun-add' : 'proc-diff-callfun-modify'
                    assert.deepEqual(world.calls, ['add next'])
                    assert.deepEqual(r.endArg.failed, [{ id: 'k', mode, event, msg: msgState }])
                    assert.deepEqual(r.msLog.error, [{ event, id: 'k', ...code, msg }])
                    assert.deepEqual([r.endArg.success.add, snapOf(fd)], [['next'], snap])

                    r = await roundAt(t0 + 1000, fd, world, base)
                    let hash = hashOf(mode === 'add' ? itemOf('k') : itemNew)
                    assert.deepEqual([world.calls, r.endArg.failed], [['add next', `${mode} k`], []])
                    assert.deepEqual(snapOf(fd), { state: '011', actual: hash, trigger: hash })
                })
            }
        }

        //P3; 各案列其後第1輪之事件、呼叫funModify時觸發任務之內容(無呼叫者為null)
        for (let [name, item, events, trigger] of [
            ['未改動', itemOld, ['modify:start...', 'modify:done'], itemOld],
            ['已改動', itemNew, ['retake:restore-record'], null],
            ['改了一半', itemHalf, ['retake:restore-record', 'modify:start...', 'modify:done'], itemHalf],
        ]) {
            it(`${on}刪除防抖, funModify拋錯而既有數據${name}: 該輪觸發任務不變而完整任務為註記值; 下一輪觸發任務依既有數據補齊${trigger ? '後照變更階段重試' : '而不再呼叫funModify'}, 其後無事`, async function() {
                let { fd, world } = startModify()
                let r = await roundAt(t0, fd, world, {
                    ...base,
                    funModify: async () => {
                        world.cur = [itemOf('keep'), item]
                        boom()
                    },
                })
                assert.deepEqual([snapOf(fd), eventsOf(r)], [{ state: '0p1', actual: pending, trigger: hashOf(itemOld) }, ['modify:start...', 'modify-error:mock failure']])
                assert.deepEqual(r.endArg.failed.map((v) => [v.id, v.msg]), [['k', 'funModify failed']])

                let seen = null
                r = await roundAt(t0 + 1000, fd, world, {
                    ...base,
                    funModify: async (v) => {
                        seen = recordsOf(fd).trigger.get('k')
                        world.cur = [itemOf('keep'), v]
                    },
                })
                let final = { state: '011', actual: hashOf(itemNew), trigger: hashOf(itemNew) }
                assert.deepEqual([eventsOf(r), seen, r.endArg.failed], [events, trigger && hashOf(trigger), []])
                assert.deepEqual([snapOf(fd), world.cur[1]], [final, itemNew])

                r = await roundAt(t0 + 2000, fd, world, base)
                assert.deepEqual([snapOf(fd), eventsOf(r), world.calls], [final, [], []])
            })
        }

        //P8
        //startOld, 啟用前之既有數據而來源之內容已變更, 尚無任何紀錄
        let startOld = () => {
            let fd = newCase()
            seedAt(fd, '000', t0)
            return { fd, world: { src: [itemOf('keep'), itemNew], cur: [itemOf('keep'), itemOld], calls: [], dead: false } }
        }

        //watch, 觸發任務紀錄每次寫入後該主鍵之內容, 只記有變動者
        let watch = async (fd, out, fun) => {
            let fp = path.resolve(`${dirsOf(fd).fdTaskCpSrc}/fpHash.json`)
            let ori = fs.renameSync
            fs.renameSync = function(...args) {
                let r = ori.apply(this, args)
                if (path.resolve(String(args[1])) === fp) {
                    let hash = JSON.parse(fs.readFileSync(fp, 'utf8')).k || ''
                    if (hash !== (out.at(-1) || '')) {
                        out.push(hash)
                    }
                }
                return r
            }
            try {
                return await fun()
            }
            finally {
                fs.renameSync = ori
            }
        }

        for (let [name, item] of [['未改動', itemOld], ['改了一半', itemHalf]]) {
            it(`${on}刪除防抖, 啟用前之既有數據變更而funModify每輪皆拋錯(既有數據${name}): 各輪觸發任務皆無該筆, 只有start...與error事件; funModify成功後觸發端只收到1次最新內容之新增, 其後無事`, async function() {
                let { fd, world } = startOld()
                let out = []
                for (let t of [t0, t0 + 1000, t0 + tol, t0 + tol * 2]) {
                    let r = await watch(fd, out, () => roundAt(t, fd, world, {
                        ...base,
                        funModify: async () => {
                            world.cur = [itemOf('keep'), item]
                            boom()
                        },
                    }))
                    assert.deepEqual([snapOf(fd), eventsOf(r), out], [{ state: '0p0', actual: pending, trigger: '' }, ['modify:start...', 'modify-error:mock failure'], []])
                    assert.deepEqual(r.endArg.failed.map((v) => [v.id, v.msg]), [['k', 'funModify failed']])
                }
                for (let [t, events] of [[t0 + tol * 3, ['modify:start...', 'modify:done']], [t0 + tol * 4, []]]) {
                    let r = await watch(fd, out, () => roundAt(t, fd, world, base))
                    assert.deepEqual([snapOf(fd), eventsOf(r), r.endArg.failed], [{ state: '011', actual: hashOf(itemNew), trigger: hashOf(itemNew) }, events, []])
                }
                assert.deepEqual([out, world.calls], [[hashOf(itemNew)], ['modify k']])
            })
        }

        it(`${on}刪除防抖, 啟用前之既有數據變更而funModify拋錯, 其後兩份數據相同(既有數據實際已改動, 或來源改回原內容): 次輪補寫1次既有數據之內容, 不再呼叫funModify, 其後無事`, async function() {
            for (let [item, src] of [[itemNew, itemNew], [itemOld, itemOld]]) {
                let { fd, world } = startOld()
                let out = []
                await watch(fd, out, () => roundAt(t0, fd, world, {
                    ...base,
                    funModify: async () => {
                        world.cur = [itemOf('keep'), item]
                        boom()
                    },
                }))
                assert.deepEqual([stateOf(fd), out], ['0p0', []])
                world.src = [itemOf('keep'), src]
                for (let [t, events] of [[t0 + 1000, ['retake:restore-record']], [t0 + tol * 2, []]]) {
                    let r = await watch(fd, out, () => roundAt(t, fd, world, base))
                    assert.deepEqual([snapOf(fd), eventsOf(r)], [{ state: '011', actual: hashOf(item), trigger: hashOf(item) }, events])
                }
                assert.deepEqual([out, world.calls], [[hashOf(item)], []])
            }
        })

        //P5
        it(`${on}刪除防抖, funModify每輪皆失敗且未改動既有數據: 各輪之事件相同(無補寫事件), 觸發任務停在舊內容; 來源恢復舊內容後兩紀錄為舊內容`, async function() {
            let { fd, world } = startModify()
            for (let t of [t0, t0 + 1000, t0 + tol * 2]) {
                let r = await roundAt(t, fd, world, { ...base, funModify: async () => boom() })
                assert.deepEqual([snapOf(fd), eventsOf(r)], [{ state: '0p1', actual: pending, trigger: hashOf(itemOld) }, ['modify:start...', 'modify-error:mock failure']])
            }
            world.src = [itemOf('keep'), itemOld]
            let r = await roundAt(t0 + tol * 3, fd, world, base)
            assert.deepEqual([snapOf(fd), eventsOf(r)], [{ state: '011', actual: hashOf(itemOld), trigger: hashOf(itemOld) }, []])
        })

        //P4
        it(`${on}刪除防抖, funAdd拋錯而既有數據未改動: 觸發任務無該筆而完整任務為註記值, 下一輪照新增階段重試`, async function() {
            let { fd, world } = startAdd()
            let r = await roundAt(t0, fd, world, { ...base, funAdd: async () => boom() })
            assert.deepEqual([snapOf(fd), eventsOf(r)], [{ state: '0p0', actual: pending, trigger: '' }, ['add:start...', 'add-error:mock failure']])
            r = await roundAt(t0 + 1000, fd, world, base)
            assert.deepEqual([stateOf(fd), eventsOf(r), world.calls], ['011', ['add:start...', 'add:done'], ['add k']])
        })

        it(`${on}刪除防抖, funAdd拋錯而既有數據已改動: 下一輪由既有數據補齊兩紀錄, 不重複呼叫funAdd`, async function() {
            let { fd, world } = startAdd()
            await roundAt(t0, fd, world, {
                ...base,
                funAdd: async (v) => {
                    world.cur.push(v)
                    boom()
                },
            })
            assert.equal(stateOf(fd), '0p0')
            let r = await roundAt(t0 + 1000, fd, world, base)
            let hash = hashOf(itemOf('k'))
            assert.deepEqual([snapOf(fd), eventsOf(r), world.calls], [{ state: '011', actual: hash, trigger: hash }, ['retake:restore-record'], []])
        })

        it(`${on}刪除防抖, funAdd拋錯而既有數據未改動, 其後來源移除該筆: 移除其註記值, 不寫tag, 觸發任務自始未出現該筆`, async function() {
            let { fd, world } = startAdd()
            await roundAt(t0, fd, world, { ...base, funAdd: async () => boom() })
            world.src = [itemOf('keep')]
            let r = await roundAt(t0 + 1000, fd, world, base)
            assert.deepEqual([snapOf(fd), eventsOf(r)], [{ state: '000', actual: '', trigger: '' }, ['retake:remove-record']])
        })

        //P6
        it(`${on}刪除防抖, funAdd與funModify改動所收數據之主鍵: 兩紀錄仍歸於原主鍵, 不留註記值, 他主鍵無紀錄; 其後無事`, async function() {
            for (let start of [startAdd, startModify]) {
                let { fd, world } = start()
                let fun = async (v) => {
                    world.cur = [itemOf('keep'), { ...v }]
                    v.id = 'changed'
                }
                await roundAt(t0, fd, world, { ...base, funAdd: fun, funModify: fun })
                let snap = snapOf(fd)
                assert.deepEqual([snap.state, snap.actual === snap.trigger], ['011', true])
                assert.deepEqual(snapOf(fd, 'changed'), { state: '000', actual: '', trigger: '' })
                let r = await roundAt(t0 + 1000, fd, world, base)
                assert.deepEqual([snapOf(fd), eventsOf(r)], [snap, []])
            }
        })

    }

    it('註記值含不屬於base64之字元, 不可能與任一筆數據之hash相同', function() {
        assert.match(hashOf(itemOf('k')), /^[A-Za-z0-9+/=]+$/)
        assert.ok(w.isestr(pending) && !/^[A-Za-z0-9+/=]+$/.test(pending))
    })

    //P7
    it('啟用刪除防抖而主鍵不可作為tag檔名: 新增階段先寫註記值, 成功後兩紀錄為該筆之hash; funAdd失敗者留註記值而無觸發任務', async function() {
        let recs = (fd, id) => [recordsOf(fd).actual.get(id), recordsOf(fd).trigger.get(id)]
        let fd = newCase()
        let world = mkWorld(true, false, 'a/b')
        let during = null
        let r = await roundAt(t0, fd, world, {
            funAdd: async () => {
                during = recs(fd, 'a/b')
            },
        })
        let hash = hashOf(itemOf('a/b'))
        assert.deepEqual([during, recs(fd, 'a/b')], [[pending, ''], [hash, hash]])
        assert.deepEqual([r.endArg.success.add, r.endArg.failed], [['a/b'], []])

        fd = newCase()
        r = await roundAt(t0, fd, mkWorld(true, false, 'a/b'), { funAdd: async () => boom() })
        assert.deepEqual([recs(fd, 'a/b'), r.endArg.failed.map((v) => v.msg)], [[pending, ''], ['funAdd failed']])

        //funAdd改動所收數據之主鍵, 仍歸於原主鍵
        fd = newCase()
        r = await roundAt(t0, fd, mkWorld(true, false, 'a/b'), {
            funAdd: async (v) => {
                v.id = 'ab'
            },
        })
        assert.deepEqual([r.endArg.success.add, recs(fd, 'a/b').every((v) => v !== '' && v !== pending), recs(fd, 'ab')], [['a/b'], true, ['', '']])
    })

})
