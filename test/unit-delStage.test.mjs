import fs from 'fs'
import get from 'lodash-es/get.js'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { keyCell as id, seed, stateOf, dataOf, round, failOn, isTagFile, isActualRecord } from './tools/tagCell.mjs'


//規格對應(R-04, R-11; 使用端#刪除防抖): 刪除階段之任務狀態更新與診斷輸出, 變異驗證所補
//  D1. 未啟用防抖(timeToleranceRemove未給或為0): 先移除觸發任務之紀錄後移除完整任務之紀錄, 不寫tag; 移除完整任務失敗者該項失敗, 完整任務仍在而下輪再試
//  D3. 啟用防抖, 移除完整任務失敗: 回復所刪之tag為該主鍵本次新建者, 不受funRemove改動所收數據之主鍵影響(R-03 9)
//  D2. 啟用防抖, 移除完整任務失敗且回復(刪除本次新建之tag)亦失敗: 原錯誤另記1筆error紀錄(事件名為刪除階段之事件、帶主鍵); useShowLog為true時以console輸出原錯誤(移除完整任務之錯誤), 為false時不輸出
describe('delStage', function() {

    this.timeout(180000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/delStage'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //newCase
    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    //textOf, console.log之各次引數轉為文字
    let textOf = (msConsole) => {
        return msConsole.map((args) => {
            return args.map((v) => {
                return v instanceof Error ? v.message : String(v)
            }).join(' ')
        })
    }

    //D1
    it('刪除階段未啟用防抖: 完整任務與觸發任務之紀錄皆移除, 不寫tag', async function() {
        let fd = newCase('plain')
        seed(fd, '011')
        let r = await runRound(fd, { ...dataOf('del'), funAdd: async() => {}, funModify: async() => {}, funRemove: async() => {} })
        assert.strict.deepEqual(r.endArg.success.remove, [id])
        assert.strict.deepEqual(r.endArg.failed, [])
        let rec = recordsOf(fd)
        assert.strict.equal(rec.actual.get(id), '')
        assert.strict.equal(rec.trigger.get(id), '')
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
    })

    it('刪除階段未啟用防抖而移除完整任務失敗: 觸發任務已移除, 該項失敗; 下輪再試而兩紀錄皆移除', async function() {
        let fd = newCase('plainFail')
        seed(fd, '011')
        let opt = { ...dataOf('del'), funRemove: async() => {} }
        let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
        let r = null
        try {
            r = await runRound(fd, opt)
        }
        finally {
            restore()
        }
        let recs = () => {
            let rec = recordsOf(fd)
            return [rec.actual.get(id) !== '', rec.trigger.get(id) !== '']
        }
        assert.strict.deepEqual([r.endArg.success.remove, r.endArg.failed.map((v) => v.msg), recs()], [[], ['failed to update task state'], [true, false]])
        r = await runRound(fd, opt)
        assert.strict.deepEqual([r.endArg.success.remove, r.endArg.failed, recs()], [[id], [], [false, false]])
    })

    //D3
    it('刪除階段移除完整任務失敗而funRemove改動所收數據之主鍵: 仍刪除本次新建之tag, 狀態回到該項處理前', async function() {
        let fd = newCase('rollbackKey')
        seed(fd, '011')
        let restore = failOn('renameSync', isActualRecord(fd), 'ENOSPC')
        let r = null
        try {
            r = await round(fd, 'del', {
                funRemove: async (v) => {
                    v.id = 'x'
                },
            })
        }
        finally {
            restore()
        }
        assert.strict.deepEqual(r.endArg.failed, [{ id, mode: 'remove', event: 'proc-remove-callfun-remove', msg: 'failed to update task state' }])
        assert.strict.deepEqual(fs.readdirSync(dirsOf(fd).fdTagRemove), [])
        assert.strict.equal(stateOf(fd), '011')
    })

    //D2
    for (let useShowLog of [true, false]) {
        it(`刪除階段移除完整任務與回復皆失敗: useShowLog為${useShowLog}時${useShowLog ? '以console輸出原錯誤(移除完整任務之錯誤)' : '不輸出console'}`, async function() {
            let fd = newCase(`both-${useShowLog}`)
            seed(fd, '011')
            let restores = [failOn('renameSync', isActualRecord(fd), 'ENOSPC'), failOn('unlinkSync', isTagFile(fd), 'EIO')]
            let r = null
            try {
                r = await round(fd, 'del', { useShowLog })
            }
            finally {
                for (let restore of restores) {
                    restore()
                }
            }
            //移除完整任務之原錯誤另記1筆error紀錄, 帶本階段事件名與主鍵(不論useShowLog)
            let recs = r.msLog.error.filter((v) => get(v, 'msg') === 'failed to write task record')
            assert.strict.equal(recs.length, 1, JSON.stringify(r.msLog.error))
            assert.strict.equal(recs[0].event, 'proc-remove-callfun-remove', JSON.stringify(recs[0]))
            assert.strict.equal(recs[0].id, id, JSON.stringify(recs[0]))
            let logs = textOf(r.msConsole)
            if (useShowLog) {
                assert.strict.equal(logs.filter((s) => s === 'failed to write task record').length, 1, JSON.stringify(logs))
            }
            else {
                assert.strict.deepEqual(logs, [])
            }
        })
    }

})
