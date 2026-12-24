import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import WDataScheduler from '../src/WDataScheduler.mjs'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'


//規格對應(R-08, 任務狀態紀錄之失敗回報):
//  T1. 紀錄資料夾無法建立或使用(位置為檔案、其fpHash.json非檔案、路徑含NUL)時, WDataScheduler回傳之Promise即reject, 訊息固定'invalid <opt>: can not be created or used as a folder'(不帶路徑), 系統錯誤碼設於code; 不進行偵測
//  T2. 其他建構錯誤之先後不變(必須之funGetNew、funGetCurrent無效時以V19格式'invalid opt.<名>: must be a function'先於紀錄資料夾回報)
//  T3. 補掃之紀錄讀取失敗: error事件(proc-coreRetake), 該tag與觸發任務保留, 無release-tag與done; 恢復後下一輪釋放
//  T4. 補掃移除觸發任務之寫入失敗: 同T3
//  T5. 補掃刪除tag失敗: 觸發任務還原, tag保留, error事件msg固定'failed to delete tag file'; 恢復後下一輪釋放
//  T6. 還原觸發任務亦失敗: error事件記還原之錯誤, tag保留
//逐項處理(funRemove、funAdd、funModify階段)之紀錄讀寫失敗見unit-itemFail
describe('taskRecord', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/taskRecord'

    let tolerance = 60 * 1000
    let evRetake = 'proc-coreRetake'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //newCase
    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsCleanFolder(fd)
        return fd
    }

    //optOf, 建構用設定; calls記錄使用端函數之呼叫
    let optOf = (fd, o = {}) => {
        let calls = []
        let rec = (name) => async() => {
            calls.push(name)
            return []
        }
        let opt = {
            ...dirsOf(fd),
            useShowLog: false,
            funGetNew: rec('getNew'),
            funGetCurrent: rec('getCurrent'),
            funAfterStart: rec('afterStart'),
            funBeforeEnd: rec('beforeEnd'),
            ...o,
        }
        return { opt, calls }
    }

    //reject, 建構須reject, 回傳其錯誤
    let reject = async(opt) => {
        let err = null
        try {
            await WDataScheduler(opt)
        }
        catch (e) {
            err = e
        }
        assert.ok(err !== null, 'WDataScheduler must reject')
        return err
    }

    let msgOf = (name) => `invalid ${name}: can not be created or used as a folder`

    for (let name of ['fdTaskCpActualSrc', 'fdTaskCpSrc']) {

        it(`${name}之位置已是檔案: 建構即reject固定訊息, 不帶路徑, 不進行偵測`, async function() {
            let fd = newCase(`file-${name}`)
            fs.writeFileSync(`${fd}/secretPath`, 'x', 'utf8')
            for (let timeToleranceRemove of [0, tolerance]) {
                let s = optOf(fd, { [name]: `${fd}/secretPath`, timeToleranceRemove })
                let err = await reject(s.opt)
                assert.strict.equal(err.message, msgOf(name))
                assert.ok(!String(err.stack).includes('secretPath'), 'no path in the error')
                assert.strict.deepEqual(s.calls, [])
            }
            assert.strict.equal(fs.readFileSync(`${fd}/secretPath`, 'utf8'), 'x')
        })

        it(`${name}之fpHash.json為資料夾: 建構即reject固定訊息`, async function() {
            let fd = newCase(`record-${name}`)
            let target = `${fd}/records`
            fs.mkdirSync(`${target}/fpHash.json`, { recursive: true })
            let s = optOf(fd, { [name]: target })
            let err = await reject(s.opt)
            assert.strict.equal(err.message, msgOf(name))
            assert.strict.deepEqual(s.calls, [])
        })

        it(`${name}之上層是檔案: 建構即reject, 系統錯誤碼設於code`, async function() {
            let fd = newCase(`parent-${name}`)
            fs.writeFileSync(`${fd}/busy`, 'x', 'utf8')
            let s = optOf(fd, { [name]: `${fd}/busy/sub` })
            let err = await reject(s.opt)
            assert.strict.equal(err.message, msgOf(name))
            assert.ok(/^E[A-Z]+$/.test(err.code), 'system error code')
            assert.strict.deepEqual(s.calls, [])
        })

        it(`${name}含NUL字元: 選項檢測即reject(V19格式, 不帶路徑)`, async function() {
            let fd = newCase(`nul-${name}`)
            let s = optOf(fd, { [name]: `${fd}/a\u0000b` })
            let err = await reject(s.opt)
            assert.strict.equal(err.message, `invalid opt.${name}: must not contain a NUL character`)
            assert.strict.deepEqual(s.calls, [])
        })

    }

    it('funGetNew、funGetCurrent無效時仍先回報該錯誤(先於紀錄資料夾)', async function() {
        let fd = newCase('order')
        fs.writeFileSync(`${fd}/busy`, 'x', 'utf8')
        let bad = { fdTaskCpActualSrc: `${fd}/busy`, fdTaskCpSrc: `${fd}/busy` }
        let e1 = await reject(optOf(fd, { ...bad, funGetNew: null }).opt)
        assert.strict.equal(e1.message, 'invalid opt.funGetNew: must be a function')
        let e2 = await reject(optOf(fd, { ...bad, funGetCurrent: null }).opt)
        assert.strict.equal(e2.message, 'invalid opt.funGetCurrent: must be a function')
    })

    let item = (id) => ({ id, hash: `h-${id}` })

    //prepareDue, 建立1筆已到期可釋放之tag'k'(完整任務已移除、觸發任務仍在)
    let prepareDue = async(tag) => {
        let fd = newCase(tag)
        let base = { timeToleranceRemove: tolerance }
        await runRound(fd, { ...base, funGetNew: async() => [item('keep'), item('k')], funGetCurrent: async() => [] })
        await runRound(fd, { ...base, funGetNew: async() => [item('keep')], funGetCurrent: async() => [item('keep'), item('k')] })
        let { fdTagRemove, fdTaskCpActualSrc, fdTaskCpSrc } = dirsOf(fd)
        let fpTag = path.resolve(`${fdTagRemove}/k`)
        fs.writeFileSync(fpTag, JSON.stringify({ time: '2000-01-01T00:00:00+08:00', hash: '' }), 'utf8')
        let fpActual = path.resolve(`${fdTaskCpActualSrc}/fpHash.json`)
        let fpSrc = path.resolve(`${fdTaskCpSrc}/fpHash.json`)
        let trigger = () => recordsOf(fd).trigger.get('k')
        let quiet = () => runRound(fd, { ...base, funGetNew: async() => [item('keep')], funGetCurrent: async() => [item('keep')] })
        assert.ok(trigger() !== '', 'setup: trigger of k exists')
        return { fd, fpTag, fpActual, fpSrc, trigger, quiet }
    }

    //patch, 暫換fs之函數, pred回傳true者拋錯
    let patch = async(name, pred, code, fun) => {
        let ori = fs[name]
        fs[name] = function(...args) {
            if (pred(args)) {
                throw Object.assign(new Error(`mock ${name}`), { code })
            }
            return ori.apply(this, args)
        }
        try {
            return await fun()
        }
        finally {
            fs[name] = ori
        }
    }

    let errorsOf = (r) => r.msChange.filter((v) => v.type === 'error')
    let retakeMsgs = (r) => r.msChange.filter((v) => v.event === 'proc-retake-remove').map((v) => v.msg)
    let expectError = (msg, code) => [{ type: 'error', event: evRetake, id: 'k', from: 'debounce', code, msg }]

    //assertReleased, 恢復後下一輪釋放
    let assertReleased = async(s) => {
        let r = await s.quiet()
        assert.strict.deepEqual(errorsOf(r), [])
        assert.strict.deepEqual(retakeMsgs(r), ['release-tag', 'done'])
        assert.ok(!fs.existsSync(s.fpTag), 'tag released')
        assert.strict.equal(s.trigger(), '')
    }

    for (let which of ['fpActual', 'fpSrc']) {
        it(`補掃讀取紀錄(${which})失敗: error事件, tag與觸發任務保留, 恢復後下一輪釋放`, async function() {
            let s = await prepareDue(`read-${which}`)
            let before = s.trigger()
            let r = await patch('readFileSync', (a) => path.resolve(String(a[0])) === s[which], 'EPERM', s.quiet)
            assert.strict.deepEqual(errorsOf(r), expectError('failed to read task record', 'EPERM'))
            assert.strict.deepEqual(retakeMsgs(r), [])
            assert.ok(fs.existsSync(s.fpTag))
            assert.strict.equal(s.trigger(), before)
            await assertReleased(s)
        })
    }

    it('補掃移除觸發任務之寫入失敗: error事件, tag與觸發任務保留, 恢復後下一輪釋放', async function() {
        let s = await prepareDue('writeFail')
        let before = s.trigger()
        let r = await patch('renameSync', (a) => path.resolve(String(a[1])) === s.fpSrc, 'ENOSPC', s.quiet)
        assert.strict.deepEqual(errorsOf(r), expectError('failed to write task record', 'ENOSPC'))
        assert.strict.deepEqual(retakeMsgs(r), [])
        assert.ok(fs.existsSync(s.fpTag))
        assert.strict.equal(s.trigger(), before)
        await assertReleased(s)
    })

    it('補掃刪除tag失敗: 觸發任務還原, tag保留, error事件固定訊息, 恢復後下一輪釋放', async function() {
        let s = await prepareDue('unlinkFail')
        let before = s.trigger()
        let r = await patch('unlinkSync', (a) => path.resolve(String(a[0])) === s.fpTag, 'EPERM', s.quiet)
        assert.strict.deepEqual(errorsOf(r), expectError('failed to delete tag file', 'EPERM'))
        assert.strict.deepEqual(retakeMsgs(r), [])
        assert.ok(fs.existsSync(s.fpTag))
        assert.strict.equal(s.trigger(), before)
        await assertReleased(s)
    })

    it('補掃刪除tag失敗且還原觸發任務亦失敗: error事件記還原之錯誤, tag保留', async function() {
        let s = await prepareDue('restoreFail')
        let numRename = 0
        let r = await patch('unlinkSync', (a) => path.resolve(String(a[0])) === s.fpTag, 'EPERM', () => {
            return patch('renameSync', (a) => {
                if (path.resolve(String(a[1])) !== s.fpSrc) {
                    return false
                }
                numRename++
                return numRename === 2
            }, 'ENOSPC', s.quiet)
        })
        assert.strict.equal(numRename, 2)
        assert.strict.deepEqual(errorsOf(r), expectError('failed to write task record', 'ENOSPC'))
        assert.strict.deepEqual(retakeMsgs(r), [])
        assert.ok(fs.existsSync(s.fpTag))
    })

})
