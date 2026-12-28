import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert/strict'
import { createHash } from 'crypto'
import WDataScheduler from '../src/WDataScheduler.mjs'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { seed, stateOf, dataOf, itemOf, round, brief, fpTagOf, tagOld, timeToleranceCell } from './tools/tagCell.mjs'
import { withLinks } from './tools/mockEnv.mjs'


//規格對應(R-13 5, R-12 1, 多個來源誤用同一fdTagRemove):
//  S1. tag內容另有欄位idSrc, 為來源之識別(64碼十六進位), 不含路徑文字; 同一來源恆同(整個專案搬移、以連結或不同寫法給同一資料夾者亦同), 不同來源相異
//  S2. 他來源之tag: 收斂步驟、新增階段、取消待刪與補掃皆不刪除亦不改寫, 其來源仍依容許時間釋放而移除其觸發任務
//  S3. 讀到他來源之tag之輪發出1筆warn事件{ event: 'foreign-tag', msg }, 固定文字不列主鍵, 不隨tag個數增加; 沒有他來源之tag者不發
//  S4. 刪除項之主鍵已有他來源之tag: 於呼叫funRemove之前判定, 該項失敗(固定訊息), 任務狀態不變; 該tag消失後下輪即成功; funRemove執行期間才出現者, 該項失敗而不覆寫
//  S5. 收斂步驟須寫tag而同位置為他來源之tag者不處理, 該tag消失後下輪補寫
//  S6. 沒有該欄位(舊版所寫)、欄位無效者視為自己之tag, 處置同以往
//  S7. 啟用刪除防抖而資料夾之實際位置讀不到者, 建構即拒絕(固定訊息, 不帶路徑)
describe('tagSource', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/tagSource'
    let evRemove = 'proc-remove-callfun-remove'
    let msgState = 'failed to update task state'
    let msgForeign = 'tag file of this key belongs to another source'
    let evForeign = { event: 'foreign-tag', msg: 'fdTagRemove has tag files of another source, use one folder for each source' }

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //newCase
    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(fd)
        return fd
    }

    //newPair, 兩個來源a與b, 任務紀錄資料夾各自獨立而共用a之tag資料夾; shared為b所用之選項
    let newPair = (tag) => {
        let fd = newCase(tag)
        let fdA = `${fd}/a`
        let fdB = `${fd}/b`
        return { fdA, fdB, shared: { fdTagRemove: dirsOf(fdA).fdTagRemove } }
    }

    //readTag, writeTag
    let readTag = (fd, id = 'k') => JSON.parse(fs.readFileSync(fpTagOf(fd, id), 'utf8'))
    let writeTag = (fd, o, id = 'k') => {
        w.fsCreateFolder(dirsOf(fd).fdTagRemove)
        fs.writeFileSync(fpTagOf(fd, id), JSON.stringify(o), 'utf8')
    }

    //expire, 使既有之tag到期而保留其餘欄位
    let expire = (fd, id = 'k') => {
        writeTag(fd, { ...readTag(fd, id), time: JSON.parse(tagOld).time }, id)
    }

    //warnsOf, 本輪之foreign-tag事件(change事件與srLog.warn須一致)
    let warnsOf = (r) => {
        let ms = r.msChange.filter((v) => v.event === 'foreign-tag')
        assert.ok(ms.every((v) => v.type === 'warn'))
        let logs = r.msLog.warn.filter((v) => v.event === 'foreign-tag')
        assert.deepEqual(ms.map(({ type, ...v }) => v), logs)
        return logs
    }

    //foreign, 他來源所寫之tag內容
    let foreign = (time = w.now2str()) => ({ time, hash: '', idSrc: 'f'.repeat(64) })

    //S1
    it('tag內容帶來源識別: 64碼十六進位, 不含路徑文字; 不同來源相異, 同一來源於各輪相同', async function() {
        let { fdA, fdB, shared } = newPair('id')
        seed(fdA, '011')
        seed(fdB, '011', 'k2')
        await round(fdA, 'del')
        await round(fdB, 'del', shared, 'k2')
        let a = readTag(fdA)
        let b = readTag(fdA, 'k2')
        assert.deepEqual(Object.keys(a), ['time', 'hash', 'idSrc'])
        assert.match(a.idSrc, /^[0-9a-f]{64}$/)
        assert.match(b.idSrc, /^[0-9a-f]{64}$/)
        assert.notEqual(a.idSrc, b.idSrc)
        seed(fdA, '011', 'k3')
        await round(fdA, 'del', {}, 'k3')
        assert.equal(readTag(fdA, 'k3').idSrc, a.idSrc)
    })

    for (let timeToleranceRemove of [1, timeToleranceCell]) {
        it(`識別為fdTaskCpActualSrc相對於fdTagRemove之位置(分隔字元為/)之SHA-256: 容許時間${timeToleranceRemove}毫秒`, async function() {
            let fd = newCase(`value${timeToleranceRemove}`)
            seed(fd, '011')
            await round(fd, 'del', { timeToleranceRemove })
            assert.equal(readTag(fd).idSrc, createHash('sha256').update('../taskCpActualSrc').digest('hex'))
        })
    }

    it('整個專案搬移後仍認得自己之tag: 到期即釋放, 不發foreign-tag', async function() {
        let fd = newCase('move')
        seed(`${fd}/from`, '011')
        await round(`${fd}/from`, 'del')
        fs.renameSync(`${fd}/from`, `${fd}/to`)
        expire(`${fd}/to`)
        let r = await round(`${fd}/to`, 'gone')
        assert.deepEqual(warnsOf(r), [])
        assert.equal(stateOf(`${fd}/to`), '000')
    })

    it('以連結或絕對路徑給同一資料夾: 識別相同, 到期即釋放', async function() {
        let fd = newCase('link')
        let { fdTagRemove, fdTaskCpActualSrc } = dirsOf(fd)
        seed(fd, '011')
        await round(fd, 'del')
        let id = readTag(fd).idSrc
        await withLinks([[`${fd}/linkTag`, fdTagRemove, null], [`${fd}/linkActual`, fdTaskCpActualSrc, null]], async () => {
            seed(fd, '011', 'k2')
            await round(fd, 'del', { fdTagRemove: `${fd}/linkTag`, fdTaskCpActualSrc: `${fd}/linkActual` }, 'k2')
            seed(fd, '011', 'k3')
            await round(fd, 'del', { fdTagRemove: path.resolve(fdTagRemove), fdTaskCpActualSrc: path.resolve(fdTaskCpActualSrc) }, 'k3')
        })
        assert.deepEqual([readTag(fd, 'k2').idSrc, readTag(fd, 'k3').idSrc], [id, id])
    })

    //S2, S3
    it('共用tag資料夾: b兩份數據皆有k之各輪不刪除a之tag, a到期後照常釋放而移除其觸發任務', async function() {
        let { fdA, fdB, shared } = newPair('share')
        seed(fdA, '011')
        seed(fdB, '011')
        await round(fdA, 'del')
        assert.equal(stateOf(fdA), '101')
        let txt = fs.readFileSync(fpTagOf(fdA), 'utf8')
        for (let mode of ['alive', 'add', 'gone']) {
            let r = await round(fdB, mode, shared)
            assert.deepEqual(warnsOf(r), [evForeign], mode)
            assert.deepEqual(r.msLog.error, [], mode)
            assert.equal(fs.readFileSync(fpTagOf(fdA), 'utf8'), txt, mode)
            assert.ok(!r.msChange.some((v) => v.msg === 'release-tag'), mode)
        }
        expire(fdA)
        let r = await round(fdA, 'gone')
        assert.deepEqual(warnsOf(r), [])
        assert.equal(stateOf(fdA), '000')
    })

    it('他來源之tag已到期: 補掃不刪除, 自己同主鍵之觸發任務不移除', async function() {
        let fd = newCase('expired')
        seed(fd, '001')
        let o = foreign(JSON.parse(tagOld).time)
        writeTag(fd, o)
        let r = await round(fd, 'gone')
        assert.deepEqual(warnsOf(r), [evForeign])
        assert.deepEqual(readTag(fd), o)
        assert.equal(recordsOf(fd).trigger.get('k'), 'hS')
        assert.ok(!r.msChange.some((v) => v.event === 'proc-retake-remove'))
    })

    it('待刪中之主鍵再次出現而同位置為他來源之tag: 不刪除該tag, 新增照常成功', async function() {
        let fd = newCase('returned')
        seed(fd, '001')
        writeTag(fd, foreign())
        let r = await round(fd, 'add')
        assert.deepEqual(r.endArg.success.add, ['k'])
        assert.deepEqual(r.endArg.failed, [])
        assert.equal(readTag(fd).idSrc, foreign().idSrc)
        assert.deepEqual(warnsOf(r), [evForeign])
        assert.ok(!r.msChange.some((v) => v.msg === 'release-tag'))
    })

    it('多個他來源之tag: 每輪只發1筆warn; 只有自己之tag者不發', async function() {
        let fd = newCase('warnOnce')
        for (let id of ['x1', 'x2', 'x3']) {
            writeTag(fd, foreign(), id)
        }
        for (let i = 0; i < 2; i++) {
            assert.deepEqual(warnsOf(await round(fd, 'gone')), [evForeign], `round ${i}`)
        }
        for (let id of ['x1', 'x2', 'x3']) {
            fs.unlinkSync(fpTagOf(fd, id))
        }
        seed(fd, '101')
        assert.deepEqual(warnsOf(await round(fd, 'gone')), [])
    })

    //S4
    it('刪除項之主鍵已有他來源之tag: 不呼叫funRemove而該項失敗, 狀態與該tag不變; 該tag消失後下輪成功', async function() {
        let { fdA, fdB, shared } = newPair('delConflict')
        seed(fdA, '011')
        seed(fdB, '011')
        await round(fdA, 'del')
        let txt = fs.readFileSync(fpTagOf(fdA), 'utf8')
        let called = []
        let opt = {
            ...shared,
            funRemove: async (v) => {
                called.push(v.id)
            },
        }
        let r = await round(fdB, 'del', opt)
        assert.deepEqual(called, [])
        assert.deepEqual(brief(r), { failed: [`remove:k:${msgState}`], success: { add: [], modify: [], remove: [] }, errors: [msgForeign] })
        assert.deepEqual(r.msLog.error, [{ event: evRemove, id: 'k', msg: msgForeign }])
        assert.deepEqual(warnsOf(r), [evForeign])
        assert.equal(fs.readFileSync(fpTagOf(fdA), 'utf8'), txt)
        assert.deepEqual([recordsOf(fdB).actual.get('k'), recordsOf(fdB).trigger.get('k')], ['hA', 'hS'])
        expire(fdA)
        await round(fdA, 'gone')
        let r2 = await round(fdB, 'del', opt)
        assert.deepEqual(called, ['k'])
        assert.deepEqual(r2.endArg.success.remove, ['k'])
        assert.deepEqual([recordsOf(fdB).actual.get('k'), recordsOf(fdB).trigger.get('k')], ['', 'hS'])
        expire(fdA)
        await round(fdB, 'gone', shared)
        assert.equal(recordsOf(fdB).trigger.get('k'), '')
        assert.deepEqual(fs.readdirSync(shared.fdTagRemove), [])
    })

    it('funRemove執行期間才出現他來源之同名tag: 該項失敗, 不覆寫該tag, 完整任務與觸發任務不變', async function() {
        let fd = newCase('late')
        seed(fd, '011')
        let o = foreign()
        let r = await round(fd, 'del', { funRemove: async () => writeTag(fd, o) })
        assert.deepEqual(brief(r), { failed: [`remove:k:${msgState}`], success: { add: [], modify: [], remove: [] }, errors: [msgForeign] })
        assert.deepEqual(readTag(fd), o)
        assert.equal(stateOf(fd), '111')
    })

    //S5
    it('收斂步驟須寫tag而同位置為他來源之tag: 不覆寫且紀錄不變; 該tag消失後下輪補寫自己之tag', async function() {
        let fd = newCase('converge')
        seed(fd, '011')
        let o = foreign()
        writeTag(fd, o)
        let r = await round(fd, 'gone')
        assert.deepEqual(readTag(fd), o)
        assert.equal(stateOf(fd), '111')
        assert.deepEqual(r.msLog.error, [])
        fs.unlinkSync(fpTagOf(fd))
        await round(fd, 'gone')
        assert.equal(stateOf(fd), '101')
        assert.notEqual(readTag(fd).idSrc, o.idSrc)
    })

    //S6
    for (let [name, extra] of [['沒有該欄位', {}], ['空字串', { idSrc: '' }], ['非字串', { idSrc: 5 }], ['null', { idSrc: null }]]) {
        it(`tag之來源欄位為${name}: 視為自己之tag, 到期即釋放, 再次出現即刪除`, async function() {
            let fd = newCase(`legacy-${Object.keys(extra).length}-${typeof extra.idSrc}`)
            seed(fd, '001')
            writeTag(fd, { ...JSON.parse(tagOld), ...extra })
            let r = await round(fd, 'gone')
            assert.deepEqual(warnsOf(r), [])
            assert.equal(stateOf(fd), '000')
            seed(fd, '001')
            writeTag(fd, { ...JSON.parse(tagOld), ...extra })
            let r2 = await round(fd, 'add')
            assert.deepEqual(r2.endArg.success.add, ['k'])
            assert.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
        })
    }

    //S7
    it('啟用刪除防抖而資料夾之實際位置讀不到: 建構即拒絕, 固定訊息不帶路徑; 未啟用者照常執行', async function() {
        let ori = fs.realpathSync

        //只令求識別所用之fsRealPath取不到(以呼叫堆疊辨認); target為取不到之資料夾
        let run = async (target, fun) => {
            let wrap = (f) => (p, ...args) => {
                let isTarget = path.basename(String(p)) === target
                if (isTarget && new Error('stack').stack.includes('fsRealPathCore')) {
                    throw Object.assign(new Error('mock'), { code: 'EIO' })
                }
                return f.call(fs, p, ...args)
            }
            let mock = wrap(ori)
            mock.native = wrap(ori.native)
            fs.realpathSync = mock
            try {
                return await fun()
            }
            finally {
                fs.realpathSync = ori
            }
        }

        for (let target of ['tagRemove', 'taskCpActualSrc']) {
            let fd = newCase(`noReal-${target}`)
            let opt = { ...dirsOf(fd), ...dataOf('gone'), useShowLog: false, timeToleranceRemove: timeToleranceCell }
            let err = await run(target, () => WDataScheduler(opt).then(() => null, (e) => e))
            assert.ok(err instanceof Error, target)
            assert.equal(err.message, 'invalid working folders: they must be paths whose real location can be read')
            assert.ok(!String(err.stack).includes(target), 'no path in the error')
            let r = await run(target, () => runRound(newCase(`noRealOff-${target}`), { funGetNew: async () => [itemOf('k')], funGetCurrent: async () => [] }))
            assert.deepEqual(r.endArg.success.add, ['k'])
        }
    })

})
