import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import _ from 'lodash-es'
import assert from 'assert'
import { dirsOf, hasTrigger, runRound } from './tools/runScheduler.mjs'


//規格對應(R-04, 防抖補掃之單一tag失敗隔離):
//  B1. 單一刪除tag處理失敗(內容不可解析, 或讀取失敗)不中止補掃, 其後之tag照常處理(釋放tag、移除觸發任務、發出release-tag與done)
//  B2. 失敗之tag各記1筆type為error之change事件與srLog.error紀錄{ event: eventNameProcCoreRetake, [keyId], from: 'debounce', msg: 原錯誤訊息 }, 與壞tag之位置無關
//  B3. 失敗之tag檔保留原內容(不刪除、不改寫), 其觸發任務不移除; 下輪再次回報
//  B4. 紀錄通道(change監聽函數)拋錯不得使補掃中止, 亦不得使已釋放tag之觸發任務未移除
//  B5. tag內容可解析但時間缺漏或無效(非YYYY-MM-DDTHH:mm:ss加Z或±HH:mm之字串)者比照失敗之tag: 記error事件(msg為固定詞彙'invalid time in tag file')、保留、續處理其他tag; 本套件所寫之tag與'Z'時區者有效
describe('retakeBadTag', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/retakeBadTag'

    //tolerance, 刪除任務之防抖時長(ms), 取足夠長使建立tag之該輪不會釋放; 其後改寫tag檔之時間為過去(不以延時等待)
    let tolerance = 60 * 1000
    let timeOld = '2000-01-01T00:00:00+08:00'
    let txtValid = JSON.stringify({ time: timeOld, hash: '' })

    //errOfParse, 內容不可解析時JSON.parse之原錯誤訊息
    let errOfParse = (txt) => {
        try {
            JSON.parse(txt)
        }
        catch (err) {
            return err.message
        }
        throw new Error('content must be unparsable')
    }

    //prepare, 建立已有刪除tag之狀態: 第1輪新增keep與ids, 第2輪刪除ids(各建刪除tag), 再依contents改寫tag檔(未列者改寫為過去時間之有效內容)
    let prepare = async (tag, ids, contents = {}, opt = {}) => {
        let keyId = opt.keyId || 'id'
        let fd = `${fdBase}/${tag}`
        w.fsCleanFolder(fd)
        let items = ['keep', ...ids].map((id) => ({ [keyId]: id, hash: `h-${id}` }))
        let base = { timeToleranceRemove: tolerance, ...opt }
        await runRound(fd, { ...base, funGetNew: async () => items, funGetCurrent: async () => [] })
        await runRound(fd, { ...base, funGetNew: async () => [items[0]], funGetCurrent: async () => items })
        let { fdTagRemove } = dirsOf(fd)
        for (let id of ids) {
            assert.ok(w.fsIsFile(`${fdTagRemove}/${id}`), `setup: tag of ${id} must exist`)
            if (contents[id] === null) {
                continue //保留本套件所寫之原tag
            }
            fs.writeFileSync(`${fdTagRemove}/${id}`, contents[id] === undefined ? txtValid : contents[id], 'utf8')
        }
        //retake, 無差異之一輪, 僅防抖補掃處理tag
        let retake = (o) => {
            return runRound(fd, { ...base, funGetNew: async () => [items[0]], funGetCurrent: async () => [items[0]] }, o)
        }
        return { fd, fdTagRemove, retake }
    }

    //retakeMsgs, 指定主鍵之proc-retake-remove訊息
    let retakeMsgs = (r, id, keyId = 'id') => {
        return r.msChange.filter((v) => v.event === 'proc-retake-remove' && v[keyId] === id).map((v) => v.msg)
    }

    //errorsOf, type為error之change事件
    let errorsOf = (r) => {
        return r.msChange.filter((v) => v.type === 'error')
    }

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    it('壞tag位於前、中、後: 其餘tag照常釋放, 各壞tag記1筆error事件, 壞tag檔與其觸發任務保留, 下輪再回報', async function() {

        let ids = ['k1', 'k2', 'k3', 'k4', 'k5']
        let bad = {
            k1: '{"time": "2000-01-0', //寫入中斷之截斷內容
            k3: 'not json',
            k5: '', //空檔
        }
        let s = await prepare('positions', ids, bad)

        for (let round of [1, 2]) {
            let r = await s.retake()

            //B2, 各壞tag恰1筆, 依掃描順序
            let rr = Object.keys(bad).map((id) => {
                return { type: 'error', event: 'proc-coreRetake', id, from: 'debounce', msg: errOfParse(bad[id]) }
            })
            assert.strict.deepEqual(errorsOf(r), rr, `round ${round}: error events`)
            assert.strict.deepEqual(r.msLog.error, rr.map((v) => {
                return { event: v.event, id: v.id, from: v.from, msg: v.msg }
            }), `round ${round}: srLog.error`)

            //B1, 好tag於第1輪釋放並移除觸發任務, 第2輪無事
            for (let id of ['k2', 'k4']) {
                assert.strict.deepEqual(retakeMsgs(r, id), round === 1 ? ['release-tag', 'done'] : [], `round ${round}: retake msgs of ${id}`)
                assert.ok(!w.fsIsFile(`${s.fdTagRemove}/${id}`), `round ${round}: tag of ${id} released`)
                assert.ok(!hasTrigger(s.fd, id), `round ${round}: trigger of ${id} removed`)
            }

            //B3, 壞tag原內容保留, 觸發任務保留
            for (let id of Object.keys(bad)) {
                assert.strict.equal(fs.readFileSync(`${s.fdTagRemove}/${id}`, 'utf8'), bad[id], `round ${round}: content of ${id} unchanged`)
                assert.ok(hasTrigger(s.fd, id), `round ${round}: trigger of ${id} kept`)
                assert.strict.deepEqual(retakeMsgs(r, id), [], `round ${round}: no retake msgs for ${id}`)
            }

            //本輪仍正常結束
            assert.strict.equal(r.endArg.msgCancel, 'no difference')
            assert.ok(hasTrigger(s.fd, 'keep'))

        }

    })

    it('時間缺漏或無效之tag: 各記1筆固定訊息之error事件、保留, 有效之tag照常處理, 本套件所寫之tag未超時不報錯, 下輪再回報', async function() {

        let bad = {
            t01: 'null',
            t02: '{}',
            t03: '{"time":"abc"}',
            t04: '{"time":123,"hash":""}',
            t05: '{"time":""}',
            t06: '[]',
            t07: '"2000-01-01T00:00:00+08:00"',
            t08: '{"hash":""}',
            t09: '{"time":"2000-01-01"}',
            t10: '{"time":"2000-13-01T00:00:00+08:00"}',
            t11: '{"time":null,"hash":""}',
        }
        let ids = [...Object.keys(bad), 'u01', 'z01', 'fresh']
        let s = await prepare('badTime', ids, { ...bad, z01: '{"time":"2000-01-01T00:00:00Z","hash":""}', fresh: null })
        let txtFresh = fs.readFileSync(`${s.fdTagRemove}/fresh`, 'utf8')

        for (let round of [1, 2]) {
            let r = await s.retake()

            let rr = Object.keys(bad).map((id) => {
                return { type: 'error', event: 'proc-coreRetake', id, from: 'debounce', msg: 'invalid time in tag file' }
            })
            assert.strict.deepEqual(_.sortBy(errorsOf(r), 'id'), rr, `round ${round}: error events`)

            for (let id of Object.keys(bad)) {
                assert.strict.equal(fs.readFileSync(`${s.fdTagRemove}/${id}`, 'utf8'), bad[id], `round ${round}: content of ${id} unchanged`)
                assert.ok(hasTrigger(s.fd, id), `round ${round}: trigger of ${id} kept`)
            }

            //有效之過期tag(+08:00與Z)於第1輪釋放
            for (let id of ['u01', 'z01']) {
                assert.strict.deepEqual(retakeMsgs(r, id), round === 1 ? ['release-tag', 'done'] : [], `round ${round}: retake msgs of ${id}`)
                assert.ok(!hasTrigger(s.fd, id))
            }

            //本套件以now2str所寫之tag有效, 未超過容許值而保留, 無錯誤
            assert.strict.deepEqual(retakeMsgs(r, 'fresh'), [])
            assert.strict.equal(fs.readFileSync(`${s.fdTagRemove}/fresh`, 'utf8'), txtFresh)
            assert.ok(hasTrigger(s.fd, 'fresh'))

        }

    })

    it('自訂keyId與eventNameProcCoreRetake: error事件以自訂事件名與主鍵欄位記錄', async function() {

        let s = await prepare('custom', ['k1', 'k2'], { k1: '{' }, { keyId: 'no', eventNameProcCoreRetake: 'my-retake-error' })
        let r = await s.retake()

        assert.strict.deepEqual(errorsOf(r), [{ type: 'error', event: 'my-retake-error', no: 'k1', from: 'debounce', msg: errOfParse('{') }])
        assert.strict.deepEqual(retakeMsgs(r, 'k2', 'no'), ['release-tag', 'done'])

    })

    it('tag檔讀取失敗(非解析錯誤)亦只影響該tag', async function() {

        let s = await prepare('readFail', ['k1', 'k2'])
        let fpFail = path.resolve(s.fdTagRemove, 'k1')

        let ori = fs.readFileSync
        fs.readFileSync = function(...args) {
            if (path.resolve(String(args[0])) === fpFail) {
                throw new Error('mock read failure')
            }
            return ori.apply(this, args)
        }
        let r = null
        try {
            r = await s.retake()
        }
        finally {
            fs.readFileSync = ori
        }

        assert.strict.deepEqual(errorsOf(r), [{ type: 'error', event: 'proc-coreRetake', id: 'k1', from: 'debounce', msg: 'mock read failure' }])
        assert.strict.deepEqual(retakeMsgs(r, 'k2'), ['release-tag', 'done'])
        assert.ok(w.fsIsFile(`${s.fdTagRemove}/k1`) && hasTrigger(s.fd, 'k1'))
        assert.ok(!hasTrigger(s.fd, 'k2'))

    })

    it('change監聽函數於release-tag與done事件拋錯: 觸發任務仍移除, 其後tag照常, 無error事件', async function() {

        let s = await prepare('listenerRelease', ['k1', 'k2'])
        let r = await s.retake({
            onChange: (v) => {
                if (v.event !== 'proc-retake-remove') {
                    return
                }
                if ((v.id === 'k1' && v.msg === 'release-tag') || (v.id === 'k2' && v.msg === 'done')) {
                    throw new Error('listener broken')
                }
            },
        })

        assert.strict.deepEqual(retakeMsgs(r, 'k1'), ['release-tag', 'done'])
        assert.strict.deepEqual(retakeMsgs(r, 'k2'), ['release-tag', 'done'])
        assert.strict.deepEqual(errorsOf(r), [])
        assert.ok(!hasTrigger(s.fd, 'k1'), 'trigger of k1 removed')
        assert.ok(!hasTrigger(s.fd, 'k2'), 'trigger of k2 removed')

    })

    it('change監聽函數於壞tag之error事件拋錯: 其後tag照常處理, 本輪正常結束', async function() {

        let s = await prepare('listenerError', ['k1', 'k2', 'k3'], { k1: '{', k2: '{' })
        let r = await s.retake({
            onChange: (v) => {
                if (v.type === 'error') {
                    throw new Error('listener broken')
                }
            },
        })

        assert.strict.deepEqual(errorsOf(r).map((v) => v.id), ['k1', 'k2'])
        assert.strict.deepEqual(retakeMsgs(r, 'k3'), ['release-tag', 'done'])
        assert.ok(!hasTrigger(s.fd, 'k3'))
        assert.strict.equal(r.endArg.msgCancel, 'no difference')

    })

})
