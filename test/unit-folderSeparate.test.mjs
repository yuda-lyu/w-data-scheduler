import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, startRound } from './tools/runScheduler.mjs'
import { dataOf, timeToleranceCell } from './tools/tagCell.mjs'
import { withLinks } from './tools/mockEnv.mjs'


//規格對應(R-08 6, 三個工作資料夾須互相獨立):
//  D1. fdTagRemove、fdTaskCpActualSrc、fdTaskCpSrc任兩個相同或互相包含者, 建構時即拒絕, 固定訊息不帶路徑, 不建立任何資料夾, 不呼叫任何使用端函數
//  D2. 依實際位置判定: 寫法不同(相對、絕對、尾端分隔、'..')、只差大小寫(不分大小寫之檔案系統)、經目錄連結者皆判得, 資料夾尚不存在者亦然
//  D3. 未啟用刪除防抖者不使用fdTagRemove, 不論有無給予皆不納入; 其餘兩個照常檢查
//  D4. 實際位置讀不到而無從判定者拒絕(另一固定訊息), 不當成沒有重疊; 資料夾本身不可用者仍為該資料夾之訊息(R-08 1, R-10 5)
//  D5. 互相獨立者照常使用, 含名稱互為前綴者
describe('folderSeparate', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/folderSeparate'
    let msgOverlap = 'invalid working folders: they must not be the same or contain one another'
    let msgUnknown = 'invalid working folders: they must be paths whose real location can be read'
    let keys = ['fdTagRemove', 'fdTaskCpActualSrc', 'fdTaskCpSrc']

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(fd)
        return fd
    }

    //rejectOf, 建構須拒絕; 訊息與堆疊不含所給路徑之任一資料夾名, 不呼叫使用端函數; 回傳其錯誤
    let rejectOf = async (fd, dirs, opt = {}) => {
        let called = []
        let funs = {}
        for (let k of ['funGetNew', 'funGetCurrent', 'funAdd', 'funModify', 'funRemove', 'funAfterStart', 'funBeforeEnd']) {
            funs[k] = async () => {
                called.push(k)
                return []
            }
        }
        let err = null
        try {
            await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...funs, ...dirs, ...opt })
        }
        catch (e) {
            err = e
        }
        assert.ok(err !== null, 'must reject')
        await w.delay(20)
        assert.deepEqual(called, [])
        assert.equal('code' in err && err.message.startsWith('invalid working folders'), false)
        assert.ok(!String(err.stack).includes('fdx'), 'no path in the error')
        return err
    }

    //useDirs, 照常執行一輪: 新增階段之兩紀錄與刪除階段之tag各寫於所給之資料夾
    let useDirs = async (fd, dirs, opt = {}) => {
        for (let mode of ['add', 'del']) {
            let s = await startRound(fd, { timeToleranceRemove: timeToleranceCell, ...dataOf(mode), ...dirs, ...opt })
            assert.equal(await s.waitEnd(), true)
            assert.deepEqual([s.ends[0].success[mode === 'add' ? 'add' : 'remove'], s.msLog.error], [['k'], []])
        }
    }

    //D1
    for (let [a, b] of [[0, 1], [0, 2], [1, 2]]) {
        for (let [name, subs] of [['相同', ['fdxA', 'fdxA']], ['前者包含後者', ['fdxA', 'fdxA/p/q']], ['後者包含前者', ['fdxA/p', 'fdxA']]]) {
            it(`${keys[a]}與${keys[b]}${name}: 拒絕, 尚不存在者不建立, 已存在者內容不變`, async function() {
                for (let exist of [false, true]) {
                    let fd = newCase('overlap')
                    let dirs = dirsOf(`${fd}/fdxOther`)
                    dirs[keys[a]] = `${fd}/${subs[0]}`
                    dirs[keys[b]] = `${fd}/${subs[1]}`
                    if (exist) {
                        Object.values(dirs).forEach((v) => w.fsCreateFolder(v))
                    }
                    let tree = () => fs.readdirSync(fd, { recursive: true }).sort()
                    let ori = tree()
                    assert.equal((await rejectOf(fd, dirs)).message, msgOverlap)
                    assert.deepEqual(tree(), ori)
                    assert.equal(ori.length > 0, exist)
                }
            })
        }
    }

    //D2
    it('同一資料夾之不同寫法(絕對路徑、尾端分隔、含..): 拒絕', async function() {
        let fd = newCase('spell')
        let { fdTagRemove, fdTaskCpSrc } = dirsOf(fd)
        for (let v of [path.resolve(fdTagRemove), `${fdTagRemove}/`, `${fd}/fdxB/../tagRemove`]) {
            assert.equal((await rejectOf(fd, { fdTaskCpActualSrc: v, fdTaskCpSrc })).message, msgOverlap, v)
        }
    })

    it('只差大小寫: 不分大小寫之檔案系統上拒絕(尚不存在與已存在皆然), 區分大小寫者照常', async function() {
        let fd = newCase('case')
        fs.writeFileSync(`${fd}/probe-x`, '', 'utf8')
        let caseInsensitive = fs.existsSync(`${fd}/PROBE-X`)
        let dirs = { ...dirsOf(fd), fdTaskCpActualSrc: `${fd}/fdxRec`, fdTaskCpSrc: `${fd}/FDXREC` }
        if (!caseInsensitive) {
            await useDirs(fd, dirs)
            return
        }
        assert.equal((await rejectOf(fd, dirs)).message, msgOverlap)
        assert.deepEqual(fs.readdirSync(fd), ['probe-x'])
        fs.mkdirSync(`${fd}/fdxRec`)
        assert.equal((await rejectOf(fd, dirs)).message, msgOverlap)
    })

    it('經目錄連結指向同一處, 或連結之目標包含另一者(含其下尚不存在之子夾): 拒絕, 目標內不建立任何資料夾', async function() {
        let fd = newCase('link')
        await withLinks([[`${fd}/fdxLink`, `${fd}/fdxTarget`]], async () => {
            for (let [a, b] of [
                [`${fd}/fdxLink`, `${fd}/fdxTarget`],
                [`${fd}/fdxLink`, `${fd}/fdxTarget/new`],
                [`${fd}/fdxLink/new`, `${fd}/fdxTarget`],
                [`${fd}/fdxLink/new`, `${fd}/fdxTarget/new/x`],
            ]) {
                for (let [ka, kb] of [['fdTaskCpActualSrc', 'fdTaskCpSrc'], ['fdTagRemove', 'fdTaskCpSrc'], ['fdTaskCpActualSrc', 'fdTagRemove']]) {
                    assert.equal((await rejectOf(fd, { ...dirsOf(`${fd}/fdxOther`), [ka]: a, [kb]: b })).message, msgOverlap, `${ka} ${kb} ${a} ${b}`)
                }
            }
            assert.deepEqual([fs.readdirSync(`${fd}/fdxTarget`), fs.existsSync(`${fd}/fdxOther`)], [['sub'], false])

            //同一連結之下而互相獨立者照常使用
            await useDirs(fd, { ...dirsOf(`${fd}/fdxLink/ok`), fdTaskCpSrc: `${fd}/fdxTarget/ok/trigger` })
        })
    })

    it('建立資料夾之後才成為同一處者(如不分大小寫而路徑比對區分大小寫之檔案系統): 拒絕', async function() {
        let fd = newCase('late')
        let dirs = { ...dirsOf(fd), fdTaskCpActualSrc: `${fd}/fdxA`, fdTaskCpSrc: `${fd}/fdxB` }
        let fpB = path.resolve(dirs.fdTaskCpSrc)
        let ori = fs.mkdirSync

        //建立第2個紀錄資料夾時改為指向第1個之連結, 模擬兩個寫法於建立後解析至同一資料夾
        let made = false
        fs.mkdirSync = function(...args) {
            if (path.resolve(String(args[0])) === fpB) {
                made = true
                fs.symlinkSync(path.resolve(dirs.fdTaskCpActualSrc), fpB, 'junction')
                return undefined
            }
            return ori.apply(this, args)
        }
        try {
            assert.equal((await rejectOf(fd, dirs)).message, msgOverlap)
            assert.equal(made, true)
        }
        finally {
            fs.mkdirSync = ori
            if (made) {
                process.platform === 'win32' ? fs.rmdirSync(fpB) : fs.unlinkSync(fpB)
            }
        }
        assert.equal(fs.existsSync(dirs.fdTaskCpActualSrc), true)
    })

    //D3
    it('未啟用刪除防抖: fdTagRemove與紀錄資料夾相同或互相包含者照常執行; 兩個紀錄資料夾重疊者仍拒絕', async function() {
        let fd = newCase('off')
        let { fdTaskCpActualSrc, fdTaskCpSrc } = dirsOf(fd)
        for (let fdTagRemove of [fdTaskCpActualSrc, `${fdTaskCpSrc}/x`, fd]) {
            await useDirs(fd, { fdTagRemove, fdTaskCpActualSrc, fdTaskCpSrc }, { timeToleranceRemove: 0 })
        }
        assert.equal((await rejectOf(fd, { fdTaskCpActualSrc: `${fd}/fdxA`, fdTaskCpSrc: `${fd}/fdxA` }, { timeToleranceRemove: 0 })).message, msgOverlap)
        assert.equal((await rejectOf(fd, { fdTaskCpActualSrc: `${fd}/fdxA`, fdTaskCpSrc: `${fd}/fdxA/b` }, { timeToleranceRemove: 0 })).message, msgOverlap)
    })

    //D4
    it('任一資料夾之實際位置讀不到: 拒絕(另一固定訊息)', async function() {
        for (let k of keys) {
            for (let name of ['statSync', 'realpathSync']) {
                let fd = newCase('unknown')
                let dirs = dirsOf(`${fd}/fdxU`)
                Object.values(dirs).forEach((v) => w.fsCreateFolder(v))
                let err = Object.assign(new Error('mock fdxU'), { code: 'EIO' })
                let ori = fs.realpathSync
                let r = null
                if (name === 'statSync') {
                    //建立資料夾時亦以statSync確認者, 只令檢查重疊時(要求bigint)之讀取失敗
                    let oriStat = fs.statSync
                    fs.statSync = function(p, o) {
                        if (o && o.bigint && path.resolve(String(p)) === path.resolve(dirs[k])) {
                            throw err
                        }
                        return oriStat.call(this, p, o)
                    }
                    try {
                        r = await rejectOf(fd, dirs)
                    }
                    finally {
                        fs.statSync = oriStat
                    }
                }
                else {
                    let wrap = (fun) => (...args) => {
                        if (path.resolve(String(args[0])) === path.resolve(dirs[k])) {
                            throw err
                        }
                        return fun.apply(fs, args)
                    }
                    fs.realpathSync = Object.assign(wrap(ori), { native: wrap(ori.native) })
                    try {
                        r = await rejectOf(fd, dirs)
                    }
                    finally {
                        fs.realpathSync = ori
                    }
                }
                assert.equal(r.message, msgUnknown, `${k} ${name}`)
            }
        }
    })

    it('選項無效、紀錄資料夾之位置為懸空之連結: 仍為各自之訊息', async function() {
        let fd = newCase('order')
        let same = { fdTaskCpActualSrc: `${fd}/fdxA`, fdTaskCpSrc: `${fd}/fdxA` }
        assert.match((await rejectOf(fd, same, { funAdd: 1 })).message, /invalid opt\.funAdd/)
        await withLinks([[`${fd}/fdxLink`, `${fd}/fdxTarget`, `${fd}/fdxMoved`]], async () => {
            fs.renameSync(`${fd}/fdxTarget`, `${fd}/fdxMoved`)
            assert.equal((await rejectOf(fd, { fdTaskCpSrc: `${fd}/fdxLink` })).message, 'invalid fdTaskCpSrc: can not be created or used as a folder')
        })
    })

    //D5
    it('名稱互為前綴、位於同一上層、上層尚不存在: 照常使用', async function() {
        let fd = newCase('ok')
        await useDirs(fd, { fdTagRemove: `${fd}/a`, fdTaskCpActualSrc: `${fd}/ab`, fdTaskCpSrc: `${fd}/abc` })
        await useDirs(fd, { fdTagRemove: `${fd}/n1/n2/t`, fdTaskCpActualSrc: `${fd}/n1/n3/t`, fdTaskCpSrc: `${fd}/n4/t` })
        assert.deepEqual([fs.readdirSync(`${fd}/a`), fs.readdirSync(`${fd}/n1/n2/t`)], [['k'], ['k']])
    })

})
