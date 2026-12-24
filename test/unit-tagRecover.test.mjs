import w from 'wsemi'
import assert from 'assert'
import { runRound } from './tools/runScheduler.mjs'
import { keyCell as id, seed, stateOf, round, failOn, isTagFile, itemOf, itemBreakAfterCompare } from './tools/tagCell.mjs'


//規格對應(R-11 4; 使用端#刪除防抖之任務狀態): 收斂步驟之補寫tag(觸發任務在而主鍵不在最新與既有數據者)之邊界與診斷輸出
//  V1. 防抖容許時間為最小有效值(1毫秒)時仍補寫, 並經防抖釋放而收斂(邊界: 大於0即啟用)
//  V2. 單筆補寫tag失敗: useShowLog為true時以console輸出該錯誤(固定訊息, 不帶主鍵值與路徑), 為false時不輸出
//  V3. 判定主鍵去留時之非預期錯誤: useShowLog為true時以console輸出該錯誤, 為false時不輸出
//  V4. 完整任務仍在者(狀態011): 寫tag後移除完整任務, 發出1則add-tag事件
describe('tagRecover', function() {

    this.timeout(180000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/tagRecover'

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

    //V1
    it('收斂步驟: timeToleranceRemove為最小有效值(1毫秒)時仍補寫tag, 經防抖釋放後收斂為000', async function() {
        let fd = newCase('min-tolerance')
        seed(fd, '001')
        for (let i = 0; i < 3; i++) {
            await round(fd, 'gone', { timeToleranceRemove: 1 })
        }
        assert.strict.equal(stateOf(fd), '000')
    })

    //V4
    it('收斂步驟: 完整任務仍在(觸發任務在、tag無、數據已無該主鍵)者寫tag並移除完整任務, 發出1則add-tag事件', async function() {
        let fd = newCase('actual-exists')
        seed(fd, '011')
        let r = await round(fd, 'gone')
        assert.strict.equal(stateOf(fd), '101')
        assert.strict.deepEqual(r.msLog.info.filter((v) => v.event === 'proc-retake-remove'), [{ event: 'proc-retake-remove', id, from: 'debounce', msg: 'add-tag' }])
        assert.strict.deepEqual(r.msLog.error, [])
    })

    //V2
    for (let useShowLog of [true, false]) {
        it(`收斂步驟: 單筆寫tag失敗,useShowLog為${useShowLog}時${useShowLog ? '以console輸出固定訊息之錯誤' : '不輸出console'}`, async function() {
            let fd = newCase(`console-write-${useShowLog}`)
            seed(fd, '001')
            let restore = failOn('writeFileSync', isTagFile(fd), 'ENOSPC')
            let r = null
            try {
                r = await round(fd, 'gone', { useShowLog })
            }
            finally {
                restore()
            }
            assert.strict.equal(stateOf(fd), '001')
            let errs = r.msLog.error.filter((v) => v.event === 'proc-coreRetake')
            assert.strict.deepEqual(errs.map((v) => [v.id, v.from, v.msg]), [[id, 'debounce', 'failed to write tag file']])
            let logs = textOf(r.msConsole)
            if (useShowLog) {
                assert.strict.deepEqual(logs, ['failed to write tag file'])
            }
            else {
                assert.strict.deepEqual(logs, [])
            }
        })
    }

    //V3
    for (let useShowLog of [true, false]) {
        it(`收斂步驟: 判定主鍵去留時之非預期錯誤(比對後讀取主鍵即拋錯), useShowLog為${useShowLog}時${useShowLog ? '以console輸出該錯誤' : '不輸出console'}`, async function() {
            let fd = newCase(`console-outer-${useShowLog}`)
            seed(fd, '001')
            let { item, onChange } = itemBreakAfterCompare(new Error('mock key'))
            let fun = async() => [itemOf('keep'), item]
            let r = await runRound(fd, { timeToleranceRemove: 60000, funGetNew: fun, funGetCurrent: fun, useShowLog }, { onChange })
            assert.strict.deepEqual(r.msLog.error, [{ event: 'proc-coreRetake', from: 'debounce', msg: 'mock key' }])
            assert.strict.deepEqual(textOf(r.msConsole), useShowLog ? ['mock key'] : [])
        })
    }

})
