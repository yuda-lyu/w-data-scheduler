import fs from 'fs'
import w from 'wsemi'
import assert from 'assert/strict'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { tagOld, timeToleranceCell } from './tools/tagCell.mjs'


//規格對應(R-05 5, 事件與紀錄內主鍵值所在之欄位):
//  K1. 一般之keyId: 主鍵值在以keyId為名之欄位
//  K2. keyId為'type'、'event'、'msg'、'from'者(帶主鍵之事件之固定欄位): 主鍵值改放欄位id, 事件之固定欄位維持原義, 事件序列與以'id'為主鍵者逐筆相同
//  K3. keyId為'code'、'httpStatus'者: 主鍵值在該欄位, 不被錯誤之同名欄位覆蓋, 另一欄位照帶(見unit-errCode)
describe('keyField', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/keyField'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //run, 以同一組情境執行一輪, 使每一種帶主鍵之事件皆發出: 逐項處理各階段之成功與失敗、取消待刪、收斂步驟、補掃與其失敗
    let run = async (keyId) => {
        let fd = `${fdBase}/${keyId}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(dirsOf(fd).fdTagRemove)
        let item = (id, ver = 1) => ({ [keyId]: id, ver })
        let tag = (id, txt = tagOld) => fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/${id}`, txt, 'utf8')
        let rec = recordsOf(fd)

        //expired: 補掃釋放; bad: 補掃失敗; lost: 收斂步驟寫tag; back: 取消待刪後新增
        for (let id of ['expired', 'lost', 'back', 'del1', 'del2']) {
            rec.trigger.set(id, 'h')
        }
        for (let id of ['lost', 'del1', 'del2']) {
            rec.actual.set(id, 'h')
        }
        tag('expired')
        tag('back')
        tag('bad', '{')

        let boomOn = (id0) => async (v) => {
            if (v[keyId] === id0) {
                throw Object.assign(new Error('boom'), { code: 'ENOSPC' })
            }
        }
        return runRound(fd, {
            keyId,
            timeToleranceRemove: timeToleranceCell,
            funGetNew: async () => [item('same'), item('back'), item('add1'), item('add2'), item('mod1', 2), item('mod2', 2)],
            funGetCurrent: async () => [item('same'), item('del1'), item('del2'), item('mod1'), item('mod2')],
            funRemove: boomOn('del2'),
            funAdd: boomOn('add2'),
            funModify: boomOn('mod2'),
        })
    }

    //getBase, 以'id'為主鍵之結果, 只執行1次
    let base = null
    let getBase = async () => {
        base = base || await run('id')
        return base
    }

    it('所用情境涵蓋帶主鍵之各種事件', async function() {
        let base = await getBase()
        let kinds = new Set(base.msChange.filter((v) => 'id' in v).map((v) => `${v.event} ${v.type} ${v.msg}`))
        assert.deepEqual([...kinds].sort(), [
            'proc-add-callfun-add error boom',
            'proc-add-callfun-add info done',
            'proc-add-callfun-add info release-tag',
            'proc-add-callfun-add info start...',
            'proc-coreRetake error invalid json in tag file',
            'proc-diff-callfun-modify error boom',
            'proc-diff-callfun-modify info done',
            'proc-diff-callfun-modify info start...',
            'proc-remove-callfun-remove error boom',
            'proc-remove-callfun-remove info add-tag',
            'proc-remove-callfun-remove info start...',
            'proc-retake-remove info add-tag',
            'proc-retake-remove info done',
            'proc-retake-remove info release-tag',
        ])
    })

    //K2
    for (let keyId of ['type', 'event', 'msg', 'from']) {
        it(`keyId為'${keyId}': 事件之固定欄位不被主鍵值覆蓋, 主鍵值在欄位id, 事件、紀錄與結果同以'id'為主鍵者`, async function() {
            let base = await getBase()
            let r = await run(keyId)
            assert.deepEqual(r.msChange, base.msChange)
            assert.deepEqual(r.msLog, base.msLog)
            assert.deepEqual(r.endArg, base.endArg)
        })
    }

    //K1, K3
    for (let keyId of ['sn', 'name', 'num', 'items', 'code', 'httpStatus']) {
        it(`keyId為'${keyId}': 主鍵值在欄位${keyId}, 不另帶欄位id`, async function() {
            let base = await getBase()
            let r = await run(keyId)
            let conv = (v) => {
                if (!('id' in v)) {
                    return v
                }
                let { id, ...o } = v
                return { ...o, [keyId]: id }
            }
            assert.deepEqual(r.msChange, base.msChange.map(conv))
            assert.deepEqual(r.endArg, base.endArg)
        })
    }

})
