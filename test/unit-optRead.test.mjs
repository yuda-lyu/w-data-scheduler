import fs from 'fs'
import w from 'wsemi'
import assert from 'assert'
import WDataScheduler from '../src/WDataScheduler.mjs'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'


//規格對應(R-10, 選項之讀取與檢測; wsemi getOptReader):
//  O1. K3例外之鍵嚴格讀取, 給了而無效即reject(V19格式, 不帶輸入值), 未給(undefined、null)取預設:
//      timeToleranceRemove(非負整數, 數字字串照收; '1h'、小數、負數、Infinity、'0x10'皆拒, 不得靜默變0或超大值)、keyId(非空字串)、
//      fdTagRemove、fdTaskCpActualSrc、fdTaskCpSrc(路徑字串; 非字串與空字串、只含空白、其中一段只含空白、含NUL字元四者各有固定訊息)、funAdd、funModify、funRemove、funAfterStart、funBeforeEnd(函數; 給了而非函數不得視為未給)
//  O2. funGetNew、funGetCurrent為必須, 訊息為V19格式'invalid opt.<名>: must be a function'
//  O3. 全部選項檢測通過後才建立任何資料夾(無效即reject時不建立任何資料夾)
//  O4. 其餘選項(十一個事件名稱、useShowLog)無效取預設; 只讀opt之自有屬性(opt非一般物件時嚴格鍵reject)
//  O5. 啟用刪除防抖(timeToleranceRemove>0)時fdTagRemove無法建立或不是資料夾, 建構即reject固定訊息'invalid fdTagRemove: can not be created or used as a folder'(不帶路徑, 系統錯誤碼設於code); 未啟用時不使用該資料夾, 不檢查
//  O6. JSDoc之opt.keyId預設為'id'(與程式一致)
describe('optRead', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/optRead'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //newCase
    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsCleanFolder(fd)
        return fd
    }

    let item = (id) => ({ id, hash: `h-${id}` })

    //optOf, 建構用設定; calls記錄使用端函數之呼叫
    let optOf = (fd, o = {}) => {
        let calls = []
        let rec = (name, ret = []) => async() => {
            calls.push(name)
            return ret
        }
        let opt = {
            ...dirsOf(fd),
            useShowLog: false,
            funGetNew: rec('getNew', [item('a')]),
            funGetCurrent: rec('getCurrent'),
            funAdd: rec('add', undefined),
            ...o,
        }
        return { opt, calls }
    }

    //reject, 建構須reject, 回傳其錯誤
    let reject = async(opt) => {
        let err = null
        try {
            await WDataScheduler(opt)
        }
        catch (e) {
            err = e
        }
        assert.ok(err !== null, 'WDataScheduler must reject')
        return err
    }

    //noFolders, 三個資料夾皆未建立
    let noFolders = (fd) => {
        let d = dirsOf(fd)
        assert.strict.deepEqual([d.fdTagRemove, d.fdTaskCpActualSrc, d.fdTaskCpSrc].map((v) => fs.existsSync(v)), [false, false, false])
    }

    //valueDesc, 測試標題用之值描述
    let valueDesc = (v) => {
        if (typeof v === 'number') {
            return String(v)
        }
        if (typeof v === 'string') {
            return JSON.stringify(v)
        }
        return Array.isArray(v) ? '[]' : (v !== null && typeof v === 'object' ? '{}' : String(v))
    }

    //O1, timeToleranceRemove
    for (let bad of ['1h', 3600000.5, -1, Infinity, -Infinity, NaN, '0x10', '-1', '1.5', '', ' ', 'abc', true, false, [], [5], {}, 1e21, 2 ** 70]) {
        it(`timeToleranceRemove=${valueDesc(bad)}: 建構即reject固定訊息, 不建立任何資料夾`, async function() {
            let fd = newCase(`ttr-${String(bad).replace(/[^0-9a-z]/gi, '_')}-${typeof bad}-${Array.isArray(bad)}`)
            let s = optOf(fd, { timeToleranceRemove: bad })
            let err = await reject(s.opt)
            assert.strict.equal(err.message, 'invalid opt.timeToleranceRemove: must be a non-negative integer')
            assert.strict.deepEqual(s.calls, [])
            noFolders(fd)
        })
    }

    //O1, 回呼
    let nonFunctions = [1, 'x', {}, [], true, false, 0, '', class {}.prototype, Symbol('s')]
    for (let key of ['funAdd', 'funModify', 'funRemove', 'funAfterStart', 'funBeforeEnd']) {
        for (let bad of nonFunctions) {
            it(`${key}=${typeof bad === 'symbol' ? 'symbol' : valueDesc(bad)}: 給了而非函數, 建構即reject, 不得視為未給`, async function() {
                let fd = newCase(`fun-${key}-${typeof bad}-${String(typeof bad === 'symbol' ? 's' : JSON.stringify(bad)).replace(/[^0-9a-z]/gi, '_')}`)
                let s = optOf(fd, { [key]: bad })
                let err = await reject(s.opt)
                assert.strict.equal(err.message, `invalid opt.${key}: must be a function`)
                assert.strict.deepEqual(s.calls, [])
                noFolders(fd)
            })
        }

        for (let def of [undefined, null]) {
            it(`${key}=${String(def)}: 視為未給(各筆視為成功), 本輪照常`, async function() {
                let fd = newCase(`fun-${key}-ok-${String(def)}`)
                let s = optOf(fd, { [key]: def, funAdd: undefined })
                let r = await runRound(fd, s.opt)
                assert.strict.deepEqual(r.endArg.success.add, ['a'])
                assert.strict.deepEqual(r.endArg.failed, [])
            })
        }
    }

    //O2
    for (let key of ['funGetNew', 'funGetCurrent']) {
        for (let bad of [undefined, null, 1, 'x', {}, []]) {
            it(`${key}=${valueDesc(bad)}: 必須為函數, 訊息為V19格式`, async function() {
                let fd = newCase(`req-${key}-${typeof bad}-${String(bad)}`)
                let s = optOf(fd, { [key]: bad })
                let err = await reject(s.opt)
                assert.strict.equal(err.message, `invalid opt.${key}: must be a function`)
                noFolders(fd)
            })
        }
    }

    //O1, keyId與三個資料夾
    for (let bad of [123, [], ' ', '', {}, true, 0, '\t \n']) {
        it(`keyId=${valueDesc(bad)}: 建構即reject, 不得靜默改用預設'id'`, async function() {
            let fd = newCase(`keyId-${typeof bad}-${String(JSON.stringify(bad)).replace(/[^0-9a-z]/gi, '_')}`)
            let s = optOf(fd, { keyId: bad })
            let err = await reject(s.opt)
            assert.strict.equal(err.message, 'invalid opt.keyId: must be a non-empty string')
            assert.strict.deepEqual(s.calls, [])
            noFolders(fd)
        })
    }

    it(`keyId未給(undefined、null): 預設'id'`, async function() {
        for (let v of [undefined, null]) {
            let fd = newCase(`keyId-def-${String(v)}`)
            let s = optOf(fd, { keyId: v })
            let r = await runRound(fd, s.opt)
            assert.strict.deepEqual(r.endArg.success.add, ['a'])
        }
    })

    it('keyId為有效字串: 以該欄位比對', async function() {
        let fd = newCase('keyId-custom')
        let r = await runRound(fd, {
            keyId: 'sn',
            funGetNew: async() => [{ sn: 'x1', hash: 'h' }],
            funGetCurrent: async() => [],
        })
        assert.strict.deepEqual(r.endArg.success.add, ['x1'])
    })

    for (let key of ['fdTagRemove', 'fdTaskCpActualSrc', 'fdTaskCpSrc']) {
        for (let [bad, reason] of [
            ...[123, [], '', {}, true, 0].map((v) => [v, 'must be a non-empty string']),
            ...[' ', '\t', '\u3000'].map((v) => [v, 'must be a non-blank string']),
            ...['./ ', 'a/ /b', 'a\\\t'].map((v) => [v, 'must not contain a blank path segment']),
        ]) {
            it(`${key}=${valueDesc(bad)}: 建構即reject(${reason}), 不得靜默改用預設資料夾`, async function() {
                let fd = newCase(`${key}-${typeof bad}-${String(JSON.stringify(bad)).replace(/[^0-9a-z]/gi, '_')}`)
                let s = optOf(fd, { [key]: bad })
                let dirs = ['./_tagRemove', './_taskCpActualSrc', './_taskCpSrc']
                let before = dirs.map((v) => fs.existsSync(v))
                let err = await reject(s.opt)
                try {
                    assert.strict.equal(err.message, `invalid opt.${key}: ${reason}`)
                    assert.strict.deepEqual(dirs.map((v) => fs.existsSync(v)), before, 'no default folder created in the working directory')
                    assert.strict.deepEqual(s.calls, [])
                }
                finally {
                    dirs.forEach((v, i) => {
                        if (!before[i] && fs.existsSync(v)) {
                            w.fsDeleteFolder(v)
                        }
                    })
                }
            })
        }

        it(`${key}含NUL字元: 建構即reject, 不帶路徑`, async function() {
            let fd = newCase(`${key}-nul`)
            let s = optOf(fd, { [key]: `${fd}/a\u0000b`, timeToleranceRemove: 60000 })
            let err = await reject(s.opt)
            assert.strict.equal(err.message, `invalid opt.${key}: must not contain a NUL character`)
        })
    }

    //O3, 多個選項無效時亦不建立任何資料夾(檢測全部通過後才建立)
    it('其他選項無效: 即使三個資料夾路徑本身有效亦不建立任何資料夾', async function() {
        let fd = newCase('nofolder')
        let s = optOf(fd, { timeToleranceRemove: 60000, funRemove: 'x' })
        let err = await reject(s.opt)
        assert.strict.equal(err.message, 'invalid opt.funRemove: must be a function')
        noFolders(fd)
    })

    //O4, opt非一般物件
    it('opt為陣列、類別實例、已撤銷之Proxy: 嚴格鍵reject(invalid opt: must be a readable object)', async function() {
        class Opt {
            constructor() {
                this.funGetNew = async() => []
                this.funGetCurrent = async() => []
            }
        }
        let p = Proxy.revocable({}, {})
        p.revoke()
        for (let o of [[], new Opt(), p.proxy, () => {}]) {
            let err = await reject(o)
            assert.strict.equal(err.message, 'invalid opt: must be a readable object')
        }
    })

    it('opt未給或為null: funGetNew為必須', async function() {
        for (let o of [undefined, null]) {
            let err = await reject(o)
            assert.strict.equal(err.message, 'invalid opt.funGetNew: must be a function')
        }
    })

    //O4, 每鍵只讀一次
    it('每個選項鍵之存取器只被呼叫1次', async function() {
        let fd = newCase('once')
        let s = optOf(fd, {})
        let counts = {}
        let opt = {}
        let keys = [
            'keyId', 'fdTagRemove', 'fdTaskCpActualSrc', 'fdTaskCpSrc', 'timeToleranceRemove', 'funGetNew', 'funGetCurrent', 'funAdd', 'funModify', 'funRemove', 'funAfterStart', 'funBeforeEnd',
            'srLog', 'useShowLog', 'eventNameProcCallfunGetNew', 'eventNameProcCallfunGetCurrent', 'eventNameProcCompare', 'eventNameProcAddCallfunAdd', 'eventNameProcDiffCallfunModify',
            'eventNameProcRemoveCallfunRemove', 'eventNameProcCallfunAfterStart', 'eventNameProcCallfunBeforeEnd', 'eventNameProcCoreDetect', 'eventNameProcRetakeRemove', 'eventNameProcCoreRetake',
        ]
        for (let k of keys) {
            counts[k] = 0
            Object.defineProperty(opt, k, {
                enumerable: true,
                get() {
                    counts[k]++
                    return s.opt[k]
                },
            })
        }
        let pm = w.genPm()
        let ev = await WDataScheduler(opt)
        ev.on('end', () => pm.resolve())
        await pm
        assert.strict.deepEqual(Object.keys(counts).filter((k) => counts[k] !== 1), [])
    })

    //O4, 其餘選項無效取預設
    for (let bad of [123, '', {}, [], true]) {
        it(`事件名稱=${valueDesc(bad)}: 取預設事件名稱`, async function() {
            let fd = newCase(`event-${typeof bad}-${String(JSON.stringify(bad)).replace(/[^0-9a-z]/gi, '_')}`)
            let s = optOf(fd, {
                eventNameProcCallfunGetNew: bad,
                eventNameProcCallfunGetCurrent: bad,
                eventNameProcCompare: bad,
                eventNameProcAddCallfunAdd: bad,
                eventNameProcCoreDetect: bad,
                eventNameProcCoreRetake: bad,
            })
            let r = await runRound(fd, s.opt)
            let events = new Set(r.msChange.map((v) => v.event))
            for (let e of ['proc-callfun-getNew', 'proc-callfun-getCurrent', 'proc-compare', 'proc-add-callfun-add']) {
                assert.ok(events.has(e), e)
            }
        })
    }

    //O4, opt.debug=true時(getOptReader之警告出口opt.funLog), 寬鬆鍵無效取預設之說明文字(固定詞彙, 不含輸入值)
    it('opt.debug=true: 事件名稱與useShowLog無效取預設時, 警告其說明與預設值描述(不含輸入值)', async function() {
        let fd = newCase('debug-warn')
        let defs = {
            eventNameProcCallfunGetNew: 'proc-callfun-getNew',
            eventNameProcCallfunGetCurrent: 'proc-callfun-getCurrent',
            eventNameProcCompare: 'proc-compare',
            eventNameProcAddCallfunAdd: 'proc-add-callfun-add',
            eventNameProcDiffCallfunModify: 'proc-diff-callfun-modify',
            eventNameProcRemoveCallfunRemove: 'proc-remove-callfun-remove',
            eventNameProcCallfunAfterStart: 'proc-callfun-afterStart',
            eventNameProcCallfunBeforeEnd: 'proc-callfun-beforeEnd',
            eventNameProcCoreDetect: 'proc-coreDetect',
            eventNameProcRetakeRemove: 'proc-retake-remove',
            eventNameProcCoreRetake: 'proc-coreRetake',
        }
        let msgs = []
        let o = { debug: true, funLog: (msg, info) => msgs.push([info.key, msg]), useShowLog: 'secret-value' }
        for (let k of Object.keys(defs)) {
            o[k] = 123456
        }
        let s = optOf(fd, o)
        await runRound(fd, s.opt)
        let tag = '[w-data-scheduler WDataScheduler]'
        let expected = Object.keys(defs).map((k) => [k, `${tag} invalid opt.${k}: must be a non-empty string, using default '${defs[k]}'`])
        expected.push(['useShowLog', `${tag} invalid opt.useShowLog: must be a boolean, using default true`])
        let got = msgs.filter((v) => v[1].startsWith(tag))
        assert.strict.deepEqual(got.sort((a, b) => (a[0] < b[0] ? -1 : 1)), expected.sort((a, b) => (a[0] < b[0] ? -1 : 1)))
        assert.ok(!got.some((v) => v[1].includes('123456') || v[1].includes('secret-value')), 'no input value in the warnings')
    })

    it('事件名稱為有效字串: 照用', async function() {
        let fd = newCase('event-custom')
        let s = optOf(fd, { eventNameProcCompare: 'my-compare' })
        let r = await runRound(fd, s.opt)
        assert.ok(r.msChange.some((v) => v.event === 'my-compare'))
        assert.ok(!r.msChange.some((v) => v.event === 'proc-compare'))
    })

    for (let bad of ['yes', 1, 0, null, {}, 'false']) {
        it(`useShowLog=${valueDesc(bad)}: 非布林取預設true(錯誤輸出至console)`, async function() {
            let fd = newCase(`showlog-${typeof bad}-${String(JSON.stringify(bad)).replace(/[^0-9a-z]/gi, '_')}`)
            let funGetNew = async() => {
                throw new Error('boom')
            }
            let s = optOf(fd, { useShowLog: bad, funGetNew })
            let msConsole = []
            let ori = console.log
            console.log = (...args) => {
                msConsole.push(args)
            }
            try {
                let pm = w.genPm()
                let ev = await WDataScheduler(s.opt)
                ev.on('end', () => pm.resolve())
                await pm
            }
            finally {
                console.log = ori
            }
            assert.ok(msConsole.length > 0, 'console output when useShowLog is not a boolean')
        })
    }

    it('useShowLog=false: 不輸出至console', async function() {
        let fd = newCase('showlog-off')
        let funGetNew = async() => {
            throw new Error('boom')
        }
        let s = optOf(fd, { useShowLog: false, funGetNew })
        let msConsole = []
        let ori = console.log
        console.log = (...args) => {
            msConsole.push(args)
        }
        try {
            let pm = w.genPm()
            let ev = await WDataScheduler(s.opt)
            ev.on('end', () => pm.resolve())
            await pm
        }
        finally {
            console.log = ori
        }
        assert.strict.deepEqual(msConsole, [])
    })

    //O5, tag資料夾
    it('啟用刪除防抖且fdTagRemove位置已是檔案: 建構即reject固定訊息, 不帶路徑, 不進行偵測', async function() {
        let fd = newCase('tagfolder-file')
        fs.writeFileSync(`${fd}/secretPath`, 'x', 'utf8')
        let s = optOf(fd, { fdTagRemove: `${fd}/secretPath`, timeToleranceRemove: 60000 })
        let err = await reject(s.opt)
        assert.strict.equal(err.message, 'invalid fdTagRemove: can not be created or used as a folder')
        assert.ok(!String(err.stack).includes('secretPath'), 'no path in the error')
        assert.strict.deepEqual(s.calls, [])
        assert.strict.equal(fs.readFileSync(`${fd}/secretPath`, 'utf8'), 'x')
    })

    it('啟用刪除防抖且fdTagRemove之上層是檔案: 建構即reject, 系統錯誤碼設於code', async function() {
        let fd = newCase('tagfolder-parent')
        fs.writeFileSync(`${fd}/busy`, 'x', 'utf8')
        let s = optOf(fd, { fdTagRemove: `${fd}/busy/sub`, timeToleranceRemove: 60000 })
        let err = await reject(s.opt)
        assert.strict.equal(err.message, 'invalid fdTagRemove: can not be created or used as a folder')
        assert.ok(/^E[A-Z]+$/.test(err.code), `system error code: ${err.code}`)
        assert.ok(!err.message.includes('busy'), 'no path in the error')
        assert.strict.deepEqual(s.calls, [])
    })

    it('未啟用刪除防抖: fdTagRemove不使用, 位置為檔案亦不檢查', async function() {
        let fd = newCase('tagfolder-off')
        fs.writeFileSync(`${fd}/secretPath`, 'x', 'utf8')
        let s = optOf(fd, { fdTagRemove: `${fd}/secretPath` })
        let r = await runRound(fd, s.opt)
        assert.strict.deepEqual(r.endArg.success.add, ['a'])
        assert.strict.equal(fs.readFileSync(`${fd}/secretPath`, 'utf8'), 'x')
    })

    it('啟用刪除防抖且fdTagRemove尚不存在: 建構時建立', async function() {
        let fd = newCase('tagfolder-new')
        let s = optOf(fd, { timeToleranceRemove: 60000 })
        await runRound(fd, s.opt)
        assert.ok(fs.statSync(dirsOf(fd).fdTagRemove).isDirectory())
    })

    //O6, JSDoc與程式之預設一致
    it(`JSDoc之opt.keyId預設為'id'`, function() {
        let src = fs.readFileSync('./src/WDataScheduler.mjs', 'utf8')
        assert.ok(src.includes(`@param {String} [opt.keyId='id']`), 'JSDoc default keyId')
        assert.ok(!src.includes(`[opt.keyId='keyId']`), 'old JSDoc default removed')
    })

    //O1, timeToleranceRemove之有效值(各案走兩輪完整流程)
    //極小之容忍時間(1ms,1s)者, 主階段結束後之同輪補掃即可能釋放tag, 此處只斷言接受(不reject)且該筆刪除成功, 不斷言tag之去留
    for (let ok of [1, '1', 1e3, '1e3']) {
        it(`timeToleranceRemove=${valueDesc(ok)}: 有效(不reject), 刪除項照常處理`, async function() {
            let fd = newCase(`ttr-small-${String(ok).replace(/[^0-9a-z]/gi, '_')}-${typeof ok}`)
            let base = { timeToleranceRemove: ok }
            await runRound(fd, { ...base, funGetNew: async() => [item('keep'), item('k')], funGetCurrent: async() => [] })
            let r = await runRound(fd, { ...base, funGetNew: async() => [item('keep')], funGetCurrent: async() => [item('keep'), item('k')] })
            assert.strict.deepEqual(r.endArg.success.remove, ['k'])
        })
    }

    for (let ok of [60000, '60000', '6e4', 3600000]) {
        it(`timeToleranceRemove=${valueDesc(ok)}: 有效, 啟用刪除防抖(刪除項寫入tag)`, async function() {
            let fd = newCase(`ttr-ok-${String(ok).replace(/[^0-9a-z]/gi, '_')}-${typeof ok}`)
            //先前輪次: 'k'於最新與既有數據皆有, 建立紀錄; 本輪'k'自最新數據消失
            let base = { timeToleranceRemove: ok }
            await runRound(fd, { ...base, funGetNew: async() => [item('keep'), item('k')], funGetCurrent: async() => [] })
            let r = await runRound(fd, { ...base, funGetNew: async() => [item('keep')], funGetCurrent: async() => [item('keep'), item('k')] })
            assert.ok(fs.existsSync(`${dirsOf(fd).fdTagRemove}/k`), 'tag file written')
            assert.ok(r.msChange.some((v) => v.event === 'proc-remove-callfun-remove' && v.msg === 'add-tag'))
            assert.strict.deepEqual(r.endArg.success.remove, ['k'])
        })
    }

    for (let def of [undefined, null, 0, '0']) {
        it(`timeToleranceRemove=${valueDesc(def)}: 不啟用刪除防抖(不建立tag資料夾, 不寫tag)`, async function() {
            let fd = newCase(`ttr-off-${String(def)}-${typeof def}`)
            let base = { timeToleranceRemove: def }
            await runRound(fd, { ...base, funGetNew: async() => [item('keep'), item('k')], funGetCurrent: async() => [] })
            let r = await runRound(fd, { ...base, funGetNew: async() => [item('keep')], funGetCurrent: async() => [item('keep'), item('k')] })
            assert.strict.equal(fs.existsSync(dirsOf(fd).fdTagRemove), false)
            assert.strict.deepEqual(r.endArg.success.remove, ['k'])
            assert.strict.equal(recordsOf(fd).trigger.get('k'), '')
        })
    }

})
