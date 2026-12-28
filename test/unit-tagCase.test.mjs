import fs from 'fs'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf, recordsOf } from './tools/runScheduler.mjs'
import { seed, round, brief, tagOld } from './tools/tagCell.mjs'


//規格對應(R-09 7, 不分大小寫之檔案系統):
//  C1. tag之有無以資料夾內之實際檔名與主鍵逐字相等判定, 不以路徑是否存在判定: 只差大小寫之他鍵tag(如主鍵a1與tag檔A1, 在Windows與預設之macOS上指向同一檔)不是自己之tag
//  C2. 新增階段: 視為無自己之tag, 不釋放(他鍵之tag原樣保留, 內容不變)
//  C3. 刪除階段: 於呼叫funRemove之前判定, 不呼叫funRemove, 該項失敗(failed to update task state), error事件為固定訊息'tag file of another key differs only by letter case'(不帶主鍵值), 不覆寫他鍵之tag, 不移除該項之完整任務與觸發任務
//  C4. 補掃補寫tag: 該位置已有他鍵之tag者不補寫
//  C5. 區分大小寫之檔案系統之行為不變(路徑存在即實際檔名相同; 本機為不分大小寫者無法直接驗, 僅驗同大小寫之行為不變)
//  C6. 一輪內共用已列舉之檔名(R-02 1)者, 自己釋放tag後該檔名即不在其內: 他鍵於同一輪寫入只差大小寫之tag後, 仍依C1判定
//  本檔之C1至C4與C6僅於不分大小寫之檔案系統(以本機實測判定)執行
describe('tagCase', function() {

    this.timeout(120000)

    let fdBase = './test/_tmp/tagCase'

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

    let msgState = 'failed to update task state'
    let msgConflict = 'tag file of another key differs only by letter case'

    //seedKeys, 建立他鍵A1之tag與本鍵a1之完整任務與觸發任務
    let seedKeys = (fd, labelOther = '100', labelKey = '011') => {
        seed(fd, labelOther, 'A1')
        seed(fd, labelKey, 'a1')
        return fs.readFileSync(`${dirsOf(fd).fdTagRemove}/A1`, 'utf8')
    }

    let recOf = (fd, key) => {
        let rec = recordsOf(fd)
        return [rec.actual.get(key), rec.trigger.get(key)]
    }

    describe('不分大小寫之檔案系統', function() {

        beforeEach(function() {
            if (!caseInsensitive) {
                this.skip()
            }
        })

        //C3
        it('刪除階段: 只差大小寫之他鍵tag存在時不呼叫funRemove, 該項失敗(固定訊息, 不帶主鍵值), 他鍵tag與該項之任務狀態原樣', async function() {
            let fd = newCase('del-conflict')
            let before = seedKeys(fd)
            let called = []
            let r = await round(fd, 'del', { funRemove: async(v) => called.push(v.id) }, 'a1')
            assert.strict.deepEqual(called, [])
            assert.strict.deepEqual(brief(r).failed, [`remove:a1:${msgState}`])
            assert.strict.deepEqual(brief(r).success.remove, [])
            assert.strict.deepEqual(brief(r).errors, [msgConflict])
            assert.ok(!brief(r).errors[0].includes('a1') && !brief(r).errors[0].includes('A1'))
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), ['A1'])
            assert.strict.equal(fs.readFileSync(`${dirsOf(fd).fdTagRemove}/A1`, 'utf8'), before)
            assert.strict.deepEqual(recOf(fd, 'a1'), ['hA', 'hS'])
        })

        //C2
        it('新增階段: 只差大小寫之他鍵tag視為無自己之tag, 不釋放, 他鍵tag原樣; 該項照常新增', async function() {
            let fd = newCase('add-other')
            let before = seedKeys(fd, '100', '000')
            let r = await round(fd, 'add', {}, 'a1')
            assert.strict.deepEqual(brief(r).failed, [])
            assert.strict.deepEqual(brief(r).success.add, ['a1'])
            assert.strict.deepEqual(brief(r).errors, [])
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), ['A1'])
            assert.strict.equal(fs.readFileSync(`${dirsOf(fd).fdTagRemove}/A1`, 'utf8'), before)
            assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-add-callfun-add' && v.msg === 'release-tag'), [])
            assert.strict.deepEqual(recOf(fd, 'a1'), [recordsOf(fd).actual.get('a1'), recordsOf(fd).trigger.get('a1')])
            assert.ok(recordsOf(fd).actual.get('a1') !== '' && recordsOf(fd).trigger.get('a1') !== '')
        })

        //C4
        it('補掃補寫tag: 該位置已有只差大小寫之他鍵tag者不補寫, 不產生error事件', async function() {
            let fd = newCase('recover-other')
            let before = seedKeys(fd, '100', '001')
            let r = await round(fd, 'gone', {}, 'a1')
            assert.strict.deepEqual(r.msLog.error, [])
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), ['A1'])
            assert.strict.equal(fs.readFileSync(`${dirsOf(fd).fdTagRemove}/A1`, 'utf8'), before)
            assert.strict.deepEqual(recOf(fd, 'a1'), ['', 'hS'])
        })

        //C1, 補掃以列舉之實際檔名為主鍵, 與只差大小寫之他鍵之任務狀態互不影響
        it('補掃: 以實際檔名(A1)為主鍵處理, 不動只差大小寫之他鍵(a1)之任務狀態', async function() {
            let fd = newCase('sweep-name')
            seed(fd, '101', 'A1')
            seed(fd, '011', 'a1')
            fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/A1`, tagOld, 'utf8')
            let r = await round(fd, 'gone', {}, 'a1')
            assert.strict.deepEqual(r.msLog.error, [])
            //A1之完整任務無、觸發任務有、tag已到期: 釋放(移除觸發任務與tag)
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
            assert.strict.deepEqual(recOf(fd, 'A1'), ['', ''])
            assert.strict.deepEqual(recOf(fd, 'a1'), ['hA', 'hS'])
        })

        //C6
        it('同一輪: a1再現而釋放其tag, 其後A1刪除而寫入tag, a1之新增階段不釋放A1之tag', async function() {
            let fd = newCase('release-then-other')
            seed(fd, '101', 'a1')
            seed(fd, '011', 'A1')
            let keep = { id: 'keep', hash: 'h-keep' }
            let r = await round(fd, 'add', {
                funGetNew: async() => [keep, { id: 'a1', hash: 'h-a1' }],
                funGetCurrent: async() => [keep, { id: 'A1', hash: 'h-A1' }],
            }, 'a1')
            assert.strict.deepEqual(brief(r).failed, [])
            assert.strict.deepEqual(brief(r).errors, [])
            assert.strict.deepEqual([brief(r).success.remove, brief(r).success.add], [['A1'], ['a1']])
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), ['A1'])
            assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-add-callfun-add' && v.msg === 'release-tag').length, 1)
        })
    })

    //C5, 同大小寫之行為(各平台皆執行)
    describe('同大小寫(各平台)', function() {

        it('刪除階段: 自己之tag(實際檔名與主鍵相同)已存在時視為已有tag, 該項成功, 仍只有該tag', async function() {
            let fd = newCase('del-own')
            seed(fd, '111', 'a1')
            let before = JSON.parse(fs.readFileSync(`${dirsOf(fd).fdTagRemove}/a1`, 'utf8'))
            let r = await round(fd, 'del', {}, 'a1')
            assert.strict.deepEqual(brief(r).failed, [])
            assert.strict.deepEqual(brief(r).success.remove, ['a1'])
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), ['a1'])
            //完整任務仍在者其tag為前次殘留, 以現在時間重寫(R-11 3)
            let after = JSON.parse(fs.readFileSync(`${dirsOf(fd).fdTagRemove}/a1`, 'utf8'))
            assert.strict.deepEqual(Object.keys(after), ['time', 'hash', 'idSrc'])
            assert.strict.equal(after.hash, '')
            assert.ok(new Date(after.time) >= new Date(before.time), `the time of the tag is not earlier: ${before.time}, ${after.time}`)
            assert.strict.deepEqual(recOf(fd, 'a1'), ['', 'hS'])
        })

        it('新增階段: 自己之tag存在時釋放', async function() {
            let fd = newCase('add-own')
            seed(fd, '100', 'a1')
            let r = await round(fd, 'add', {}, 'a1')
            assert.strict.deepEqual(brief(r).success.add, ['a1'])
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
            assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-add-callfun-add' && v.msg === 'release-tag').map((v) => v.id), ['a1'])
        })

        it('刪除階段: 無tag時新建(實際檔名即主鍵)', async function() {
            let fd = newCase('del-none')
            seed(fd, '011', 'a1')
            let r = await round(fd, 'del', {}, 'a1')
            assert.strict.deepEqual(brief(r).success.remove, ['a1'])
            assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), ['a1'])
        })
    })
})
