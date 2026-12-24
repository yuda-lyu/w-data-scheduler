import fs from 'fs'
import w from 'wsemi'
import assert from 'assert'
import { seed, stateOf, round, fpTagOf, tagOld, timeToleranceCell } from './tools/tagCell.mjs'
import { withDate, withFsFail } from './tools/mockEnv.mjs'


//規格對應(R-04 3, tag檔之讀取):
//  T1. 檔首可有一個BOM: 內容有效且已到期者照常釋放, 未到期者保留, 皆無error事件
//  T2. 不可解析之內容: 固定訊息'invalid json in tag file', 事件與紀錄不帶檔案內容, 無code; tag與觸發任務保留
//  T3. 讀取失敗: 固定訊息'failed to read tag file', 系統錯誤碼設於code, 不帶路徑; tag與觸發任務保留
//  T4. 可解析但時間缺漏或無效(含帶毫秒者與不存在之日期): 固定訊息'invalid time in tag file', 保留
describe('tagRead', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/tagRead'
    let bom = '\u{feff}'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //prepare, 起點為tag與觸發任務有而完整任務無('101'), tag內容為txt
    let prepare = (tag, txt) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        seed(fd, '101')
        fs.writeFileSync(fpTagOf(fd), txt, 'utf8')
        return fd
    }

    //errorsOf, change事件與srLog紀錄之error(兩者內容須一致), 回傳紀錄
    let errorsOf = (r) => {
        assert.strict.deepEqual(r.msChange.filter((v) => v.type === 'error'), r.msLog.error.map((v) => ({ type: 'error', ...v })))
        return r.msLog.error
    }

    let errOf = (msg, o = {}) => {
        return { event: 'proc-coreRetake', id: 'k', from: 'debounce', ...o, msg }
    }

    it('檔首一個BOM而已到期: 照常釋放, 無error事件', async function() {
        let fd = prepare('bomOld', `${bom}${tagOld}`)
        let r = await round(fd, 'gone')
        assert.strict.deepEqual(errorsOf(r), [])
        assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-retake-remove').map((v) => v.msg), ['release-tag', 'done'])
        assert.strict.equal(stateOf(fd), '000')
    })

    it('檔首一個BOM而未到期: 保留, 無error事件', async function() {
        let txt = `${bom}${JSON.stringify({ time: w.now2str(), hash: '' })}`
        let fd = prepare('bomNew', txt)
        let r = await round(fd, 'gone')
        assert.strict.deepEqual(errorsOf(r), [])
        assert.strict.equal(stateOf(fd), '101')
        assert.strict.equal(fs.readFileSync(fpTagOf(fd), 'utf8'), txt)
    })

    let bads = [
        ['檔首兩個BOM', 'bom2', `${bom}${bom}${tagOld}`],
        ['內容不是JSON且含憑證', 'notJson', 'x pwd=pw-1'],
        ['寫入中斷之截斷內容', 'cut', '{"time": "2000-01-0'],
        ['空檔', 'empty', ''],
    ]
    for (let [name, tag, txt] of bads) {
        it(`${name}: 固定訊息invalid json in tag file, 事件與紀錄不帶檔案內容, 保留`, async function() {
            let fd = prepare(tag, txt)
            let r = await round(fd, 'gone')
            assert.strict.deepEqual(errorsOf(r), [errOf('invalid json in tag file')])
            let s = JSON.stringify([r.msChange, r.msLog])
            assert.ok(!s.includes('pwd') && !s.includes('2000-01-0'), 'no content of the tag file')
            assert.strict.equal(stateOf(fd), '101')
            assert.strict.equal(fs.readFileSync(fpTagOf(fd), 'utf8'), txt)
        })
    }

    it('讀取遇EACCES: 固定訊息failed to read tag file, code為EACCES, 不帶路徑, 保留', async function() {
        let fd = prepare('eacces', tagOld)
        let err = Object.assign(new Error(`EACCES: permission denied, open '${fpTagOf(fd)}'`), { code: 'EACCES' })
        let r = await withFsFail('readFileSync', fpTagOf(fd), err, () => round(fd, 'gone'))
        assert.strict.deepEqual(errorsOf(r), [errOf('failed to read tag file', { code: 'EACCES' })])
        assert.ok(!JSON.stringify([r.msChange, r.msLog]).includes('tagRemove'), 'no path')
        assert.strict.equal(stateOf(fd), '101')
    })

    let noTimes = [
        ['null', 'null'],
        ['空陣列', '[]'],
        ['空物件', '{}'],
        ['數字', '1'],
        ['不存在之日期', '{"time":"2000-02-30T00:00:00+08:00","hash":""}'],
        ['帶毫秒之時間', '{"time":"2000-01-01T00:00:00.000+08:00","hash":""}'],
    ]
    it('可解析但時間缺漏或無效: 固定訊息invalid time in tag file, 保留', async function() {
        for (let i = 0; i < noTimes.length; i++) {
            let [name, txt] = noTimes[i]
            let fd = prepare(`noTime${i}`, txt)
            let r = await round(fd, 'gone')
            assert.strict.deepEqual(errorsOf(r), [errOf('invalid time in tag file')], name)
            assert.strict.equal(stateOf(fd), '101', name)
        }
    })

    it('容許時間之邊界: 距tag之時間等於容許時間者釋放, 少1毫秒者保留', async function() {
        let time = '2024-01-01T00:00:00Z'
        let ms = new Date(time).getTime()
        for (let [diff, state] of [[timeToleranceCell, '000'], [timeToleranceCell - 1, '101']]) {
            let fd = prepare(`edge${diff}`, JSON.stringify({ time, hash: '' }))
            let r = await withDate(() => ms + diff, () => round(fd, 'gone'))
            assert.strict.deepEqual(errorsOf(r), [])
            assert.strict.equal(stateOf(fd), state)
        }
    })

})
