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

    //sites, 三個釋放處: 該站點之判定為本輪第幾次讀取該tag檔(nRead)、起點('TAS')、tag之時間、數據之有無、照常釋放時之事件、未釋放時之事件(warn之所在)、終點之兩紀錄
    let sites = {
        '補掃': {
            nRead: 2, //第1次為收斂步驟之判定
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
