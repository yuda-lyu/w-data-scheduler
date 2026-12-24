import fs from 'fs'
import path from 'path'
import util from 'util'
import w from 'wsemi'
import assert from 'assert'
import corpus from 'wsemi/src/_diagCases.mjs'
import { dirsOf, runRound } from './tools/runScheduler.mjs'
import { withDateFail } from './tools/mockEnv.mjs'


//規格對應(R-05, 診斷輸出之憑證遮罩; 依跨套件規格〈診斷輸出與遮罩〉D3: 只遮憑證):
//  M1. 全部error事件(change事件與srLog.error)之msg遮憑證: 網址帳密、password與authorization等鍵值對、Bearer
//  M2. useShowLog時輸出至console之錯誤值遮憑證, 保留錯誤類別; 不含憑證者原物件輸出. 保留類別只及使用端函數所拋之錯誤: tag檔與tag資料夾之讀取失敗另造固定訊息之一般Error, 不輸出原錯誤
//  M3. 事件結構不變(欄位與事件序列不因遮罩改變)
//  M4. 各錯誤出口皆套用: funAfterStart、funGetNew、funGetCurrent、比對、funBeforeEnd、逐項funRemove/funAdd/funModify、coreDetect、補掃之逐tag與整體
describe('maskDiag', function() {

    this.timeout(60000)

    //fdBase, 本檔臨時資料夾, 各案使用獨立子夾, 測完刪除
    let fdBase = './test/_tmp/maskDiag'

    //mkMsg, 含三種憑證形態之錯誤訊息; expected為其遮罩結果(網址帳密、password值、Authorization值)
    let mkMsg = (site) => `connect postgres://u1:pw-${site}-url@db:5432/a failed password=pw-${site}-kv Authorization: Bearer tk-${site}`
    let expected = 'connect postgres://***@db:5432/a failed password=*** Authorization: ***'

    //leaked, 字串內是否含任一未遮之憑證
    let leaked = (s) => /pw-[A-Za-z]+-|tk-[A-Za-z]+/.test(s)

    //assertNoLeak, 全部事件、紀錄與console輸出皆不含憑證
    let assertNoLeak = (r) => {
        assert.ok(!leaked(JSON.stringify(r.msChange)), 'change events leak')
        assert.ok(!leaked(JSON.stringify(r.msLog)), 'srLog records leak')
        assert.ok(!leaked(util.inspect(r.msConsole, { depth: 10 })), 'console output leaks')
    }

    //assertSite, 指定事件名之error事件與srLog.error皆為遮罩後訊息, console輸出該錯誤(遮罩後, 保留類別)
    let assertSite = (r, event, msg = expected, cls = TypeError, n = 1) => {
        let errs = r.msChange.filter((v) => v.type === 'error' && v.event === event)
        assert.strict.deepEqual(errs.map((v) => v.msg), Array(n).fill(msg), `error events of ${event}`)
        assert.strict.deepEqual(r.msLog.error.filter((v) => v.event === event).map((v) => v.msg), Array(n).fill(msg), `srLog.error of ${event}`)
        let objs = r.msConsole.map((v) => v[0]).filter((v) => v instanceof Error)
        assert.strict.equal(objs.length, n, `console errors of ${event}`)
        for (let o of objs) {
            assert.ok(o instanceof cls, 'console error keeps class')
            if (cls === Error) {
                assert.strict.equal(o.constructor, Error, 'console error must not be the original one')
            }
            assert.strict.equal(o.message, msg)
        }
        assertNoLeak(r)
    }

    //items, 供各案使用之最小資料
    let one = () => [{ id: 'a1', hash: 'x' }]

    //run, useShowLog開啟執行一輪
    let run = (tag, opt, o) => {
        w.fsCleanFolder(`${fdBase}/${tag}`)
        return runRound(`${fdBase}/${tag}`, {
            useShowLog: true,
            funGetNew: async () => one(),
            funGetCurrent: async () => [],
            ...opt,
        }, o)
    }

    let boom = (site) => async () => {
        throw new TypeError(mkMsg(site))
    }

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //M4, 主流程各階段
    let stages = [
        { name: 'funAfterStart', event: 'proc-callfun-afterStart', opt: { funAfterStart: boom('afterStart') } },
        { name: 'funGetNew', event: 'proc-callfun-getNew', opt: { funGetNew: boom('getNew') } },
        { name: 'funGetCurrent', event: 'proc-callfun-getCurrent', opt: { funGetCurrent: boom('getCurrent') } },
        {
            name: '比對',
            event: 'proc-compare',
            opt: {
                funGetNew: async () => [{
                    get id() {
                        throw new TypeError(mkMsg('compare'))
                    },
                    hash: 'x',
                }],
            },
        },
        { name: 'funBeforeEnd', event: 'proc-callfun-beforeEnd', opt: { funBeforeEnd: boom('beforeEnd') } },
    ]
    for (let c of stages) {
        it(`${c.name}拋出含憑證之錯誤: error事件、srLog.error與console皆遮罩`, async function() {
            let r = await run(`stage_${c.event}`, c.opt)
            assertSite(r, c.event)
        })
    }

    //M4, 逐項處理三種模式
    let modes = [
        { mode: 'remove', fun: 'funRemove', event: 'proc-remove-callfun-remove', nw: ['keep'], cur: ['keep', 'r1'] },
        { mode: 'add', fun: 'funAdd', event: 'proc-add-callfun-add', nw: ['a1'], cur: [] },
        { mode: 'modify', fun: 'funModify', event: 'proc-diff-callfun-modify', nw: ['m1'], cur: ['m1'] },
    ]
    for (let c of modes) {
        it(`${c.fun}拋出含憑證之錯誤: error事件、srLog.error與console皆遮罩, 結果仍為固定詞彙`, async function() {
            let r = await run(`item_${c.mode}`, {
                funGetNew: async () => c.nw.map((id) => ({ id, hash: 'new' })),
                funGetCurrent: async () => c.cur.map((id) => ({ id, hash: 'old' })),
                [c.fun]: boom(c.mode),
                ...(c.mode === 'remove' ? { funModify: async () => {} } : {}),
            })
            assertSite(r, c.event)
            assert.strict.deepEqual(r.endArg.failed.map((v) => v.msg), [`${c.fun} failed`])
        })
    }

    it('coreDetect之錯誤(建立紀錄前取現在時間拋出含憑證之錯誤): error事件、srLog.error與console皆遮罩', async function() {
        //coreDetect於各階段try之外之第1次取現在時間拋錯, 使整體catch接住
        let r = await withDateFail(new TypeError(mkMsg('coreDetect')), () => run('coreDetect', {}))
        assertSite(r, 'proc-coreDetect')
    })

    //mkTagState, 建立已有1個刪除tag之狀態, 回傳執行無差異輪之函數
    let mkTagState = async (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsCleanFolder(fd)
        let items = [{ id: 'keep', hash: '1' }, { id: 'k1', hash: '2' }]
        let base = { timeToleranceRemove: 60000 }
        await runRound(fd, { ...base, funGetNew: async () => items, funGetCurrent: async () => [] })
        await runRound(fd, { ...base, funGetNew: async () => [items[0]], funGetCurrent: async () => items })
        let { fdTagRemove } = dirsOf(fd)
        assert.ok(w.fsIsFile(`${fdTagRemove}/k1`), 'setup: tag must exist')
        let retake = () => runRound(fd, { ...base, useShowLog: true, funGetNew: async () => [items[0]], funGetCurrent: async () => [items[0]] })
        return { fdTagRemove, retake }
    }

    //patchFs, 暫時使fs之函數name對指定路徑拋錯
    let patchFs = async (name, fpTarget, err, fun) => {
        let ori = fs[name]
        fs[name] = function(...args) {
            if (path.resolve(String(args[0])) === path.resolve(fpTarget)) {
                throw err
            }
            return ori.apply(this, args)
        }
        try {
            return await fun()
        }
        finally {
            fs[name] = ori
        }
    }

    //assertFixed, 輸出為固定訊息之一般Error, 皆不含原錯誤、檔案內容與路徑
    let assertFixed = (r, msg) => {
        assertSite(r, 'proc-coreRetake', msg, Error)
        let s = util.inspect([r.msChange, r.msLog, r.msConsole], { depth: 10 })
        assert.ok(!s.includes('pwd') && !s.includes('postgres'), 'no original message')
        assert.ok(!s.includes('tagRemove'), 'no path')
    }

    it('補掃逐tag之錯誤(讀取tag檔拋出含憑證之錯誤): error事件、srLog.error與console皆為固定訊息', async function() {
        let s = await mkTagState('retakeItem')
        let r = await patchFs('readFileSync', `${s.fdTagRemove}/k1`, new TypeError(mkMsg('retakeItem')), s.retake)
        assertFixed(r, 'failed to read tag file')
        assert.strict.equal(r.msChange.find((v) => v.type === 'error').id, 'k1')
    })

    it('補掃逐tag之解析錯誤(tag檔內容含憑證): error事件、srLog.error與console皆為固定訊息', async function() {
        let s = await mkTagState('retakeParse')
        fs.writeFileSync(`${s.fdTagRemove}/k1`, 'x pwd=pw-p-1', 'utf8') //內容須短, V8之原解析錯誤訊息會帶入完整內容
        let r = await s.retake()
        assertFixed(r, 'invalid json in tag file')
    })

    it('補掃整體之錯誤(列舉刪除tag資料夾拋出含憑證之錯誤): error事件、srLog.error與console皆為固定訊息', async function() {
        let s = await mkTagState('retakeAll')
        let r = await patchFs('readdirSync', s.fdTagRemove, new TypeError(mkMsg('retakeAll')), s.retake)
        assertFixed(r, 'failed to read tag folder')
        assert.strict.ok(!('id' in r.msChange.find((v) => v.type === 'error')), 'whole retake error carries no id')
    })

    it('不含憑證之錯誤: console輸出原物件(身分不變), msg與事件欄位不變', async function() {
        let e = new TypeError('plain failure')
        let r = await run('plain', {
            funGetNew: async () => {
                throw e
            },
        })
        assert.ok(r.msConsole.some((v) => v[0] === e), 'same object printed')
        assert.strict.deepEqual(r.msChange.filter((v) => v.type === 'error'), [{ type: 'error', event: 'proc-callfun-getNew', msg: 'plain failure' }])
    })

    it('錯誤之附加屬性含憑證: console輸出遮罩後副本, 原錯誤物件不被改動', async function() {
        let e = new TypeError('request failed')
        e.config = { headers: { Authorization: 'Bearer tk-config' }, password: 'pw-config-kv' }
        let r = await run('props', {
            funAdd: async () => {
                throw e
            },
        })
        let o = r.msConsole.map((v) => v[0]).find((v) => v instanceof TypeError)
        assert.ok(o !== e, 'a masked copy is printed')
        assert.strict.equal(o.config.password, '***')
        assert.strict.equal(o.config.headers.Authorization, '***')
        assert.strict.equal(e.config.password, 'pw-config-kv', 'original not mutated')
        assertNoLeak(r)
    })

    //M5, 跨套件規格D5: wsemi共用語料(_diagCases)之wire案經本套件真實呼叫點(funAdd拋出語料之輸入), 以語料之verify判定
    //  本套件未宣告任何秘密(無帳密類選項), 適用只依憑證樣式與憑證鍵名之案: T07、K09、R01(固定詞彙原樣之R07由unit-itemFail之固定訊息斷言覆蓋);
    //  其餘wire案以已登錄之秘密為前提, 或測本套件未使用之函數(getDiag、genDiagFunLog、getDiagSecrets、細節拷貝), 不適用
    for (let id of ['T07', 'K09', 'R01']) {
        it(`共用語料${id}經逐項處理之呼叫點: console輸出符合語料期望, msg不含憑證`, async function() {
            let c = corpus.cases.find((v) => v.id === id)
            assert.ok(c && c.wire, 'corpus wire case must exist')
            let ctx = corpus.mkCtx({ util: true })
            let value = c.make(ctx)
            let r = await run(`corpus_${id}`, {
                funAdd: async () => {
                    throw value
                },
            })
            assert.strict.equal(r.msConsole.length, 1)
            let printed = r.msConsole[0][0]
            //R01之期望為[原值, 輸出值]同一物件
            assert.strict.equal(corpus.verify(c, id === 'R01' ? [value, printed] : printed, ctx), null)
            let msgs = r.msChange.filter((v) => v.type === 'error').map((v) => v.msg)
            assert.strict.equal(msgs.length, 1)
            if (id === 'T07') {
                assert.strict.equal(corpus.verify(c, msgs[0], ctx), null)
            }
            assert.ok(ctx.extra.every((s) => !msgs[0].includes(s)), 'msg must not carry unregistered credential values')
        })
    }

    it('拋出非Error值(字串、物件)含憑證: msg與console皆遮罩', async function() {
        let r1 = await run('str', {
            funAdd: async () => {
                throw 'password=pw-str-kv' //eslint-disable-line no-throw-literal
            },
        })
        assert.strict.deepEqual(r1.msChange.filter((v) => v.type === 'error').map((v) => v.msg), ['password=***'])
        assert.ok(r1.msConsole.some((v) => v[0] === 'password=***'), 'masked string printed')
        assertNoLeak(r1)

        let r2 = await run('obj', {
            funAdd: async () => {
                throw { password: 'pw-obj-kv', n: 1 } //eslint-disable-line no-throw-literal
            },
        })
        assert.strict.deepEqual(r2.msChange.filter((v) => v.type === 'error').map((v) => v.msg), ['{"password":"***","n":1}'])
        assert.ok(r2.msConsole.some((v) => v[0] && v[0].password === '***' && v[0].n === 1), 'masked object printed')
        assertNoLeak(r2)
    })

})
