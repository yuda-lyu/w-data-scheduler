import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import { startRound } from './tools/runScheduler.mjs'
import { dataOf, timeToleranceCell } from './tools/tagCell.mjs'
import { withLinks } from './tools/mockEnv.mjs'


//規格對應(R-10 5, 啟用刪除防抖時tag資料夾之建立):
//  F1. 不存在(含巢狀)者建立, 既有資料夾與連到資料夾之連結直接使用, 刪除階段之tag寫於其內
//  F2. 不可建立或不可作為資料夾使用者, 建構時即拒絕, 固定訊息'invalid fdTagRemove: can not be created or used as a folder', 不帶路徑, 有系統錯誤碼者設於code(名稱含Windows不允許之字元者未經系統即拒收, 沒有code), 不呼叫任何使用端函數
//  F3. 未啟用刪除防抖時不建立亦不檢查tag資料夾
//  建立時之系統錯誤(mkdirSync、statSync)由unit-optDefault之D3覆蓋
describe('tagFolder', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/tagFolder'
    let msgInvalid = 'invalid fdTagRemove: can not be created or used as a folder'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(fd)
        return fd
    }

    //useTag, 以刪除階段寫一個tag, 確認寫於該資料夾內
    let useTag = async (fd, fdTagRemove, opt = {}) => {
        let s = await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...dataOf('del'), fdTagRemove, ...opt })
        assert.strict.equal(await s.waitEnd(), true)
        assert.strict.deepEqual(s.ends[0].success.remove, ['k'])
        assert.strict.deepEqual(s.msLog.error, [])
    }

    //F1
    it('不存在、巢狀不存在、既有之資料夾: 照常使用', async function() {
        let fd = newCase('usable')
        fs.mkdirSync(`${fd}/exist`)
        for (let name of ['new', 'n1/n2/n3', 'exist']) {
            await useTag(fd, `${fd}/${name}`)
            assert.strict.deepEqual(fs.readdirSync(`${fd}/${name}`), ['k'], name)
        }
    })

    it('連到資料夾之連結: 照常使用', async function() {
        let fd = newCase('link')
        await withLinks([[`${fd}/link`, `${fd}/target`]], async () => {
            await useTag(fd, `${fd}/link`)
            assert.strict.deepEqual(fs.readdirSync(`${fd}/target`).sort(), ['k', 'sub'])
        })
    })

    //F2
    let rejectOf = async (fd, fdTagRemove) => {
        let called = []
        let opt = {}
        for (let k of ['funGetNew', 'funGetCurrent', 'funAdd', 'funModify', 'funRemove', 'funAfterStart', 'funBeforeEnd']) {
            opt[k] = async () => {
                called.push(k)
                return []
            }
        }
        let err = null
        try {
            await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...opt, fdTagRemove })
        }
        catch (e) {
            err = e
        }
        assert.ok(err !== null, 'must reject')
        await w.delay(20)
        assert.strict.deepEqual(called, [])
        assert.strict.equal(err.message, msgInvalid)
        assert.ok(!String(err.stack).includes(path.basename(fdTagRemove)), 'no path in the error')
        return err
    }

    it('位置為檔案: 拒絕, code為ENOTDIR, 該檔不變', async function() {
        let fd = newCase('file')
        fs.writeFileSync(`${fd}/isFileX`, 'data', 'utf8')
        let err = await rejectOf(fd, `${fd}/isFileX`)
        assert.strict.equal(err.code, 'ENOTDIR')
        assert.strict.equal(fs.readFileSync(`${fd}/isFileX`, 'utf8'), 'data')
    })

    it('懸空之連結: 拒絕, code為ENOTDIR, 不建立其目標', async function() {
        let fd = newCase('dangling')
        await withLinks([[`${fd}/linkX`, `${fd}/target`, `${fd}/moved`]], async () => {
            fs.renameSync(`${fd}/target`, `${fd}/moved`)
            let err = await rejectOf(fd, `${fd}/linkX`)
            assert.strict.equal(err.code, 'ENOTDIR')
            assert.strict.equal(fs.existsSync(`${fd}/target`), false)
        })
    })

    it('上層為檔案: 拒絕, code為ENOTDIR', async function() {
        let fd = newCase('parentFile')
        fs.writeFileSync(`${fd}/f`, 'data', 'utf8')
        let err = await rejectOf(fd, `${fd}/f/tagX`)
        assert.strict.equal(err.code, 'ENOTDIR')
    })

    it('名稱含不合法字元(Windows): 拒絕, 錯誤沒有code, 不建立任何資料夾', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        let fd = newCase('badChar')
        let err = await rejectOf(fd, `${fd}/sub/tag<X`)
        assert.strict.equal('code' in err, false)
        assert.strict.deepEqual(fs.readdirSync(fd), [])
    })

    //F3
    it('未啟用刪除防抖: 不檢查亦不建立tag資料夾', async function() {
        let fd = newCase('off')
        fs.writeFileSync(`${fd}/isFileX`, 'data', 'utf8')
        await useTag(fd, `${fd}/isFileX`, { timeToleranceRemove: 0 })
        await useTag(fd, `${fd}/notCreated`, { timeToleranceRemove: 0 })
        assert.strict.equal(fs.existsSync(`${fd}/notCreated`), false)
    })

})
