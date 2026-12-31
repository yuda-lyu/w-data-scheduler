import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf } from './tools/runScheduler.mjs'
import { keyCell as id, seed, stateOf, ageTag, round, settle, failOn, fpTagOf, brief, tagOld } from './tools/tagCell.mjs'


//規格對應(R-12, tag檔之原子寫入與暫存檔; wsemi fsWriteTextAtomic):
//  A1. tag檔格式不變: 內容為JSON.stringify({time: now2str(), hash: ''})(鍵序time、hash, 無空白), 檔名為主鍵值
//  A2. 以原子寫入(同資料夾暫存檔再改名)寫tag, 寫入中途失敗時不留半份tag, 亦不留暫存檔; 上層資料夾不存在時不建立(建構時已確認), 失敗拋固定訊息'failed to write tag file'
//  A3. 補掃時, 原子寫入中途被終止之行程所殘留之暫存檔(檔名「主鍵.行程pid-時間戳base36-隨機碼.tmp」, 且觸發任務紀錄內無同名之主鍵)不讀取其內容, 不警告、不報錯, 亦不刪除; 合法主鍵(其名恰符合暫存檔名樣式)之tag只要可判讀即照常處理, 不誤判
//  A4. 釋放tag時刪除有界重試(同步阻塞合計不逾100毫秒, retries: 1), 刪除失敗拋固定訊息'failed to delete tag file', 補掃時還原觸發任務使下輪重試
describe('tagAtomic', function() {

    this.timeout(120000)

    let fdBase = './test/_tmp/tagAtomic'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    let msgState = 'failed to update task state'

    //A1
    it('刪除階段寫入之tag檔: 檔名為主鍵, 內容為{"time":now2str格式,"hash":"","idSrc":來源識別}(鍵序固定, 無空白)', async function() {
        let fd = newCase('format')
        seed(fd, '011')
        let tBefore = Date.now()
        await round(fd, 'del')
        let raw = fs.readFileSync(fpTagOf(fd), 'utf8')
        assert.ok(/^\{"time":"[^"]+","hash":"","idSrc":"[0-9a-f]{64}"\}$/.test(raw), raw)
        let o = JSON.parse(raw)
        assert.strict.equal(JSON.stringify(o), raw)
        assert.ok(w.istimeTZ(o.time), o.time)
        assert.ok(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(Z|[+-]\d{2}:\d{2})$/.test(o.time), o.time)
        //時間為本輪寫入時刻(容許秒以下之取整)
        let t = new Date(o.time).getTime()
        assert.ok(t >= tBefore - 1000 && t <= Date.now() + 1000, `${o.time}`)
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [id])
    })

    //A2
    it('寫tag中途失敗(寫入半份後拋錯): 不留半份tag亦不留暫存檔, 該項失敗而完整任務未動, 下一輪重試成功', async function() {
        let fd = newCase('halfwrite')
        seed(fd, '011')
        let fpTag = path.resolve(fpTagOf(fd))
        let ori = fs.writeFileSync
        fs.writeFileSync = function(p, data, ...rest) {
            let fp = path.resolve(String(p))
            if (fp === fpTag || (fp.startsWith(`${fpTag}.`) && fp.endsWith('.tmp'))) {
                //模擬寫到一半時磁碟滿
                ori.call(this, p, String(data).slice(0, 10), ...rest)
                throw Object.assign(new Error('mock half write'), { code: 'ENOSPC' })
            }
            return ori.call(this, p, data, ...rest)
        }
        let r1 = null
        try {
            r1 = await round(fd, 'del')
        }
        finally {
            fs.writeFileSync = ori
        }
        assert.strict.deepEqual(brief(r1).failed, [`remove:${id}:${msgState}`])
        assert.strict.deepEqual(brief(r1).errors, ['failed to write tag file'])
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
        assert.strict.equal(stateOf(fd), '011')
        let r2 = await round(fd, 'del')
        assert.strict.deepEqual(brief(r2).success.remove, [id])
        assert.strict.equal(stateOf(fd), '101')
        JSON.parse(fs.readFileSync(fpTagOf(fd), 'utf8'))
    })

    it('寫tag時tag資料夾已不存在: 該項失敗(固定訊息), 不建立tag資料夾', async function() {
        let fd = newCase('noparent')
        seed(fd, '011')
        let fdTag = dirsOf(fd).fdTagRemove
        let r = await round(fd, 'del', {
            funRemove: async() => {
                fs.rmSync(fdTag, { recursive: true, force: true })
            },
        })
        assert.strict.deepEqual(brief(r).failed, [`remove:${id}:${msgState}`])
        //逐項處理階段之error事件(補掃另因tag資料夾消失記錄其自身之error事件, 不在此斷言)
        assert.strict.deepEqual(r.msLog.error.filter((v) => v.event === 'proc-remove-callfun-remove').map((v) => v.msg), ['failed to write tag file'])
        assert.strict.equal(fs.existsSync(fdTag), false)
        assert.strict.equal(stateOf(fd).slice(1), '11')
    })

    //A3
    let tmpName = (key) => `${key}.12345-mj5x8k2a-ab3d.tmp`

    it('補掃: 殘留之暫存檔(內容為半份JSON)不報錯、不刪除、不影響他鍵', async function() {
        let fd = newCase('leftover')
        seed(fd, '101')
        fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/${tmpName(id)}`, '{"time":"20', 'utf8')
        fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/${tmpName('other')}`, '', 'utf8')
        ageTag(fd)
        let r1 = await round(fd, 'gone')
        let r2 = await round(fd, 'gone')
        for (let r of [r1, r2]) {
            assert.strict.deepEqual(r.msLog.error, [])
            assert.strict.deepEqual(r.msConsole, [])
        }
        //他鍵(本身之tag)照常釋放
        assert.strict.equal(stateOf(fd), '000')
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove).sort(), [tmpName(id), tmpName('other')].sort())
    })

    //readsOf, 執行fun期間該檔被讀取之次數
    let readsOf = async (fp, fun) => {
        let ori = fs.readFileSync
        let n = 0
        fs.readFileSync = function(p, ...rest) {
            if (path.resolve(String(p)) === path.resolve(fp)) {
                n++
            }
            return ori.call(this, p, ...rest)
        }
        try {
            return [await fun(), n]
        }
        finally {
            fs.readFileSync = ori
        }
    }

    let txtForeign = JSON.stringify({ time: '2000-01-01T00:00:00Z', hash: '', idSrc: 'f'.repeat(64) })

    for (let [name, txt] of Object.entries({ '他來源所寫者': txtForeign, '已到期者': tagOld })) {
        it(`補掃: 殘留之暫存檔而內容為完整之tag(${name}): 不讀取其內容, 不警告、不報錯、不刪除`, async function() {
            let fd = newCase('leftover-full')
            seed(fd, '000')
            let fp = `${dirsOf(fd).fdTagRemove}/${tmpName(id)}`
            fs.writeFileSync(fp, txt, 'utf8')
            let [r, n] = await readsOf(fp, () => round(fd, 'gone'))
            assert.strict.equal(n, 0)
            assert.strict.deepEqual([r.msLog.warn, r.msLog.error], [[], []])
            assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-retake-remove'), [])
            assert.strict.equal(fs.readFileSync(fp, 'utf8'), txt)
        })
    }

    it('補掃: 觸發任務紀錄內有該主鍵者不視為暫存檔, 其位置為他來源之tag時照常警告而不刪除', async function() {
        let fd = newCase('legit-name-foreign')
        let key = 'doc.1-abc-d.tmp'
        seed(fd, '001', key)
        let fp = `${dirsOf(fd).fdTagRemove}/${key}`
        fs.writeFileSync(fp, txtForeign, 'utf8')
        let r = await round(fd, 'gone')
        assert.strict.deepEqual(r.msLog.warn.map((v) => v.event), ['foreign-tag'])
        assert.strict.equal(fs.readFileSync(fp, 'utf8'), txtForeign)
    })

    it('補掃: 主鍵之tag損毀(非暫存檔名)仍每輪報錯並保留該檔', async function() {
        let fd = newCase('corrupt')
        seed(fd, '101')
        fs.writeFileSync(fpTagOf(fd), '{"time":"20', 'utf8')
        let r1 = await round(fd, 'gone')
        let r2 = await round(fd, 'gone')
        for (let r of [r1, r2]) {
            assert.strict.deepEqual(r.msLog.error.map((v) => [v.event, v.id, v.from]), [['proc-coreRetake', id, 'debounce']])
        }
        assert.strict.equal(fs.readFileSync(fpTagOf(fd), 'utf8'), '{"time":"20')
        assert.strict.equal(stateOf(fd), '101')
    })

    it('補掃: 主鍵名恰符合暫存檔名樣式者, 其tag可判讀時照常處理(到期則釋放)', async function() {
        let fd = newCase('legit-name')
        let key = 'doc.1-abc-d.tmp'
        seed(fd, '001', key)
        fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/${key}`, tagOld, 'utf8')
        let r = await round(fd, 'gone')
        assert.strict.deepEqual(r.msLog.error, [])
        assert.strict.equal(stateOf(fd, key), '000')
        assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-retake-remove' && v.id === key).map((v) => v.msg), ['release-tag', 'done'])
    })

    it('補掃: 主鍵名恰符合暫存檔名樣式且其tag損毀者不報錯(取捨: 與殘留暫存檔無法區分), 保留該檔', async function() {
        let fd = newCase('legit-name-corrupt')
        let key = 'doc.1-abc-d.tmp'
        seed(fd, '001', key)
        fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/${key}`, '{"time":"20', 'utf8')
        let r = await round(fd, 'gone')
        assert.strict.deepEqual(r.msLog.error, [])
        assert.strict.equal(fs.readFileSync(`${dirsOf(fd).fdTagRemove}/${key}`, 'utf8'), '{"time":"20')
        assert.strict.equal(stateOf(fd, key), '101')
    })

    //A4
    it('補掃釋放tag遇占用類錯誤(EBUSY): 只重試1次(同步阻塞不逾100毫秒), 還原觸發任務, error事件為固定訊息, 下輪重試', async function() {
        let fd = newCase('release-busy')
        seed(fd, '101')
        ageTag(fd)
        let fpTag = path.resolve(fpTagOf(fd))
        let ori = fs.unlinkSync
        let times = []
        fs.unlinkSync = function(p, ...rest) {
            if (path.resolve(String(p)) === fpTag) {
                times.push(Date.now())
                throw Object.assign(new Error('mock busy'), { code: 'EBUSY' })
            }
            return ori.call(this, p, ...rest)
        }
        let r = null
        try {
            r = await round(fd, 'gone')
        }
        finally {
            fs.unlinkSync = ori
        }
        assert.strict.equal(times.length, 2, 'retries: 1')
        assert.ok(times[1] - times[0] < 100, `${times[1] - times[0]}ms`)
        assert.strict.deepEqual(r.msLog.error.map((v) => [v.event, v.id, v.msg]), [['proc-coreRetake', id, 'failed to delete tag file']])
        assert.strict.equal(stateOf(fd), '101')
        //解除占用後下一輪釋放
        await round(fd, 'gone')
        assert.strict.equal(stateOf(fd), '000')
    })

    it('新增階段釋放tag失敗(EIO): 該項失敗, 訊息為固定訊息, tag原樣保留', async function() {
        let fd = newCase('add-release-fail')
        seed(fd, '100')
        let before = fs.readFileSync(fpTagOf(fd), 'utf8')
        let restore = failOn('unlinkSync', (p) => p === path.resolve(fpTagOf(fd)), 'EIO')
        let r = null
        try {
            r = await round(fd, 'add')
        }
        finally {
            restore()
        }
        assert.strict.deepEqual(brief(r).failed, [`add:${id}:${msgState}`])
        assert.strict.deepEqual(brief(r).errors, ['failed to delete tag file'])
        assert.strict.equal(fs.readFileSync(fpTagOf(fd), 'utf8'), before)
        //其後兩份數據皆無該主鍵: 經收斂步驟與補掃收斂
        assert.strict.equal(await settle(fd), '000')
    })

})
