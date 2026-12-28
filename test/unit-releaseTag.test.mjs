import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf, hasTrigger, runRound } from './tools/runScheduler.mjs'


//規格對應(R-04, 待刪項目再次出現時之tag釋放):
//  A1. 待刪項目再次出現而funAdd成功時, 其刪除tag直接刪除(內容無法判讀或讀不到者亦然; 內容標明為他來源者除外, 見unit-tagSource): 該項列success.add, 發release-tag與done, 無失敗
//  A2. 其後之輪不再有該tag之任何錯誤
//  A3. funAdd失敗時tag仍已刪除(項目已再現, 待刪即取消), 觸發任務保留
//  A4. 刪除失敗(收斂步驟與新增階段各試1次皆失敗)依既有處置: 該項列failed(固定訊息'failed to update task state'), error事件msg為固定訊息'failed to delete tag file'(系統錯誤碼設於事件與紀錄之code), tag保留; 可刪除後下一輪成功
//同一輪之防抖補掃於主階段結束後才列舉tag資料夾, 壞tag亦不由補掃刪除(保留), 故tag之刪除僅能來自收斂步驟與新增階段
describe('releaseTag', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/releaseTag'

    let tolerance = 60 * 1000

    //prepare, 建立k1(及keep)之刪除tag狀態, 再以content改寫k1之tag; 回傳執行k1再次出現之輪
    let prepare = async (tag, content) => {
        let fd = `${fdBase}/${tag}`
        w.fsCleanFolder(fd)
        let items = [{ id: 'keep', hash: '0' }, { id: 'k1', hash: '1' }]
        let base = { timeToleranceRemove: tolerance }
        await runRound(fd, { ...base, funGetNew: async () => items, funGetCurrent: async () => [] })
        await runRound(fd, { ...base, funGetNew: async () => [items[0]], funGetCurrent: async () => items })
        let fp = `${dirsOf(fd).fdTagRemove}/k1`
        assert.ok(w.fsIsFile(fp), 'setup: tag of k1 must exist')
        fs.writeFileSync(fp, content, 'utf8')
        //back, k1再次出現(funGetCurrent尚未含k1)
        let back = (o = {}) => {
            return runRound(fd, { ...base, funGetNew: async () => items, funGetCurrent: async () => [items[0]], ...o })
        }
        //quiet, 無差異之一輪
        let quiet = () => {
            return runRound(fd, { ...base, funGetNew: async () => items, funGetCurrent: async () => items })
        }
        return { fd, fp, back, quiet }
    }

    //addMsgs, k1於新增路徑之事件訊息
    let addMsgs = (r) => r.msChange.filter((v) => v.event === 'proc-add-callfun-add' && v.id === 'k1').map((v) => `${v.type}:${v.msg}`)

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let contents = [
        { name: '截斷之內容', txt: '{"time": "2000-01-0' },
        { name: '非JSON', txt: 'not json' },
        { name: '空檔', txt: '' },
        { name: 'null', txt: 'null' },
        { name: '時間無效', txt: '{"time":"abc"}' },
        { name: '有效內容', txt: '{"time":"2000-01-01T00:00:00+08:00","hash":""}' },
    ]
    contents.forEach((c, k) => {
        it(`再次出現且funAdd成功(tag為${c.name}): 刪除tag, 該項成功, 其後之輪無錯誤`, async function() {
            let s = await prepare(`ok${k}`, c.txt)
            let r = await s.back()
            assert.strict.deepEqual(addMsgs(r), ['info:start...', 'info:release-tag', 'info:done'])
            assert.strict.deepEqual(r.endArg.success.add, ['k1'])
            assert.strict.deepEqual(r.endArg.failed, [])
            assert.ok(!w.fsIsFile(s.fp), 'tag deleted')
            assert.ok(hasTrigger(s.fd, 'k1'))
            //A2
            let r2 = await s.quiet()
            assert.strict.deepEqual(r2.msChange.filter((v) => v.type === 'error'), [])
        })
    })

    it('釋放不以tag內容讀得到為條件: 讀取該tag檔會拋錯時亦照常刪除', async function() {
        let s = await prepare('noRead', 'x')
        let ori = fs.readFileSync
        fs.readFileSync = function(...args) {
            if (path.resolve(String(args[0])) === path.resolve(s.fp)) {
                throw new Error('mock read failure')
            }
            return ori.apply(this, args)
        }
        let r = null
        try {
            r = await s.back()
        }
        finally {
            fs.readFileSync = ori
        }
        assert.strict.deepEqual(r.endArg.success.add, ['k1'])
        assert.strict.deepEqual(r.endArg.failed, [])
        assert.ok(!w.fsIsFile(s.fp))
        assert.strict.ok(!r.msChange.some((v) => v.event === 'proc-add-callfun-add' && v.type === 'error'))
    })

    it('funAdd失敗: tag仍已刪除而觸發任務保留, 該項列funAdd failed', async function() {
        let s = await prepare('addFail', 'broken')
        let r = await s.back({
            funAdd: async () => {
                throw new Error('add failed')
            },
        })
        assert.strict.deepEqual(r.endArg.failed.map((v) => [v.id, v.msg]), [['k1', 'funAdd failed']])
        assert.strict.deepEqual(addMsgs(r), ['info:start...', 'info:release-tag', 'error:add failed'])
        assert.strict.deepEqual([w.fsIsFile(s.fp), hasTrigger(s.fd, 'k1')], [false, true])
    })

    it('刪除tag失敗: 固定訊息列failed, error事件記原因, tag保留; 可刪除後下一輪成功', async function() {
        let s = await prepare('deleteFail', 'broken')
        let ori = fs.unlinkSync
        fs.unlinkSync = function(...args) {
            if (path.resolve(String(args[0])) === path.resolve(s.fp)) {
                throw Object.assign(new Error('mock unlink'), { code: 'EPERM' })
            }
            return ori.apply(this, args)
        }
        let r = null
        try {
            r = await s.back({ useShowLog: true })
        }
        finally {
            fs.unlinkSync = ori
        }
        assert.strict.deepEqual(r.endArg.failed.map((v) => [v.id, v.mode, v.msg]), [['k1', 'add', 'failed to update task state']])
        assert.strict.deepEqual(r.endArg.success.add, [])
        let errs = r.msChange.filter((v) => v.type === 'error' && v.event === 'proc-add-callfun-add')
        assert.strict.deepEqual(errs.map((v) => v.msg), ['failed to delete tag file'])
        //固定訊息之錯誤物件帶系統錯誤碼(同輪補掃對本案之壞tag另有輸出, 依訊息篩選)
        let es = r.msConsole.flat().filter((v) => v instanceof Error && v.message === 'failed to delete tag file')
        assert.strict.deepEqual(es.map((v) => v.code), ['EPERM'])
        assert.strict.equal(fs.readFileSync(s.fp, 'utf8'), 'broken')
        //下一輪可刪除
        let r2 = await s.back()
        assert.strict.deepEqual(r2.endArg.success.add, ['k1'])
        assert.ok(!w.fsIsFile(s.fp))
    })

})
