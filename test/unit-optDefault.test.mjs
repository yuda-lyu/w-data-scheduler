import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import WDataScheduler from '../src/WDataScheduler.mjs'
import { runRound } from './tools/runScheduler.mjs'


//規格對應(R-10 未給之選項取預設, 未給時之行為不變; R-08 紀錄與tag資料夾建立失敗之固定訊息與code):
//  D1. 三個資料夾未給時取預設位置(相對於cwd): 完整任務紀錄'./_taskCpActualSrc'、觸發任務紀錄'./_taskCpSrc', 未啟用刪除防抖時不建立'./_tagRemove'
//  D2. 啟用刪除防抖(timeToleranceRemove>0)而fdTagRemove未給時取預設'./_tagRemove', 刪除階段之tag寫於其內
//  D3. 啟用刪除防抖時tag資料夾之建立遇系統錯誤(不帶路徑): mkdirSync失敗者reject固定訊息, 該系統錯誤碼設於code; 既有之資料夾而系統讀不到其狀態(lstatSync失敗)者reject同一固定訊息, 該系統錯誤碼設於code; lstatSync成功而其後之statSync失敗者(不論資料夾既有或本次新建), 三個資料夾是否互相獨立無從判定(R-08), reject該項檢查之固定訊息, 無code
//  D1、D2 於專用資料夾內以cwd執行(測完還原cwd), 不在專案根目錄留下預設資料夾
describe('optDefault', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾(絕對路徑, 因案內會變更cwd), 各案使用獨立子夾, 測完刪除
    let fdBase = path.resolve('./test/_tmp/optDefault')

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

    //inCwd, 以fd為cwd執行fun(測完還原cwd)
    let inCwd = async (fd, fun) => {
        let cwdOri = process.cwd()
        process.chdir(fd)
        try {
            return await fun()
        }
        finally {
            process.chdir(cwdOri)
        }
    }

    let item = (id, ver = 'v1') => {
        return { id, hash: `h-${id}-${ver}` }
    }

    //未給之三個資料夾(覆蓋runRound預設帶入之案例專用資料夾)
    let noDirs = { fdTagRemove: undefined, fdTaskCpActualSrc: undefined, fdTaskCpSrc: undefined }

    let isDir = (fp) => {
        return fs.existsSync(fp) && fs.statSync(fp).isDirectory()
    }

    it('三個資料夾未給且未啟用刪除防抖: 完整任務與觸發任務紀錄寫於cwd下預設資料夾, 不建立預設tag資料夾', async function() {
        let fd = newCase('dirs')
        await inCwd(fd, async () => {
            let r = await runRound(`${fd}/run`, { ...noDirs, funGetNew: async () => [item('a')], funGetCurrent: async () => [] })
            assert.strict.deepEqual(r.endArg.success.add, ['a'])
            assert.strict.deepEqual(r.endArg.failed, [])
            assert.strict.equal(isDir('./_taskCpActualSrc'), true)
            assert.strict.equal(isDir('./_taskCpSrc'), true)
            assert.strict.equal(fs.existsSync('./_tagRemove'), false)
            let names = fs.readdirSync('.').sort()
            assert.strict.deepEqual(names, ['_taskCpActualSrc', '_taskCpSrc', 'run'])
            //兩個紀錄資料夾各有該項之紀錄
            assert.ok(fs.readdirSync('./_taskCpActualSrc').length > 0)
            assert.ok(fs.readdirSync('./_taskCpSrc').length > 0)
        })
    })

    it('啟用刪除防抖而fdTagRemove未給: tag資料夾為cwd下預設資料夾, 刪除階段之tag寫於其內', async function() {
        let fd = newCase('tag')
        await inCwd(fd, async () => {
            let base = { ...noDirs, timeToleranceRemove: 600000 }
            let r1 = await runRound(`${fd}/run`, { ...base, funGetNew: async () => [item('keep'), item('k')], funGetCurrent: async () => [] })
            assert.strict.deepEqual(r1.endArg.success.add, ['keep', 'k'])
            assert.strict.equal(isDir('./_tagRemove'), true)
            let r2 = await runRound(`${fd}/run`, { ...base, funGetNew: async () => [item('keep')], funGetCurrent: async () => [item('keep'), item('k')] })
            assert.strict.deepEqual(r2.endArg.success.remove, ['k'])
            assert.strict.deepEqual(r2.endArg.failed, [])
            //tag寫於預設資料夾內, 檔名為主鍵
            assert.strict.deepEqual(fs.readdirSync('./_tagRemove'), ['k'])
            let o = JSON.parse(fs.readFileSync('./_tagRemove/k', 'utf8'))
            assert.strict.deepEqual(Object.keys(o), ['time', 'hash', 'idSrc'])
            assert.strict.equal(o.hash, '')
        })
    })

    //tag資料夾建立或判定遇系統錯誤: 固定訊息, 系統錯誤碼設於code, 不帶路徑(暫換fs方法注入, 測完還原)
    describe('啟用刪除防抖: tag資料夾遇系統錯誤', function() {

        //buildWith, 以暫換之fs方法建構, 回傳事件物件或其錯誤
        let buildWith = async (fd, name, fun) => {
            let ori = fs[name]
            fs[name] = fun(ori)
            let ev = null
            let err = null
            try {
                ev = await WDataScheduler({
                    fdTagRemove: `${fd}/tagRemove`,
                    fdTaskCpActualSrc: `${fd}/taskCpActualSrc`,
                    fdTaskCpSrc: `${fd}/taskCpSrc`,
                    timeToleranceRemove: 60000,
                    useShowLog: false,
                    funGetNew: async () => [item('a')],
                    funGetCurrent: async () => [],
                })
            }
            catch (e) {
                err = e
            }
            finally {
                fs[name] = ori
            }
            return { ev, err }
        }

        //rejectWith, 以暫換之fs方法建構, 須reject, 回傳其錯誤
        let rejectWith = async (fd, name, fun) => {
            let { err } = await buildWith(fd, name, fun)
            assert.ok(err !== null, 'WDataScheduler must reject')
            return err
        }

        //isTarget, 是否為該案之tag資料夾路徑
        let isTarget = (p) => {
            return String(p).replace(/\\/g, '/').endsWith('/tagRemove')
        }

        let sysErr = (code, p) => {
            let e = new Error(`${code}: injected, '${p}'`)
            e.code = code
            return e
        }

        it('建立資料夾(mkdirSync)遇EACCES: reject固定訊息, code為EACCES(非其後判定之錯誤碼), 不帶路徑', async function() {
            let fd = newCase('mkdirFail')
            let err = await rejectWith(fd, 'mkdirSync', (ori) => (p, ...args) => {
                if (isTarget(p)) {
                    throw sysErr('EACCES', p)
                }
                return ori.call(fs, p, ...args)
            })
            assert.strict.equal(err.message, 'invalid fdTagRemove: can not be created or used as a folder')
            assert.strict.equal(err.code, 'EACCES')
            assert.ok(!String(err.stack).includes('tagRemove'), 'no path in the error')
            assert.strict.equal(fs.existsSync(`${fd}/tagRemove`), false)
        })

        //statFail, statSync對tag資料夾拋EIO
        let statFail = (ori) => (p, ...args) => {
            if (isTarget(p)) {
                throw sysErr('EIO', p)
            }
            return ori.call(fs, p, ...args)
        }

        it('資料夾既有而statSync遇EIO: 資料夾是否互相獨立無從判定, reject固定訊息, 無code, 不帶路徑', async function() {
            let fd = newCase('statFailExist')
            fs.mkdirSync(`${fd}/tagRemove`)
            let err = await rejectWith(fd, 'statSync', statFail)
            assert.strict.equal(err.message, 'invalid working folders: they must be paths whose real location can be read')
            assert.strict.equal('code' in err, false)
            assert.ok(!String(err.stack).includes('tagRemove'), 'no path in the error')
        })

        for (let code of ['EIO', 'EACCES']) {
            it(`資料夾既有而系統讀不到其狀態(lstatSync遇${code}): reject固定訊息, 系統錯誤碼設於code, 不帶路徑`, async function() {
                let fd = newCase(`lstatFail${code}`)
                fs.mkdirSync(`${fd}/tagRemove`)
                let err = await rejectWith(fd, 'lstatSync', (ori) => (p, ...args) => {
                    if (isTarget(p)) {
                        throw sysErr(code, p)
                    }
                    return ori.call(fs, p, ...args)
                })
                assert.strict.equal(err.message, 'invalid fdTagRemove: can not be created or used as a folder')
                assert.strict.equal(err.code, code)
                assert.ok(!String(err.stack).includes('tagRemove'), 'no path in the error')
                assert.strict.deepEqual(fs.readdirSync(fd), ['tagRemove'], 'no other folder is created')
            })
        }

        it('資料夾由本次新建而statSync遇EIO: 資料夾是否互相獨立無從判定, reject固定訊息, 不帶路徑', async function() {
            let fd = newCase('statFailNew')
            let err = await rejectWith(fd, 'statSync', statFail)
            assert.strict.equal(err.message, 'invalid working folders: they must be paths whose real location can be read')
            assert.strict.equal('code' in err, false)
            assert.ok(!String(err.stack).includes('tagRemove'), 'no path in the error')
        })

    })

})
