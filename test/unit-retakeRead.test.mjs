import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf } from './tools/runScheduler.mjs'
import { fpTagOf, stateOf } from './tools/tagCell.mjs'
import { mkWorld, roundAt, seedAt, tBase, tol } from './tools/world.mjs'


//規格對應(R-08, 補掃讀寫兩紀錄之次數與次序):
//  T1. 補掃判定各tag時兩紀錄合計只讀2次(各1次), 不隨tag個數增加; 沒有須判定之tag者不讀
//  T2. 移除觸發任務仍逐項寫入(每項1次), 不於最後一次寫入: 中途失敗或結束時已完成者不重做
//  T3. 紀錄讀不到者每個tag各記1則error事件, 不重試讀取
describe('retakeRead', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/retakeRead'
    let num = 0

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = () => {
        num++
        let fd = `${fdBase}/${num}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(dirsOf(fd).fdTagRemove)
        return fd
    }

    let t0 = tBase
    let ids = (n) => Array.from({ length: n }, (v, i) => `k${i}`)

    //seedMany, n個待刪中之主鍵(tag與觸發任務在, 完整任務不在), tag之時間為t
    let seedMany = (fd, n, t) => {
        for (let id of ids(n)) {
            seedAt(fd, '101', t, id)
        }
    }

    //countRecords, 執行fun期間兩紀錄檔之讀取次數與寫入次數(寫入以改名至該檔計); onWrite於每次寫入前呼叫, 引數為第幾次
    let countRecords = async (fd, fun, onWrite = () => {}) => {
        let fps = ['fdTaskCpActualSrc', 'fdTaskCpSrc'].map((k) => path.resolve(`${dirsOf(fd)[k]}/fpHash.json`))
        let oriRead = fs.readFileSync
        let oriRename = fs.renameSync
        let numRead = 0
        let numWrite = 0
        fs.readFileSync = function(...args) {
            if (fps.includes(path.resolve(String(args[0])))) {
                numRead++
            }
            return oriRead.apply(this, args)
        }
        fs.renameSync = function(...args) {
            if (fps.includes(path.resolve(String(args[1])))) {
                numWrite++
                onWrite(numWrite)
            }
            return oriRename.apply(this, args)
        }
        try {
            let r = await fun()
            return { r, numRead, numWrite }
        }
        finally {
            fs.readFileSync = oriRead
            fs.renameSync = oriRename
        }
    }

    //onlyRetake, 主階段取最新數據失敗而未讀取紀錄之輪, 只有補掃讀取之
    let onlyRetake = {
        funGetNew: async () => {
            throw new Error('boom')
        },
    }

    //T1
    it('只有補掃讀取紀錄之輪: 未到期之tag不論1個或20個, 兩紀錄合計皆只讀2次而不寫入; 沒有tag者不讀', async function() {
        for (let [n, expected] of [[0, 0], [1, 2], [20, 2]]) {
            let fd = newCase()
            seedMany(fd, n, t0)
            let o = await countRecords(fd, () => roundAt(t0 + 1000, fd, mkWorld(false, false), onlyRetake))
            assert.deepEqual([o.numRead, o.numWrite, o.r.msLog.error.map((v) => v.event)], [expected, 0, ['proc-callfun-getNew']], `n=${n}`)
        }
    })

    it('主階段照常之輪: 紀錄之讀取次數不隨未到期之tag個數增加', async function() {
        let nums = []
        for (let n of [1, 20]) {
            let fd = newCase()
            seedMany(fd, n, t0)
            let o = await countRecords(fd, () => roundAt(t0 + 1000, fd, mkWorld(false, false)))
            assert.deepEqual([o.numWrite, o.r.msLog.error], [0, []])
            nums.push(o.numRead)
        }
        assert.equal(nums[0], nums[1])
    })

    //T2
    it('到期之tag逐項移除觸發任務: 每項寫入1次, 未到期者不變', async function() {
        let fd = newCase()
        seedMany(fd, 5, t0 - tol)
        seedAt(fd, '101', t0, 'late')
        let o = await countRecords(fd, () => roundAt(t0, fd, mkWorld(false, false)))
        assert.equal(o.numWrite, 5)
        assert.deepEqual([...ids(5), 'late'].map((id) => stateOf(fd, id)), ['000', '000', '000', '000', '000', '101'])
        assert.deepEqual(o.r.msChange.filter((v) => v.msg === 'done' && v.event === 'proc-retake-remove').map((v) => v.id), ids(5))
    })

    it('第3項之寫入失敗: 其前已完成者不受影響, 其後照常處理, 該項下輪再試', async function() {
        let fd = newCase()
        seedMany(fd, 5, t0 - tol)
        let world = mkWorld(false, false)
        let states = []
        let o = await countRecords(fd, () => roundAt(t0, fd, world), (n) => {
            if (n === 3) {
                states = ids(5).map((id) => stateOf(fd, id))
                throw Object.assign(new Error('mock'), { code: 'ENOSPC' })
            }
        })
        assert.deepEqual(states, ['000', '000', '101', '101', '101'])
        assert.deepEqual(ids(5).map((id) => stateOf(fd, id)), ['000', '000', '101', '000', '000'])
        assert.deepEqual(o.r.msLog.error, [{ event: 'proc-coreRetake', id: 'k2', from: 'debounce', code: 'ENOSPC', msg: 'failed to write task record' }])
        await roundAt(t0 + 1000, fd, world)
        assert.equal(stateOf(fd, 'k2'), '000')
    })

    //T3
    it('紀錄內容無效: 未到期與到期之tag各記1則error事件, tag與紀錄皆不變, 紀錄只讀1次', async function() {
        for (let which of ['fdTaskCpActualSrc', 'fdTaskCpSrc']) {
            let fd = newCase()
            seedMany(fd, 2, t0 - tol)
            seedAt(fd, '101', t0, 'late')
            recordsOf(fd).actual.set('keep', 'h')
            let fp = `${dirsOf(fd)[which]}/fpHash.json`
            fs.writeFileSync(fp, '[', 'utf8')
            let o = await countRecords(fd, () => roundAt(t0, fd, mkWorld(false, false), onlyRetake))
            let errs = o.r.msLog.error.filter((v) => v.event === 'proc-coreRetake')
            assert.deepEqual(errs.map((v) => v.id).sort(), ['k0', 'k1', 'late'])
            assert.deepEqual([...new Set(errs.map((v) => v.msg))], ['invalid task record: must be a JSON object'])
            assert.deepEqual([o.numRead, o.numWrite, fs.readFileSync(fp, 'utf8')], [which === 'fdTaskCpActualSrc' ? 1 : 2, 0, '['])
            assert.ok(['k0', 'k1', 'late'].every((id) => fs.existsSync(fpTagOf(fd, id))))
        }
    })

})
