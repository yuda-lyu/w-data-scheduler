import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import assert from 'assert'
import { dirsOf, recordsOf, runRound } from './tools/runScheduler.mjs'
import { pending } from './tools/tagCell.mjs'


//規格對應(R-09, 刪除tag之檔名檢查; 啟用刪除防抖timeToleranceRemove>0時主鍵值用作tag檔名):
//  N1. 主鍵值不可作為單一檔名(wsemi isFileName傳win32Strict, 依執行平台: 各平台拒'/'、反斜線、'.'、'..'、NUL; Windows另拒冒號、< > " | ? *與控制字元, 以及尾端為點或空白者與保留裝置名〔含加副檔名者如'nul.txt'〕)者不等待: 新增與刪除照常成功, 刪除時兩紀錄當輪即移除並發warn事件(不帶主鍵值於訊息), 各狀態之處置見unit-noWait
//  N2. 不合之項不寫不刪任何tag檔(含跳出tag資料夾之路徑與NTFS資料流之寫法)
//  N3. 不合之項與合法項同輪處理, 互不影響; 合法項照常等待
//  N4. 未啟用刪除防抖時不檢查主鍵值; 變更(modify)不使用tag, 不檢查
//  N5. 組得之路徑須嚴格位於fdTagRemove內(wsemi isPathInside); 資料夾於呼叫當時即轉為絕對路徑(R-10 7), 故只給磁碟代號者為該磁碟之目前資料夾, 照常等待刪除與釋放
//  N6. 補掃遇不合之tag檔名記錄error事件(同固定詞彙)並保留, 其餘tag照常處理
//  N7. tag與紀錄之操作一律用呼叫使用端函數前取得之主鍵值(即受檢查之值); 函數改動所收數據之主鍵者, 該項仍以原主鍵值處理, 不影響其他主鍵, 亦不寫刪tag資料夾外之檔
//平台以注入驗: 暫換process.platform(wsemi isFileName於每次呼叫時讀取)
describe('tagName', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/tagName'

    //tolerance, 刪除任務之防抖時長(ms), 取足夠長使補掃不會誤釋放本輪新增之tag
    let tolerance = 60 * 1000

    let msgNoWait = 'key value can not be used as a tag file name, removed without waiting'
    let msgName = 'invalid key value for tag file'
    let evRemove = 'proc-remove-callfun-remove'
    let evRetake = 'proc-coreRetake'

    //badBasic, 各平台皆不合
    let badBasic = ['a/b', 'a\\b', '.', '..', '../x', 'x\u0000y']

    //badWin, 僅Windows規則不合
    let badWin = ['a<b', 'a>b', 'a"b', 'a|b', 'a?b', 'a*b', 'a:b', 'a\tb', 'a\u0001b', 'a\u001fb']

    //badWinName, 僅Windows規則不合之保留裝置名與尾端點或空白者; Node可照字面建立而其他程式開不了或刪不掉, 故不用於注入linux而會寫檔之案(不在Windows主機建出此類檔)
    let badWinName = ['CON', 'nul', 'Com1', 'nul.txt', 'x.', 'x ']

    //good, 合法主鍵值(含空白、'..'起首之一般名稱、數字); 不含尾端點或空白者與保留裝置名(Node照字面建立, 測試夾具不建立此類檔)
    let good = ['ok', 'a b', '..a', 'a.b', 'a&b', 'a\'b', 'a#b', 'a%2Fb', '中文', 'a\u007fb', 123]

    //hostIsWin, 實際執行主機是否為Windows(須於注入前取得)
    let hostIsWin = process.platform === 'win32'

    //withPlatform, 注入執行平台, 結束後還原
    let withPlatform = async (p, fun) => {
        let d = Object.getOwnPropertyDescriptor(process, 'platform')
        Object.defineProperty(process, 'platform', { ...d, value: p })
        try {
            return await fun()
        }
        finally {
            Object.defineProperty(process, 'platform', d)
        }
    }

    //item
    let item = (id, ver = 'v1') => {
        return { id, hash: `h-${String(id)}-${ver}` }
    }

    //lsTag, tag資料夾第1層之名稱(排序)
    let lsTag = (fd) => {
        let { fdTagRemove } = dirsOf(fd)
        return fs.existsSync(fdTagRemove) ? fs.readdirSync(fdTagRemove).sort() : []
    }

    //recOf, 任務狀態紀錄(actual, trigger)之值
    let recOf = (fd, id) => {
        let r = recordsOf(fd)
        return [r.actual.get(id), r.trigger.get(id)]
    }

    //seed, 預置任務狀態紀錄
    let seed = (fd, ids) => {
        let r = recordsOf(fd)
        for (let id of ids) {
            r.actual.set(id, 'seed')
            r.trigger.set(id, 'seed')
        }
    }

    //newCase, 建立案例資料夾, 另於tag資料夾之外建立'x'檔(主鍵'../x'若未被擋即覆寫或刪除之)
    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsCleanFolder(fd)
        fs.writeFileSync(`${fd}/x`, 'outside', 'utf8')
        return fd
    }

    //assertOutside, tag資料夾外之檔原樣
    let assertOutside = (fd) => {
        assert.strict.equal(fs.readFileSync(`${fd}/x`, 'utf8'), 'outside', 'file outside the tag folder is untouched')
    }

    //itemErrors, 逐項error事件之[主鍵, msg]
    let itemErrors = (r, event) => {
        return r.msChange.filter((v) => v.type === 'error' && v.event === event).map((v) => [v.id, v.msg])
    }

    //assertNoCancel, 本輪未取消
    let assertNoCancel = (r) => {
        assert.strict.deepEqual(r.msChange.filter((v) => String(v.event).startsWith('cancel-')), [])
        assert.strict.equal(r.endArg.msgCancel, '')
    }

    //runDel, keys全部自最新清單消失(刪除階段), 另1筆keep維持
    let runDel = async (fd, keys, o = {}) => {
        let calls = []
        let r = await runRound(fd, {
            timeToleranceRemove: tolerance,
            funGetNew: async () => [item('keep')],
            funGetCurrent: async () => [item('keep'), ...keys.map((k) => item(k))],
            funRemove: async (v) => {
                calls.push(v.id)
            },
            ...o,
        })
        return { ...r, calls }
    }

    //runAdd, keys全部為新增(新增階段), 另1筆keep維持
    let runAdd = async (fd, keys, o = {}) => {
        let calls = []
        let r = await runRound(fd, {
            timeToleranceRemove: tolerance,
            funGetNew: async () => [item('keep'), ...keys.map((k) => item(k))],
            funGetCurrent: async () => [item('keep')],
            funAdd: async (v) => {
                calls.push(v.id)
            },
            ...o,
        })
        return { ...r, calls }
    }

    //warned, 未等待即移除之warn事件之主鍵
    let warned = (r) => {
        return r.msLog.warn.filter((v) => v.event === evRemove && v.msg === msgNoWait).map((v) => v.id)
    }

    //mix, 合法與不合法交錯
    let mix = (bads) => {
        let keys = []
        let n = Math.max(good.length, bads.length)
        for (let i = 0; i < n; i++) {
            if (i < bads.length) {
                keys.push(bads[i])
            }
            if (i < good.length) {
                keys.push(good[i])
            }
        }
        return keys
    }

    //tableDel, N1~N3於刪除階段
    let tableDel = async (tag, bads) => {
        let fd = newCase(tag)
        let keys = mix(bads)
        seed(fd, keys)
        let r = await runDel(fd, keys)
        let bad = keys.filter((k) => bads.includes(k))
        let ok = keys.filter((k) => !bads.includes(k))
        assert.strict.deepEqual(r.calls, keys, 'funRemove is called for every item')
        assert.strict.deepEqual(r.endArg.failed, [])
        assert.strict.deepEqual(r.endArg.success.remove, keys)
        assert.strict.deepEqual(itemErrors(r, evRemove), [])
        assert.strict.deepEqual(warned(r), bad)
        assertNoCancel(r)
        //N2, 僅合法項寫tag, 不合者兩紀錄當輪即移除
        assert.strict.deepEqual(lsTag(fd), ok.map((k) => String(k)).sort())
        for (let k of bad) {
            assert.strict.deepEqual(recOf(fd, k), ['', ''], `records of the item without waiting are removed`)
        }
        for (let k of ok) {
            assert.strict.deepEqual(recOf(fd, k), ['', 'seed'], `record of accepted item`)
        }
        assertOutside(fd)
    }

    //tableAdd, N1~N3於新增階段
    let tableAdd = async (tag, bads) => {
        let fd = newCase(tag)
        let keys = mix(bads)
        let r = await runAdd(fd, keys)
        assert.strict.deepEqual(r.calls, keys, 'funAdd is called for every item')
        assert.strict.deepEqual(r.endArg.failed, [])
        assert.strict.deepEqual(r.endArg.success.add, keys)
        assert.strict.deepEqual([r.msLog.warn, r.msLog.error], [[], []])
        assertNoCancel(r)
        assert.strict.deepEqual(lsTag(fd), [])
        for (let k of keys) {
            let [hashActual, hashTrigger] = recOf(fd, k)
            assert.ok(hashActual !== '' && hashActual !== pending && hashActual === hashTrigger, `item is recorded`)
        }
        assertOutside(fd)
    }

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    it('注入win32: 刪除階段, 各平台與Windows規則之不合項不等待即移除, 合法項照常寫tag, 不取消本輪', async function() {
        await withPlatform('win32', () => tableDel('winDel', [...badBasic, ...badWin, ...badWinName]))
    })

    it('注入win32: 新增階段, 各平台與Windows規則之不合項與合法項皆成功而寫入紀錄, 不取消本輪', async function() {
        await withPlatform('win32', () => tableAdd('winAdd', [...badBasic, ...badWin, ...badWinName]))
    })

    it('執行平台為Windows(不注入): 預設平台規則即Windows規則', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        await tableDel('hostDel', [...badBasic, ...badWin, ...badWinName])
        await tableAdd('hostAdd', [...badBasic, ...badWin, ...badWinName])
    })

    it('注入linux: 各平台規則之不合項不等待, 僅Windows不合之字元不被名稱檢查擋下而照常寫tag', async function() {
        await withPlatform('linux', async () => {
            let fd = newCase('linuxDel')
            let keys = [...badBasic, ...badWin, 'ok']
            let r = await runDel(fd, keys)
            assert.strict.deepEqual(warned(r), badBasic)
            assert.ok([...badBasic, 'ok'].every((k) => r.endArg.success.remove.includes(k)))
            //僅Windows不合者: 通過名稱檢查, 其後之結果由檔案系統決定(Windows主機寫檔失敗者為系統錯誤訊息)
            assert.ok(itemErrors(r, evRemove).every((v) => badWin.includes(v[0]) && v[1] !== msgName))
            if (hostIsWin) {
                //Windows主機上其餘寫檔失敗; ':'原以就地寫檔寫成資料流而成功, tag改為原子寫入(暫存檔再取代)後資料流不能作為取代目標, 亦失敗(失敗項不更新任務狀態)
                assert.strict.deepEqual(r.endArg.success.remove.filter((k) => badWin.includes(k)), [])
            }
            else {
                assert.strict.deepEqual(r.endArg.success.remove.filter((k) => badWin.includes(k)), badWin)
            }
            assertNoCancel(r)
            assertOutside(fd)
        })
    })

    it('注入win32: 不合項為NTFS資料流寫法時, 既有檔與其資料流原樣(不刪)', async function() {
        let fd = newCase('stream')
        let { fdTagRemove } = dirsOf(fd)
        w.fsCreateFolder(fdTagRemove)
        //base之主內容為未到期之tag, 供補掃通過; ':s'為資料流(非Windows主機為一般檔名)
        let base = JSON.stringify({ time: '2999-01-01T00:00:00Z', hash: '' })
        fs.writeFileSync(`${fdTagRemove}/base`, base, 'utf8')
        fs.writeFileSync(`${fdTagRemove}/base:s`, 'stream', 'utf8')
        await withPlatform('win32', async () => {
            let r = await runAdd(fd, ['base:s'])
            assert.strict.deepEqual([r.endArg.success.add, r.endArg.failed], [['base:s'], []])
            let r2 = await runDel(fd, ['base:s'])
            assert.strict.deepEqual([r2.endArg.success.remove, r2.endArg.failed, warned(r2)], [['base:s'], [], ['base:s']])
        })
        assert.strict.equal(fs.readFileSync(`${fdTagRemove}/base`, 'utf8'), base)
        assert.strict.equal(fs.readFileSync(`${fdTagRemove}/base:s`, 'utf8'), 'stream')
    })

    it('未啟用刪除防抖: 不檢查主鍵值, 各項照常成功, 不寫tag資料夾', async function() {
        let fd = newCase('noDebounce')
        let keys = [...badBasic, ...badWin, 'ok']
        let r = await runDel(fd, keys, { timeToleranceRemove: 0 })
        assert.strict.deepEqual(r.endArg.failed, [])
        assert.strict.deepEqual(r.endArg.success.remove, keys)
        let r2 = await runAdd(fd, keys, { timeToleranceRemove: 0 })
        assert.strict.deepEqual(r2.endArg.failed, [])
        assert.strict.deepEqual(r2.endArg.success.add, keys)
        assert.ok(!fs.existsSync(dirsOf(fd).fdTagRemove))
        assertOutside(fd)
    })

    it('啟用刪除防抖時變更(modify)不使用tag: 主鍵值不合者照常成功', async function() {
        let fd = newCase('modify')
        let keys = [...badBasic, ...badWin, 'ok']
        let r = await runRound(fd, {
            timeToleranceRemove: tolerance,
            funGetNew: async () => keys.map((k) => item(k, 'v2')),
            funGetCurrent: async () => keys.map((k) => item(k, 'v1')),
        })
        assert.strict.deepEqual(r.endArg.failed, [])
        assert.strict.deepEqual(r.endArg.success.modify, keys)
        assertOutside(fd)
    })

    //N7, 主鍵值於逐項處理中改變: 呼叫使用端函數後讀取主鍵即得指向tag資料夾外之值, 並計其次數
    let defineKey = (v, state) => {
        Object.defineProperty(v, 'id', {
            enumerable: true,
            configurable: true,
            get: () => {
                state.num++
                return '../x'
            },
        })
    }

    it('主鍵值於funRemove、funAdd內改為不合者: 該項以原主鍵值處理而成功, 不以改後之值讀寫紀錄與tag', async function() {
        let fd = newCase('rekeyBefore')
        seed(fd, ['k'])
        let change = async (v) => {
            v.id = '../x'
        }
        let r = await runDel(fd, ['k'], { funRemove: change })
        assert.strict.deepEqual([r.endArg.success.remove, r.endArg.failed], [['k'], []])
        assert.strict.deepEqual([recOf(fd, 'k'), recOf(fd, '../x')], [['', 'seed'], ['', '']])
        assert.strict.deepEqual(lsTag(fd), ['k'])
        let r2 = await runAdd(fd, ['n'], { funAdd: change })
        assert.strict.deepEqual([r2.endArg.success.add, r2.endArg.failed], [['n'], []])
        let [hashActual, hashTrigger] = recOf(fd, 'n')
        assert.ok(hashActual !== '' && hashActual !== pending && hashActual === hashTrigger)
        assert.strict.deepEqual(recOf(fd, '../x'), ['', ''])
        assertOutside(fd)
    })

    it('主鍵值於funRemove、funAdd、funModify內改為另一筆既有項目之主鍵: 另一筆之紀錄與tag不變', async function() {
        for (let tolerance2 of [0, tolerance]) {
            let fd = newCase(`rekeyOther${tolerance2}`)
            seed(fd, ['k', 'm', 'other'])
            let change = async (v) => {
                v.id = 'other'
            }
            let r = await runRound(fd, {
                timeToleranceRemove: tolerance2,
                funGetNew: async () => [item('other'), item('n'), item('m', 'v2')],
                funGetCurrent: async () => [item('other'), item('k'), item('m')],
                funAdd: change,
                funModify: change,
                funRemove: change,
            })
            assert.strict.deepEqual(r.endArg.success, { add: ['n'], modify: ['m'], remove: ['k'] })
            assert.strict.deepEqual(r.endArg.failed, [])
            assert.strict.deepEqual(recOf(fd, 'other'), ['seed', 'seed'])
            assert.strict.deepEqual(recOf(fd, 'k'), ['', tolerance2 > 0 ? 'seed' : ''])
            assert.strict.deepEqual(lsTag(fd), tolerance2 > 0 ? ['k'] : [])
            for (let id of ['n', 'm']) {
                let [hashActual, hashTrigger] = recOf(fd, id)
                assert.ok(hashActual !== '' && hashActual !== 'seed' && hashActual === hashTrigger, id)
            }
        }
    })

    it('刪除階段: 呼叫funRemove後不再讀取所收數據之主鍵, 該項以原主鍵值完成', async function() {
        let fd = newCase('rekeyDel')
        let state = { num: 0 }
        let r = await runDel(fd, ['k'], {
            funRemove: async (v) => {
                defineKey(v, state)
            },
        })
        assertOutside(fd)
        assert.strict.equal(state.num, 0)
        assert.strict.deepEqual([r.endArg.success.remove, r.endArg.failed, lsTag(fd)], [['k'], [], ['k']])
    })

    it('新增階段: 呼叫funAdd後只於計算內容雜湊時讀取所收數據, 該項以原主鍵值完成而其tag刪除', async function() {
        let fd = newCase('rekeyAdd')
        let { fdTagRemove } = dirsOf(fd)
        w.fsCreateFolder(fdTagRemove)
        fs.writeFileSync(`${fdTagRemove}/k`, JSON.stringify({ time: '2999-01-01T00:00:00Z', hash: '' }), 'utf8')
        let state = { num: 0 }
        let r = await runAdd(fd, ['k'], {
            funAdd: async (v) => {
                defineKey(v, state)
            },
        })
        assertOutside(fd)
        assert.strict.equal(state.num, 1)
        assert.strict.deepEqual([r.endArg.success.add, r.endArg.failed, lsTag(fd)], [['k'], [], []])
    })

    //withFakeNames, tag資料夾之列舉結果追加名稱
    let withFakeNames = async (fd, names, fun) => {
        let fdt = path.resolve(dirsOf(fd).fdTagRemove)
        let ori = fs.readdirSync
        fs.readdirSync = function(...args) {
            let r = ori.apply(this, args)
            if (path.resolve(String(args[0])) === fdt) {
                return [...names, ...r]
            }
            return r
        }
        try {
            return await fun()
        }
        finally {
            fs.readdirSync = ori
        }
    }

    //prepareDue, 建立1筆已到期可釋放之tag'k'
    let prepareDue = async (tag) => {
        let fd = newCase(tag)
        let base = { timeToleranceRemove: tolerance }
        await runRound(fd, { ...base, funGetNew: async () => [item('keep'), item('k')], funGetCurrent: async () => [] })
        await runRound(fd, { ...base, funGetNew: async () => [item('keep')], funGetCurrent: async () => [item('keep'), item('k')] })
        fs.writeFileSync(`${dirsOf(fd).fdTagRemove}/k`, JSON.stringify({ time: '2000-01-01T00:00:00+08:00', hash: '' }), 'utf8')
        let quiet = () => runRound(fd, { ...base, funGetNew: async () => [item('keep')], funGetCurrent: async () => [item('keep')] })
        return { fd, quiet }
    }

    //fakes, 不含':'與分隔字元(列舉函數以path解析名稱)
    let fakes = ['x<y', 'a|b', 'q?r', 'CON', 'x.']

    it('注入win32: 補掃遇不合之tag檔名記error事件(固定訊息)並續行, 到期之tag照常釋放', async function() {
        let s = await prepareDue('retakeWin')
        let r = await withPlatform('win32', () => withFakeNames(s.fd, fakes, s.quiet))
        assert.strict.deepEqual(r.msChange.filter((v) => v.type === 'error'), fakes.map((id) => ({ type: 'error', event: evRetake, id, from: 'debounce', msg: msgName })))
        assert.strict.deepEqual(r.msChange.filter((v) => v.event === 'proc-retake-remove').map((v) => [v.id, v.msg]), [['k', 'release-tag'], ['k', 'done']])
        assert.strict.deepEqual(lsTag(s.fd), [])
    })

    it('注入linux: 補掃之僅Windows不合名稱通過檢查(非檔案者略過)', async function() {
        let s = await prepareDue('retakeLinux')
        let r = await withPlatform('linux', () => withFakeNames(s.fd, fakes, s.quiet))
        assert.strict.deepEqual(r.msChange.filter((v) => v.type === 'error'), [])
        assert.strict.deepEqual(r.msChange.filter((v) => v.event === 'proc-retake-remove').map((v) => v.msg), ['release-tag', 'done'])
    })

    it('tag資料夾只給磁碟代號者為呼叫當時該磁碟之目前資料夾: 照常等待刪除與釋放, tag寫於該資料夾', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        let drive = path.resolve('.').slice(0, 2)
        //以磁碟根下既有之資料夾名為主鍵: 資料夾未轉為絕對路徑時, 寫檔只會因目標為資料夾而失敗, 不在磁碟根建立任何檔
        if (!/^[a-z]:$/i.test(drive) || !fs.existsSync(`${drive}/Windows`) || !fs.statSync(`${drive}/Windows`).isDirectory()) {
            this.skip()
        }
        let fd = path.resolve(newCase('driveRel'))
        let dirs = dirsOf(fd)
        //工作目錄(即tag資料夾)為另一子夾, 與兩個紀錄資料夾互相獨立
        w.fsCreateFolder(dirs.fdTagRemove)
        let cwdOri = process.cwd()
        process.chdir(dirs.fdTagRemove)
        try {
            let opt = { fdTagRemove: drive, fdTaskCpActualSrc: dirs.fdTaskCpActualSrc, fdTaskCpSrc: dirs.fdTaskCpSrc }
            let r = await runDel(fd, ['Windows'], opt)
            assert.strict.deepEqual([r.endArg.success.remove, r.endArg.failed, warned(r)], [['Windows'], [], []])
            assert.strict.deepEqual(lsTag(fd), ['Windows'])
            let r2 = await runAdd(fd, ['Windows'], opt)
            assert.strict.deepEqual([r2.endArg.success.add, r2.endArg.failed], [['Windows'], []])
            assert.strict.deepEqual(lsTag(fd), [])
        }
        finally {
            process.chdir(cwdOri)
        }
    })

})
