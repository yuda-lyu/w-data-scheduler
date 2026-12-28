import fs from 'fs'
import path from 'path'
import { spawn } from 'child_process'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf, recordsOf } from './tools/runScheduler.mjs'
import { keyCell as id, seed, stateOf, round, brief, failOn, isTagFile, isActualRecord, fpTagOf, timeToleranceCell } from './tools/tagCell.mjs'
import { withDate } from './tools/mockEnv.mjs'


//規格對應(R-11 3, 殘留之舊tag):
//  K1. 項目再現時未能刪除其tag者(取消待刪與新增階段兩次刪除皆被拒、皆讀不到該tag之狀態, 或第1次刪除被拒而行程於寫入紀錄後第2次刪除前中止), 狀態為'111'; 其後一輪該項目仍在兩份數據者由收斂步驟釋放該tag; 其後真正缺漏時(不論該tag是否已釋放), tag之時間為該輪, 須等滿容許時間才釋放
//  K2. 重寫先於移除完整任務; 重寫失敗或讀取完整任務紀錄失敗者該項失敗, tag與兩紀錄不變, 下一輪重試
//  K3. 完整任務已不在者(待刪中之tag)不重寫, 依原時間到期
//  K4. 重寫時發出與新建相同之add-tag事件
describe('leftTag', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/leftTag'
    let msgState = 'failed to update task state'
    let evRemove = 'proc-remove-callfun-remove'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    let tol = timeToleranceCell

    //時鐘: 各輪以固定時刻執行, 使到期與否只取決於所給之時刻
    let t0 = new Date('2024-01-01T00:00:00Z').getTime()

    //at, 於時刻t執行一輪
    let at = (t, fd, mode, o = {}, k = id) => withDate(() => t, () => round(fd, mode, o, k))

    let msOfTag = (fd, k = id) => new Date(JSON.parse(fs.readFileSync(fpTagOf(fd, k), 'utf8')).time).getTime()

    let msgsRemove = (r) => r.msLog.info.filter((v) => v.event === evRemove).map((v) => v.msg)

    let msgsRetake = (r) => r.msLog.info.filter((v) => v.event === 'proc-retake-remove').map((v) => v.msg)

    //withFail, 注入失敗後執行fun
    let withFail = async (restore, fun) => {
        try {
            return await fun()
        }
        finally {
            restore()
        }
    }

    //runChildExit, 以子行程執行一輪新增, 收斂步驟刪除tag檔被拒, 於寫入兩紀錄後再次刪除之前結束行程
    let runChildExit = (fd) => {
        return new Promise((resolve, reject) => {
            let cp = spawn(process.execPath, ['./test/tools/exitChild.mjs', fd], { windowsHide: true })
            let out = ''
            cp.stdout.on('data', (d) => {
                out += d
            })
            cp.stderr.on('data', (d) => {
                out += d
            })
            cp.on('error', reject)
            cp.on('close', (code) => resolve({ code, out }))
        })
    }

    //是否為殘留之tag以呼叫funRemove前之主鍵判定(R-03 9): 函數改動所收數據之主鍵者, 不得以改動後主鍵之完整任務判定
    it('funRemove改動所收數據之主鍵: 殘留之tag仍以該輪時刻重寫, 待刪中之tag仍不重寫', async function() {
        for (let [label, keyTo, time] of [['111', 'none', t0 + 1000], ['101', 'keep', t0]]) {
            let fd = newCase(`changed-${label}`)
            await at(t0, fd, 'add')
            await at(t0, fd, 'del')
            let rec = recordsOf(fd)
            if (label === '111') {
                rec.actual.set(id, 'h')
            }
            rec.actual.set('keep', 'h')
            rec.trigger.set('keep', 'h')
            assert.strict.deepEqual([stateOf(fd), msOfTag(fd)], [label, t0])

            let r = await at(t0 + 1000, fd, 'del', {
                funRemove: async (v) => {
                    v.id = keyTo
                },
            })
            assert.strict.deepEqual([brief(r).failed, brief(r).success.remove], [[], [id]], label)
            assert.strict.deepEqual([stateOf(fd), msOfTag(fd)], ['101', time], label)
            assert.strict.equal(rec.actual.get('keep'), 'h', label)
        }
    })

    //lefts, 項目再現而未能刪除其tag之三條路徑
    let lefts = [
        {
            name: '刪除tag被拒',
            tag: 'unlink',
            back: async (fd, t) => {
                let r = await withFail(failOn('unlinkSync', isTagFile(fd), 'EPERM'), () => at(t, fd, 'add'))
                assert.strict.deepEqual(brief(r).failed, [`add:${id}:${msgState}`])
                assert.strict.deepEqual(brief(r).errors, ['failed to delete tag file'])
            },
        },
        {
            name: '讀取tag檔之狀態被拒',
            tag: 'stat',
            back: async (fd, t) => {
                //使該輪對tag檔之狀態讀取(取消待刪、新增階段與補掃各1次)皆失敗: 讀不到者不得當成沒有tag, 該項失敗, 補掃亦記錄(R-14)
                let ori = fs.lstatSync
                let fp = path.resolve(fpTagOf(fd))
                let hit = 0
                fs.lstatSync = function(...args) {
                    if (path.resolve(String(args[0])) === fp) {
                        hit++
                        throw Object.assign(new Error('mock'), { code: 'EPERM' })
                    }
                    return ori.apply(this, args)
                }
                let r = await withFail(() => {
                    fs.lstatSync = ori
                }, () => at(t, fd, 'add'))
                assert.strict.equal(hit, 3, 'the injection is reached')
                assert.strict.deepEqual(brief(r).failed, [`add:${id}:${msgState}`])
                assert.strict.deepEqual(r.msLog.error, [
                    { event: 'proc-add-callfun-add', id, code: 'EPERM', msg: 'failed to read the state of a tag file' },
                    { event: 'proc-coreRetake', id, from: 'debounce', code: 'EPERM', msg: 'failed to read the state of a tag file' },
                ])
            },
        },
        {
            name: '第1次刪除tag被拒, 行程於寫入紀錄後第2次刪除前中止',
            tag: 'exit',
            back: async (fd) => {
                let r = await runChildExit(fd)
                assert.strict.equal(r.code, 7, `the child ends before the tag is deleted: ${r.out.slice(0, 500)}`)
            },
        },
    ]
    for (let [c, alive] of lefts.flatMap((c) => [[c, false], [c, true]])) {
        it(`再現時${c.name}: tag殘留; ${alive ? '其後一輪仍在兩份數據即釋放該tag; ' : ''}其後真正缺漏時須等滿容許時間才釋放`, async function() {
            let fd = newCase(`${c.tag}-${alive}`)

            //新增後缺漏, 寫入tag
            await at(t0, fd, 'add')
            await at(t0, fd, 'del')
            assert.strict.deepEqual([stateOf(fd), msOfTag(fd)], ['101', t0])

            //再現, tag未能刪除
            await c.back(fd, t0 + 1000)
            assert.strict.deepEqual([stateOf(fd), msOfTag(fd)], ['111', t0])

            //正常之輪: 殘留之tag已逾容許時間, 只刪除該tag, 不移除觸發任務
            let r = null
            if (alive) {
                r = await at(t0 + tol * 2, fd, 'alive')
                assert.strict.deepEqual([stateOf(fd), msgsRetake(r), brief(r).errors], ['011', ['release-tag'], []])
            }

            //真正缺漏: 殘留之tag早已逾容許時間, 不得於當輪釋放, 起算時間為本輪
            let t1 = t0 + tol * 10
            r = await at(t1, fd, 'del')
            assert.strict.deepEqual([brief(r).success.remove, brief(r).failed, brief(r).errors], [[id], [], []])
            assert.strict.deepEqual([msgsRemove(r), msgsRetake(r)], [['start...', 'add-tag'], []])
            assert.strict.deepEqual([stateOf(fd), msOfTag(fd)], ['101', t1])

            //未滿容許時間
            r = await at(t1 + tol - 1, fd, 'gone')
            assert.strict.deepEqual([stateOf(fd), msgsRetake(r)], ['101', []])

            //滿容許時間
            r = await at(t1 + tol, fd, 'gone')
            assert.strict.deepEqual([stateOf(fd), msgsRetake(r)], ['000', ['release-tag', 'done']])
        })
    }

    it('數字主鍵: 殘留之tag同樣重寫', async function() {
        let fd = newCase('num')
        await at(t0, fd, 'add', {}, 123)
        await at(t0, fd, 'del', {}, 123)
        await withFail(failOn('unlinkSync', isTagFile(fd, 123), 'EPERM'), () => at(t0, fd, 'add', {}, 123))
        assert.strict.deepEqual([stateOf(fd, 123), msOfTag(fd, 123)], ['111', t0])
        let t1 = t0 + tol * 10
        let r = await at(t1, fd, 'del', {}, 123)
        assert.strict.deepEqual([brief(r).success.remove, stateOf(fd, 123), msOfTag(fd, 123)], [[123], '101', t1])
    })

    //K2
    it('重寫先於移除完整任務', async function() {
        let fd = newCase('order')
        seed(fd, '111')
        let seen = []
        let ori = fs.renameSync
        fs.renameSync = function(...args) {
            let p = path.resolve(String(args[1]))
            if (isTagFile(fd)(p)) {
                seen.push('tag')
            }
            else if (isActualRecord(fd)(p)) {
                seen.push('actual')
            }
            return ori.apply(this, args)
        }
        await withFail(() => {
            fs.renameSync = ori
        }, () => round(fd, 'del'))
        assert.strict.deepEqual(seen, ['tag', 'actual'])
        assert.strict.equal(stateOf(fd), '101')
    })

    it('重寫失敗: 該項失敗, tag與兩紀錄不變, 不釋放; 下一輪(差異仍在)重試成功並自該輪起算', async function() {
        let fd = newCase('writeFail')
        await at(t0, fd, 'add')
        await at(t0, fd, 'del')
        await withFail(failOn('unlinkSync', isTagFile(fd), 'EPERM'), () => at(t0, fd, 'add'))
        let t1 = t0 + tol * 10
        let r = await withFail(failOn('writeFileSync', isTagFile(fd), 'ENOSPC'), () => at(t1, fd, 'del'))
        assert.strict.deepEqual(brief(r).failed, [`remove:${id}:${msgState}`])
        assert.strict.deepEqual(r.msLog.error, [{ event: evRemove, id, code: 'ENOSPC', msg: 'failed to write tag file' }])
        assert.strict.deepEqual(msgsRemove(r), ['start...'])
        assert.strict.deepEqual([stateOf(fd), msOfTag(fd), fs.readdirSync(dirsOf(fd).fdTagRemove)], ['111', t0, [id]])
        let t2 = t1 + 1000
        r = await at(t2, fd, 'del')
        assert.strict.deepEqual([brief(r).success.remove, stateOf(fd), msOfTag(fd)], [[id], '101', t2])
    })

    it('刪除階段判定時讀取完整任務紀錄失敗(只1次, 或持續): 該項失敗, tag與兩紀錄不變, 不釋放; 下一輪重試成功並自該輪起算', async function() {
        for (let nFail of [1, Infinity]) {
            let fd = newCase(`readFail${nFail}`)
            await at(t0, fd, 'add')
            await at(t0, fd, 'del')
            await withFail(failOn('unlinkSync', isTagFile(fd), 'EPERM'), () => at(t0, fd, 'add'))
            let ori = fs.readFileSync
            let num = 0
            let removed = false
            fs.readFileSync = function(...args) {
                if (removed && isActualRecord(fd)(path.resolve(String(args[0])))) {
                    num++
                    if (num <= nFail) {
                        throw Object.assign(new Error('mock'), { code: 'EPERM' })
                    }
                }
                return ori.apply(this, args)
            }
            let t1 = t0 + tol * 10
            let r = await withFail(() => {
                fs.readFileSync = ori
            }, () => at(t1, fd, 'del', {
                funRemove: async () => {
                    removed = true //其前之收斂步驟亦讀取該紀錄, 不計
                },
            }))
            assert.strict.deepEqual(brief(r).failed, [`remove:${id}:${msgState}`])
            assert.strict.deepEqual(r.msLog.error[0], { event: evRemove, id, code: 'EPERM', msg: 'failed to read task record' })
            assert.strict.deepEqual([stateOf(fd), msOfTag(fd)], ['111', t0])
            r = await at(t1 + 1000, fd, 'del')
            assert.strict.deepEqual([brief(r).success.remove, stateOf(fd), msOfTag(fd)], [[id], '101', t1 + 1000])
        }
    })

    //K3
    it('待刪中之tag(完整任務已不在)而既有數據仍列該筆: 不重寫, 依原時間到期', async function() {
        let fd = newCase('pending')
        await at(t0, fd, 'add')
        await at(t0, fd, 'del')
        let r = await at(t0 + tol - 1000, fd, 'del')
        assert.strict.deepEqual([msgsRemove(r), msgsRetake(r)], [['start...'], []])
        assert.strict.deepEqual([brief(r).success.remove, stateOf(fd), msOfTag(fd)], [[id], '101', t0])
        r = await at(t0 + tol, fd, 'del')
        assert.strict.deepEqual([stateOf(fd), msgsRetake(r)], ['000', ['release-tag', 'done']])
    })

})
