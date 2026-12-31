import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf } from './tools/runScheduler.mjs'
import { fpTagOf, stateOf } from './tools/tagCell.mjs'
import { eventsOf, mkWorld, roundAt, seedAt, tBase, tol } from './tools/world.mjs'


//規格對應(R-04, 釋放之結果):
//  R1. 判得自己之tag後, 刪除前該位置才被改為他來源之tag或已消失者, 未刪除任何檔: 發warn事件(固定文字), 不發release-tag, 不刪除該tag; 補掃、收斂步驟、新增階段皆同
//  R2. 補掃之該項亦不發done; 觸發任務已移除而不還原, 其後之輪對該主鍵無事可做
//  R3. 收斂步驟與新增階段之紀錄已於釋放前寫妥, 該項之結果不變(新增者列success)
//  R4. 照常釋放者仍發release-tag(補掃另發done), 不發此warn
//  R5. 釋放前之最後一次狀態判定之後, 直到刪除當下才消失者, 同R1
//  R6. 列舉之後, 或最後一次狀態判定之後, 該檔改名為只差大小寫之他鍵者(不分大小寫之檔案系統), 同R1, 他鍵之tag不變
//  R7. 刪除前之確認只查該檔之實際檔名, 不增加列舉之次數
describe('tagReplaced', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/tagReplaced'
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
    let msgLost = 'tag file changed or disappeared after it was checked, not released'
    let txtForeign = JSON.stringify({ time: '2000-01-01T00:00:00Z', hash: '', idSrc: 'f'.repeat(64) })

    //changeAfterRead, 該tag檔第n次被讀取(該站點之判定)之後、下一次(刪除前之判定)之前改變該位置, 之後執行fun
    let changeAfterRead = async (fd, n, change, fun) => {
        let fp = path.resolve(fpTagOf(fd))
        let ori = fs.readFileSync
        let k = 0
        fs.readFileSync = function(...args) {
            let r = ori.apply(this, args)
            if (path.resolve(String(args[0])) === fp) {
                k++
                if (k === n) {
                    change(fp)
                }
            }
            return r
        }
        try {
            return await fun()
        }
        finally {
            fs.readFileSync = ori
            assert.ok(k >= n, 'the tag file has been read by the site')
        }
    }

    let changes = {
        '改為他來源之tag': [(fp) => fs.writeFileSync(fp, txtForeign, 'utf8'), (fp) => assert.equal(fs.readFileSync(fp, 'utf8'), txtForeign)],
        '已消失': [(fp) => fs.unlinkSync(fp), (fp) => assert.ok(!fs.existsSync(fp))],
    }

    //sites, 三個釋放處: 該站點之判定為本輪第幾次讀取該tag檔(nRead)、列舉tag資料夾之第幾次(nList)、起點('TAS')、tag之時間、數據之有無、照常釋放時之事件、未釋放時之事件(warn之所在)、終點之兩紀錄
    let sites = {
        '補掃': {
            nRead: 2, //第1次為收斂步驟之判定
            nList: 2, //第1次為收斂步驟之列舉
            label: '101',
            time: t0 - tol,
            data: [false, false],
            ok: ['retake:release-tag', 'retake:done'],
            lost: [`retake:${msgLost}`],
            event: { event: 'proc-retake-remove', id: 'k', from: 'debounce', msg: msgLost },
            end: '00',
            success: [],
        },
        '收斂步驟': {
            nRead: 1,
            nList: 1,
            label: '1p1',
            time: t0 - 1000,
            data: [true, true],
            ok: ['retake:restore-record', 'retake:release-tag'],
            lost: ['retake:restore-record', `retake:${msgLost}`],
            event: { event: 'proc-retake-remove', id: 'k', from: 'debounce', msg: msgLost },
            end: '11',
            success: [],
        },
        '新增階段': {
            nRead: 1,
            nList: 1,
            label: '100',
            time: t0 - 1000,
            data: [true, false],
            ok: ['add:start...', 'add:release-tag', 'add:done'],
            lost: ['add:start...', `add:${msgLost}`, 'add:done'],
            event: { event: 'proc-add-callfun-add', id: 'k', msg: msgLost },
            end: '11',
            success: ['k'],
        },
    }

    //hookFs, 執行fun期間以wrap(原函數)取代fs[name](其native屬性另以wrapNative取代)
    let hookFs = async (name, wrap, fun, wrapNative = null) => {
        let ori = fs[name]
        fs[name] = Object.assign(wrap(ori), ori, wrapNative === null ? {} : { native: wrapNative(ori.native) })
        try {
            return await fun()
        }
        finally {
            fs[name] = ori
        }
    }

    //lates, 較晚之改變: 各為(該站點, 案例資料夾, 改變, 執行一輪)之函數, 於指定時點改變該tag檔之位置一次
    let lates = {
        '釋放前之最後一次狀態判定後': (s, fd, change, fun) => changeAfterRead(fd, s.nRead + 1, change, fun),
        '刪除當下': async (s, fd, change, fun) => {
            let fp = path.resolve(fpTagOf(fd))
            let n = 0
            let r = await hookFs('unlinkSync', (ori) => (p, ...rest) => {
                if (path.resolve(String(p)) === fp) {
                    n++
                    if (n === 1) {
                        ori(p)
                    }
                }
                return ori(p, ...rest)
            }, fun)
            assert.equal(n, 1)
            return r
        },
        '列舉後': async (s, fd, change, fun) => {
            let fdTag = path.resolve(dirsOf(fd).fdTagRemove)
            let n = 0
            let r = await hookFs('readdirSync', (ori) => (p, ...rest) => {
                let names = ori(p, ...rest)
                if (path.resolve(String(p)) === fdTag) {
                    n++
                    if (n === s.nList) {
                        change(path.resolve(fpTagOf(fd)))
                    }
                }
                return names
            }, fun)
            assert.ok(n >= s.nList)
            return r
        },
    }

    //lateCases, [時點, 名稱, 改變, 其後tag資料夾之內容, 是否須不分大小寫之檔案系統]
    let toUpper = (fp) => fs.renameSync(fp, path.join(path.dirname(fp), 'K'))
    let lateCases = [
        ['釋放前之最後一次狀態判定後', '已消失', (fp) => fs.unlinkSync(fp), [], false],
        ['刪除當下', '已消失', null, [], false],
        ['釋放前之最後一次狀態判定後', '改名為只差大小寫之他鍵', toUpper, ['K'], true],
        ['列舉後', '改名為只差大小寫之他鍵', toUpper, ['K'], true],
    ]

    //isCaseFree, 測試資料夾是否為不分大小寫之檔案系統
    let isCaseFree = (fd) => {
        fs.writeFileSync(`${fd}/probe-x`, '', 'utf8')
        return fs.existsSync(`${fd}/PROBE-X`)
    }

    for (let [site, s] of Object.entries(sites)) {
        for (let [when, name, change, left, needCaseFree] of lateCases) {
            it(`${site}: tag於${when}${name}, 發warn而不發release-tag, 該位置之檔不變`, async function() {
                let fd = newCase()
                if (needCaseFree && !isCaseFree(fd)) {
                    this.skip()
                }
                seedAt(fd, s.label, s.time)
                if (site === '收斂步驟') {
                    recordsOf(fd).trigger.set('k', 'old')
                }
                let txt = fs.readFileSync(fpTagOf(fd), 'utf8')
                let r = await lates[when](s, fd, change, () => roundAt(t0, fd, mkWorld(...s.data)))
                assert.deepEqual(eventsOf(r), s.lost)
                assert.deepEqual(r.msLog.warn, [s.event])
                assert.deepEqual([r.endArg.success.add, r.endArg.failed, r.msLog.error], [s.success, [], []])
                assert.equal(stateOf(fd).slice(1), s.end)
                let fdTag = dirsOf(fd).fdTagRemove
                assert.deepEqual(fs.readdirSync(fdTag), left)
                for (let v of left) {
                    assert.equal(fs.readFileSync(`${fdTag}/${v}`, 'utf8'), txt)
                }
            })
        }
    }

    it('釋放多筆者, tag資料夾之列舉次數與只有1筆者相同, 每筆只另查該檔之實際檔名1次', async function() {
        let countOf = async (ids) => {
            let fd = newCase()
            for (let id of ids) {
                seedAt(fd, '101', t0 - tol, id)
            }
            let fdTag = path.resolve(dirsOf(fd).fdTagRemove)
            let nList = 0
            let nReal = 0
            let countReal = (ori) => (p, ...rest) => {
                if (path.dirname(path.resolve(String(p))) === fdTag) {
                    nReal++
                }
                return ori(p, ...rest)
            }
            let r = await hookFs('realpathSync', countReal, () => hookFs('readdirSync', (ori) => (p, ...rest) => {
                if (path.resolve(String(p)) === fdTag) {
                    nList++
                }
                return ori(p, ...rest)
            }, () => roundAt(t0, fd, mkWorld(false, false))), countReal)
            assert.deepEqual([fs.readdirSync(fdTag), r.msLog.warn, r.msLog.error], [[], [], []])
            return [nList, nReal]
        }
        let ids = Array.from({ length: 30 }, (v, i) => `m${i}`)
        let [nList1, nReal1] = await countOf(['m'])
        let [nList30, nReal30] = await countOf(ids)
        assert.deepEqual([nList1, nReal1, nList30, nReal30], [2, 1, 2, 30])
    })

    for (let [site, s] of Object.entries(sites)) {

        it(`${site}: 照常釋放者發release-tag, 不發未釋放之warn`, async function() {
            let fd = newCase()
            seedAt(fd, s.label, s.time)
            //收斂步驟為註記值者先補齊才發restore-record: 紀錄已相同時不發, 故令觸發任務之內容不同
            if (site === '收斂步驟') {
                recordsOf(fd).trigger.set('k', 'old')
            }
            let r = await roundAt(t0, fd, mkWorld(...s.data))
            assert.deepEqual([eventsOf(r), stateOf(fd), r.msLog.warn, r.msLog.error], [s.ok, `0${s.end}`, [], []])
        })

        for (let [name, [change, check]] of Object.entries(changes)) {
            it(`${site}: tag於判定後${name}, 發warn而不發release-tag, 不刪除該位置之檔, 其後之輪對該主鍵無事`, async function() {
                let fd = newCase()
                seedAt(fd, s.label, s.time)
                if (site === '收斂步驟') {
                    recordsOf(fd).trigger.set('k', 'old')
                }
                let world = mkWorld(...s.data)
                let r = await changeAfterRead(fd, s.nRead, change, () => roundAt(t0, fd, world))
                assert.deepEqual(eventsOf(r), s.lost)
                assert.deepEqual(r.msLog.warn.filter((v) => v.event !== 'foreign-tag'), [s.event])
                assert.deepEqual([r.endArg.success.add, r.endArg.failed, r.msLog.error], [s.success, [], []])
                assert.equal(stateOf(fd).slice(1), s.end)
                check(fpTagOf(fd))

                //R2
                let r2 = await roundAt(t0 + tol, fd, world)
                assert.deepEqual([eventsOf(r2), stateOf(fd).slice(1), r2.msLog.error], [[], s.end, []])
                check(fpTagOf(fd))
            })
        }

    }

})
