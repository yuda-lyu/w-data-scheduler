import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf } from './tools/runScheduler.mjs'
import { seed, stateOf, dataOf, itemOf, round, brief, fpTagOf, failOn, isActualRecord, tagOld } from './tools/tagCell.mjs'
import { withFsFail } from './tools/mockEnv.mjs'


//規格對應(R-09 2、8, R-11 3, 刪除階段之tag狀態判定時點):
//  P1. 啟用刪除防抖時, 呼叫funRemove之前先判定: tag資料夾無法列舉或已消失(不論該主鍵有無tag), 或同位置有只差大小寫之他鍵tag者, 該項失敗且不呼叫funRemove, 任務狀態與tag不變; 原因排除後下輪即成功
//  P1之1. 該判定之列舉每輪只做1次, 各主鍵共用其結果(已有tag者亦同; 其後由本輪寫入或刪除tag者同步更新, 不重新列舉), 補掃另列舉1次; 列舉失敗時該輪各刪除項皆失敗, 下輪重試
//  P2. funRemove之後再判定一次: 執行期間才出現之他鍵tag不得覆寫, 該項失敗
//  P3. 主鍵值不可作為tag檔名者funRemove照常呼叫, 該項失敗
//  P4. 未啟用刪除防抖時不判定
//  P5. 主鍵值為數字者以其字串形式比對檔名, 行為與字串主鍵相同
describe('delPrecheck', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/delPrecheck'
    let msgState = 'failed to update task state'
    let msgConflict = 'tag file of another key differs only by letter case'
    let evRemove = 'proc-remove-callfun-remove'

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

    //del, 執行一輪刪除階段, 並記錄funRemove收到之主鍵
    let del = async (fd, id = 'k', opt = {}) => {
        let called = []
        let r = await round(fd, 'del', {
            ...opt,
            funRemove: async (v) => {
                called.push(v.id)
                if (opt.funRemove) {
                    await opt.funRemove(v)
                }
            },
        }, id)
        return { r, called, ...brief(r) }
    }

    let lsTag = (fd) => fs.readdirSync(dirsOf(fd).fdTagRemove).sort()

    //P1
    it('只差大小寫之他鍵tag存在: funRemove不呼叫, 該項失敗, 他鍵tag與任務狀態不變, 每輪重試; 他鍵tag移除後下一輪刪除成功', async function() {
        if (!caseInsensitive) {
            this.skip()
        }
        let fd = newCase('conflict')
        seed(fd, '100', 'A1')
        seed(fd, '011', 'a1')
        let txt = fs.readFileSync(fpTagOf(fd, 'A1'), 'utf8')
        for (let i = 0; i < 2; i++) {
            let o = await del(fd, 'a1')
            assert.strict.deepEqual(o.called, [])
            assert.strict.deepEqual(o.failed, [`remove:a1:${msgState}`])
            assert.strict.deepEqual(o.success.remove, [])
            assert.strict.deepEqual(o.r.msLog.error, [{ event: evRemove, id: 'a1', msg: msgConflict }])
            assert.strict.deepEqual(lsTag(fd), ['A1'])
            assert.strict.equal(fs.readFileSync(fpTagOf(fd, 'A1'), 'utf8'), txt)
            assert.strict.equal(stateOf(fd, 'a1').slice(1), '11')
        }
        fs.unlinkSync(fpTagOf(fd, 'A1'))
        let o = await del(fd, 'a1')
        assert.strict.deepEqual(o.called, ['a1'])
        assert.strict.deepEqual(o.failed, [])
        assert.strict.deepEqual(o.success.remove, ['a1'])
        assert.strict.deepEqual(lsTag(fd), ['a1'])
        assert.strict.equal(stateOf(fd, 'a1'), '101')
    })

    it('tag資料夾無法列舉: funRemove不呼叫, 該項失敗(固定訊息加code), 狀態不變; 下輪恢復即成功', async function() {
        let fd = newCase('listFail')
        seed(fd, '111')
        let err = Object.assign(new Error('EIO: mock'), { code: 'EIO' })
        let o = await withFsFail('readdirSync', dirsOf(fd).fdTagRemove, err, () => del(fd))
        assert.strict.deepEqual(o.called, [])
        assert.strict.deepEqual(o.failed, [`remove:k:${msgState}`])
        //補掃亦無法列舉, 另記一則無主鍵者
        assert.strict.deepEqual(o.r.msLog.error, [
            { event: evRemove, id: 'k', code: 'EIO', msg: 'failed to read tag folder' },
            { event: 'proc-coreRetake', code: 'EIO', msg: 'failed to read tag folder' },
        ])
        assert.strict.equal(stateOf(fd), '111')
        let o2 = await del(fd)
        assert.strict.deepEqual(o2.called, ['k'])
        assert.strict.deepEqual(o2.failed, [])
        assert.strict.equal(stateOf(fd), '101')
    })

    //無tag: 該主鍵位置沒有檔案, 仍須先確認資料夾可用
    it('該主鍵尚無tag而tag資料夾無法列舉: funRemove不呼叫, 該項失敗(固定訊息加code), 狀態不變; 恢復後下一輪即成功', async function() {
        let fd = newCase('noTagListFail')
        seed(fd, '011')
        let err = Object.assign(new Error('EACCES: mock'), { code: 'EACCES' })
        let o = await withFsFail('readdirSync', dirsOf(fd).fdTagRemove, err, () => del(fd))
        assert.strict.deepEqual(o.called, [])
        assert.strict.deepEqual(o.failed, [`remove:k:${msgState}`])
        assert.strict.deepEqual(o.success.remove, [])
        assert.strict.deepEqual(o.r.msLog.error, [
            { event: evRemove, id: 'k', code: 'EACCES', msg: 'failed to read tag folder' },
            { event: 'proc-coreRetake', code: 'EACCES', msg: 'failed to read tag folder' },
        ])
        assert.strict.equal(stateOf(fd), '011')
        let o2 = await del(fd)
        assert.strict.deepEqual([o2.called, o2.failed, o2.success.remove, stateOf(fd)], [['k'], [], ['k'], '101'])
    })

    it('該主鍵尚無tag而tag資料夾於建構後消失: funRemove不呼叫, 該項失敗(固定訊息加code), 紀錄不變; 下一輪重建資料夾即成功', async function() {
        let fd = newCase('noTagGone')
        seed(fd, '011')
        let o = await del(fd, 'k', {
            funGetNew: async () => {
                fs.rmdirSync(dirsOf(fd).fdTagRemove)
                return dataOf('del').funGetNew()
            },
        })
        assert.strict.deepEqual(o.called, [])
        assert.strict.deepEqual(o.failed, [`remove:k:${msgState}`])
        assert.strict.deepEqual(o.r.msLog.error, [
            { event: evRemove, id: 'k', code: 'ENOENT', msg: 'failed to read tag folder' },
            { event: 'proc-coreRetake', code: 'ENOENT', msg: 'failed to read tag folder' },
        ])
        assert.strict.equal(fs.existsSync(dirsOf(fd).fdTagRemove), false)
        assert.strict.equal(stateOf(fd), '011')
        let o2 = await del(fd)
        assert.strict.deepEqual([o2.called, o2.failed, o2.success.remove, stateOf(fd)], [['k'], [], ['k'], '101'])
    })

    //P1之1, 列舉次數
    let keysMany = ['k1', 'k2', 'k3']

    //delMany, 三筆皆缺漏之一輪; nFail為連續失敗之列舉次數, 自第nOk+1次起; 回傳funRemove收到之主鍵、列舉tag資料夾之總次數與第1次呼叫funRemove時之次數
    let delMany = async (fd, nFail, nOk = 0) => {
        let ori = fs.readdirSync
        let fdTag = path.resolve(dirsOf(fd).fdTagRemove)
        let num = 0
        let numAtRemove = null
        fs.readdirSync = function(...args) {
            if (path.resolve(String(args[0])) === fdTag) {
                num++
                if (num > nOk && num <= nOk + nFail) {
                    throw Object.assign(new Error('EIO: mock'), { code: 'EIO' })
                }
            }
            return ori.apply(this, args)
        }
        try {
            let o = await del(fd, 'k1', {
                funGetCurrent: async () => ['keep', ...keysMany].map((id) => itemOf(id)),
                funRemove: async () => {
                    numAtRemove = numAtRemove === null ? num : numAtRemove
                },
            })
            return { ...o, num, numAtRemove }
        }
        finally {
            fs.readdirSync = ori
        }
    }

    it('多筆皆尚無tag: 呼叫funRemove之前之列舉每輪只做1次, 不隨筆數增加', async function() {
        let fd = newCase('listOnce')
        for (let id of keysMany) {
            seed(fd, '011', id)
        }
        let o = await delMany(fd, 0)
        assert.strict.deepEqual(o.called, keysMany)
        assert.strict.deepEqual(o.failed, [])
        assert.strict.equal(o.numAtRemove, 1, 'listed once before the first funRemove')
        assert.strict.equal(o.num, 2, 'once for the delete stage and once for the retake')
        assert.strict.deepEqual(keysMany.map((id) => stateOf(fd, id)), ['101', '101', '101'])
    })

    //各主鍵已有tag者之判定須比對實際檔名, 亦共用該次列舉之結果
    for (let [name, label, end] of [['待刪中', '101', '101'], ['前次殘留', '111', '101']]) {
        it(`多筆皆已有tag(${name}): 整輪只列舉2次(刪除階段與補掃各1次), 不隨tag個數增加, 其後之輪亦同`, async function() {
            let fd = newCase(`listOnceTag${label}`)
            for (let id of keysMany) {
                seed(fd, label, id)
            }
            for (let i = 0; i < 2; i++) {
                let o = await delMany(fd, 0)
                assert.strict.deepEqual([o.called, o.failed], [keysMany, []])
                assert.strict.deepEqual([o.numAtRemove, o.num], [1, 2], `round ${i}`)
                assert.strict.deepEqual(keysMany.map((id) => stateOf(fd, id)), [end, end, end])
            }
        })
    }

    it('已有tag之刪除項: 列舉於第1次成功後才失敗者不影響刪除階段, 只由補掃記錄1筆', async function() {
        let fd = newCase('listLater')
        for (let id of keysMany) {
            seed(fd, '101', id)
        }
        let o = await delMany(fd, 99, 1)
        assert.strict.deepEqual([o.called, o.failed, o.success.remove], [keysMany, [], keysMany])
        assert.strict.deepEqual(o.r.msLog.error, [{ event: 'proc-coreRetake', code: 'EIO', msg: 'failed to read tag folder' }])
    })

    it('同輪先後寫入再刪除tag(新建tag後移除完整任務失敗): 還原所用之判定不重新列舉, tag不殘留', async function() {
        let fd = newCase('listRestore')
        for (let id of keysMany) {
            seed(fd, '011', id)
        }
        let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
        let o = null
        try {
            o = await delMany(fd, 0)
        }
        finally {
            restore()
        }
        assert.strict.deepEqual(o.failed, keysMany.map((id) => `remove:${id}:${msgState}`))
        assert.strict.deepEqual([o.numAtRemove, o.num], [1, 2])
        assert.strict.deepEqual(keysMany.map((id) => stateOf(fd, id)), ['011', '011', '011'])
    })

    it('刪除階段之列舉後才由他處放入之到期tag: 補掃重新列舉, 於同一輪釋放', async function() {
        let fd = newCase('sweep-relist')
        seed(fd, '011')
        let r = await round(fd, 'del', {
            funRemove: async () => {
                seed(fd, '001', 'x')
                fs.writeFileSync(fpTagOf(fd, 'x'), tagOld, 'utf8')
            },
        })
        assert.strict.deepEqual([brief(r).failed, brief(r).errors], [[], []])
        assert.strict.deepEqual([stateOf(fd), stateOf(fd, 'x')], ['101', '000'])
    })

    it('多筆而該次列舉失敗: 各筆皆失敗且不呼叫funRemove, 不逐筆重試列舉; 下一輪全部成功', async function() {
        let fd = newCase('listOnceFail')
        for (let id of keysMany) {
            seed(fd, '011', id)
        }
        let o = await delMany(fd, 1)
        assert.strict.deepEqual(o.called, [])
        assert.strict.deepEqual(o.failed, keysMany.map((id) => `remove:${id}:${msgState}`))
        assert.strict.deepEqual(o.r.msLog.error, keysMany.map((id) => ({ event: evRemove, id, code: 'EIO', msg: 'failed to read tag folder' })))
        assert.strict.equal(o.num, 2, 'once for the delete stage and once for the retake')
        assert.strict.deepEqual(keysMany.map((id) => stateOf(fd, id)), ['011', '011', '011'])
        let o2 = await delMany(fd, 0)
        assert.strict.deepEqual([o2.called, o2.failed], [keysMany, []])
        assert.strict.deepEqual(keysMany.map((id) => stateOf(fd, id)), ['101', '101', '101'])
    })

    it('容許時間為最小之1毫秒: 仍於呼叫funRemove之前判定', async function() {
        let fd = newCase('tol1')
        seed(fd, '111')
        let err = Object.assign(new Error('EIO: mock'), { code: 'EIO' })
        let o = await withFsFail('readdirSync', dirsOf(fd).fdTagRemove, err, () => del(fd, 'k', { timeToleranceRemove: 1 }))
        assert.strict.deepEqual(o.called, [])
        assert.strict.deepEqual(o.failed, [`remove:k:${msgState}`])
    })

    //P2
    it('funRemove執行中才出現只差大小寫之他鍵tag: 該項失敗, 不覆寫他鍵tag, 完整任務與觸發任務不變', async function() {
        if (!caseInsensitive) {
            this.skip()
        }
        let fd = newCase('late')
        seed(fd, '011', 'a1')
        let txt = JSON.stringify({ time: w.now2str(), hash: 'other' })
        let o = await del(fd, 'a1', { funRemove: async () => fs.writeFileSync(fpTagOf(fd, 'A1'), txt, 'utf8') })
        assert.strict.deepEqual(o.called, ['a1'])
        assert.strict.deepEqual(o.failed, [`remove:a1:${msgState}`])
        assert.strict.deepEqual(o.errors, [msgConflict])
        assert.strict.deepEqual(lsTag(fd), ['A1'])
        assert.strict.equal(fs.readFileSync(fpTagOf(fd, 'A1'), 'utf8'), txt)
        assert.strict.equal(stateOf(fd, 'a1').slice(1), '11')
    })

    //P3
    it('主鍵值不可作為tag檔名(a/b): funRemove仍呼叫1次, 該項失敗', async function() {
        let fd = newCase('badName')
        w.fsCreateFolder(dirsOf(fd).fdTagRemove)
        let o = await del(fd, 'a/b')
        assert.strict.deepEqual(o.called, ['a/b'])
        assert.strict.deepEqual(o.failed, [`remove:a/b:${msgState}`])
        assert.strict.deepEqual(o.r.msLog.error, [{ event: evRemove, id: 'a/b', msg: 'invalid key value for tag file' }])
        assert.strict.deepEqual(lsTag(fd), [])
        //從未寫入紀錄之主鍵不受tag資料夾能否列舉影響
        let err = Object.assign(new Error('EIO: mock'), { code: 'EIO' })
        let o2 = await withFsFail('readdirSync', dirsOf(fd).fdTagRemove, err, () => del(fd, 'a/b'))
        assert.strict.deepEqual(o2.called, ['a/b'])
        assert.strict.deepEqual(o2.r.msLog.error, [
            { event: evRemove, id: 'a/b', msg: 'invalid key value for tag file' },
            { event: 'proc-coreRetake', code: 'EIO', msg: 'failed to read tag folder' },
        ])
    })

    it('組得之tag路徑不在tag資料夾內(tag資料夾為磁碟機相對路徑): funRemove仍呼叫1次, 該項失敗', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        let drive = path.resolve('.').slice(0, 2)
        //以磁碟根下既有之資料夾名為主鍵, 不建立任何檔
        if (!/^[a-z]:$/i.test(drive) || !fs.existsSync(`${drive}/Windows`)) {
            this.skip()
        }
        let fd = path.resolve(newCase('driveRel'))
        //工作目錄(即tag資料夾)為另一子夾, 與兩個紀錄資料夾互相獨立
        w.fsCreateFolder(`${fd}/tagRemove`)
        let cwdOri = process.cwd()
        process.chdir(`${fd}/tagRemove`)
        try {
            let o = await del(fd, 'Windows', { fdTagRemove: drive })
            assert.strict.deepEqual(o.called, ['Windows'])
            assert.strict.deepEqual(o.failed, [`remove:Windows:${msgState}`])
            assert.strict.equal(o.r.msLog.error.find((v) => v.id === 'Windows').msg, 'invalid key value for tag file')
        }
        finally {
            process.chdir(cwdOri)
        }
    })

    //P4
    it('未啟用刪除防抖: 只差大小寫之他鍵tag或無法列舉皆不影響刪除', async function() {
        let fd = newCase('off')
        seed(fd, '100', 'A1')
        seed(fd, '011', 'a1')
        let o = await withFsFail('readdirSync', dirsOf(fd).fdTagRemove, new Error('mock'), () => del(fd, 'a1', { timeToleranceRemove: 0 }))
        assert.strict.deepEqual(o.called, ['a1'])
        assert.strict.deepEqual(o.failed, [])
        assert.strict.deepEqual(o.errors, [])
        assert.strict.deepEqual(lsTag(fd), ['A1'])
        assert.strict.equal(stateOf(fd, 'a1').slice(1), '00')
    })

    //P5
    it('數字主鍵: 自己之tag不視為他鍵, 再次刪除照常呼叫funRemove並成功, 再現時釋放tag', async function() {
        for (let id of [123, '123']) {
            let fd = newCase(`key-${typeof id}`)
            await round(fd, 'add', {}, id)
            let o1 = await del(fd, id)
            assert.strict.deepEqual([o1.called, o1.failed, lsTag(fd), stateOf(fd, id)], [[id], [], ['123'], '101'])
            //既有數據仍列該筆而tag已在
            let o2 = await del(fd, id)
            assert.strict.deepEqual([o2.called, o2.failed, o2.errors, stateOf(fd, id)], [[id], [], [], '101'])
            assert.strict.deepEqual(o2.success.remove, [id])
            let r3 = await round(fd, 'add', {}, id)
            assert.strict.deepEqual(r3.msLog.info.filter((v) => v.event === 'proc-add-callfun-add').map((v) => v.msg), ['start...', 'release-tag', 'done'])
            assert.strict.deepEqual([lsTag(fd), stateOf(fd, id)], [[], '011'])
        }
    })

    it('數字主鍵: 到期後補掃照常釋放', async function() {
        let fd = newCase('keyNumRelease')
        await round(fd, 'add', {}, 123)
        await del(fd, 123)
        fs.writeFileSync(fpTagOf(fd, 123), JSON.stringify({ time: '2000-01-01T00:00:00Z', hash: '' }), 'utf8')
        let r = await round(fd, 'gone', dataOf('gone'), 123)
        assert.strict.deepEqual(r.msLog.error, [])
        assert.strict.equal(stateOf(fd, 123), '000')
    })

})
