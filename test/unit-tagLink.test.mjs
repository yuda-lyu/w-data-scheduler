import fs from 'fs'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf } from './tools/runScheduler.mjs'
import { stateOf, ageTag, round, brief } from './tools/tagCell.mjs'
import { withLinks } from './tools/mockEnv.mjs'


//規格對應(R-02, 資料夾為目錄連結):
//  L1. fdTagRemove可為連到資料夾之連結: tag寫於連結目標, 到期後照常釋放, 無error事件, 連結與目標之其他內容不變
//  L2. tag資料夾於輪內變成無法列舉: 補掃記一則無主鍵之error事件(固定訊息'failed to read tag folder', 系統錯誤碼設於code), 主階段之結果不變, 照常發出end
//  L3. 兩個紀錄資料夾可為連到資料夾之連結
describe('tagLink', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/tagLink'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        w.fsCreateFolder(fd)
        return fd
    }

    //cycle, 新增、刪除(寫tag)、到期釋放之三輪, 回傳各輪後之狀態與全部error事件之訊息
    let cycle = async (fd) => {
        let states = []
        let errors = []
        for (let mode of ['add', 'del', 'gone']) {
            if (mode === 'gone') {
                ageTag(fd)
            }
            let r = await round(fd, mode)
            errors.push(...brief(r).errors)
            assert.strict.deepEqual(r.endArg.failed, [])
            states.push(stateOf(fd))
        }
        return { states, errors }
    }

    let keys = ['fdTagRemove', 'fdTaskCpActualSrc', 'fdTaskCpSrc']
    for (let key of keys) {
        it(`${key}為連到資料夾之連結: 新增、刪除、到期釋放之狀態與一般資料夾相同, 無error事件, 連結與目標之其他內容不變`, async function() {
            let fd = newCase(key)
            let fpLink = dirsOf(fd)[key]
            let fdTarget = `${fd}/target`
            await withLinks([[fpLink, fdTarget]], async () => {
                assert.strict.deepEqual(await cycle(fd), { states: ['011', '101', '000'], errors: [] })
                assert.ok(fs.lstatSync(fpLink).isSymbolicLink(), 'the link is kept')
                //tag或紀錄寫於連結目標, 釋放後tag資料夾只餘原有之子資料夾
                assert.strict.deepEqual(fs.readdirSync(fdTarget).sort(), key === 'fdTagRemove' ? ['sub'] : ['fpHash.json', 'sub'])
            })
        })
    }

    it('fdTagRemove為連結: 刪除階段之tag檔位於連結目標內', async function() {
        let fd = newCase('where')
        let fdTarget = `${fd}/target`
        await withLinks([[dirsOf(fd).fdTagRemove, fdTarget]], async () => {
            await round(fd, 'add')
            await round(fd, 'del')
            assert.strict.deepEqual(fs.readdirSync(fdTarget).sort(), ['k', 'sub'])
        })
    })

    it('連結目標於funBeforeEnd內被移走: 補掃記一則無主鍵之固定訊息加code, 主階段照常, 仍發出end', async function() {
        let fd = newCase('moved')
        let fdTarget = `${fd}/target`
        let fdMoved = `${fd}/moved`
        await withLinks([[dirsOf(fd).fdTagRemove, fdTarget, fdMoved]], async () => {
            let r = await round(fd, 'add', { funBeforeEnd: async () => fs.renameSync(fdTarget, fdMoved) })
            assert.strict.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', code: 'ENOENT', msg: 'failed to read tag folder' }])
            assert.strict.deepEqual(r.msChange.filter((v) => v.type === 'error'), [{ type: 'error', event: 'proc-coreRetake', code: 'ENOENT', msg: 'failed to read tag folder' }])
            assert.strict.deepEqual(r.endArg, { success: { add: ['k'], modify: [], remove: [] }, failed: [], msgCancel: '', compare: { numRemove: 0, numAdd: 1, numModify: 0, numSame: 1 } })
        })
    })

})
