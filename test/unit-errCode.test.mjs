import w from 'wsemi'
import assert from 'assert'
import { dirsOf, runRound } from './tools/runScheduler.mjs'
import { seed, ageTag, dataOf, itemOf, round, failOn, isTagFile, isActualRecord, fpTagOf, timeToleranceCell, itemBreakAfterCompare } from './tools/tagCell.mjs'
import { withDateFail, withFsFail } from './tools/mockEnv.mjs'


//規格對應(R-05、R-07, 錯誤代碼):
//  E1. 錯誤有非空之字串code者, error事件與srLog.error皆帶code(遮憑證); code為數字、空字串、未給或讀取拋錯者無此鍵, 事件照常發出
//  E2. 全部錯誤出口皆適用: funAfterStart、funGetNew、funGetCurrent、比對、funBeforeEnd、逐項處理(使用端函數與任務狀態)、移除完整任務失敗後之還原、收斂步驟(單筆與整體)、補掃(逐tag與整體)、建立紀錄前
//  E3. 監聽函數拋錯之listener-error紀錄同樣帶code
//  E4. 主鍵欄位名為code者, 該欄位為主鍵值, 不被錯誤代碼覆寫
//  E5. failed、fail-items-stage-main之items、funBeforeEnd與end之結果不帶code與httpStatus
//  E6. 錯誤之httpStatus為有限整數者, 與code於同一處帶出(E2、E3之全部出口); 其他型別(字串不轉型)、非整數、非有限值、未給或讀取拋錯者無此鍵, 事件照常發出; code與httpStatus各自判定, 一者無效或讀取拋錯不影響另一者
//  E7. 主鍵欄位名為httpStatus者, 該欄位為主鍵值, 不被錯誤之httpStatus覆寫, code照帶; 主鍵欄位名為code者httpStatus照帶
describe('errCode', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/errCode'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    let mkErr = (code, msg = 'mock failure') => Object.assign(new Error(msg), { code })

    let boom = (code) => async () => {
        throw mkErr(code)
    }

    //errorsOf, change事件與srLog紀錄之error(兩者內容須一致), 回傳紀錄
    let errorsOf = (r) => {
        assert.strict.deepEqual(r.msChange.filter((v) => v.type === 'error'), r.msLog.error.map((v) => ({ type: 'error', ...v })))
        return r.msLog.error
    }

    //E2, 使用端函數與比對
    let msg = 'mock failure'
    let stages = [
        ['funAfterStart', { funAfterStart: boom('E1') }, [{ event: 'proc-callfun-afterStart', code: 'E1', msg }]],
        ['funGetNew', { funGetNew: boom('E2') }, [{ event: 'proc-callfun-getNew', code: 'E2', msg }]],
        ['funGetCurrent', { funGetCurrent: boom('E3') }, [{ event: 'proc-callfun-getCurrent', code: 'E3', msg }]],
        ['funBeforeEnd', { funBeforeEnd: boom('E4') }, [{ event: 'proc-callfun-beforeEnd', code: 'E4', msg }]],
        ['funAdd', { ...dataOf('add'), funAdd: boom('E5') }, [{ event: 'proc-add-callfun-add', id: 'k', code: 'E5', msg }]],
        ['funRemove', { ...dataOf('del'), funRemove: boom('E6') }, [{ event: 'proc-remove-callfun-remove', id: 'k', code: 'E6', msg }]],
        [
            'funModify',
            { funGetNew: async () => [{ id: 'k', hash: 'new' }], funGetCurrent: async () => [{ id: 'k', hash: 'old' }], funModify: boom('E7') },
            [{ event: 'proc-diff-callfun-modify', id: 'k', code: 'E7', msg }],
        ],
    ]
    for (let [name, opt, expected] of stages) {
        it(`${name}拋出帶code之錯誤: 事件與紀錄帶code`, async function() {
            let r = await runRound(newCase(name), { ...dataOf('gone'), ...opt })
            assert.strict.deepEqual(errorsOf(r), expected)
        })
    }

    it('讀取主鍵拋錯: 比對之錯誤帶code, 收斂步驟不執行', async function() {
        let item = {
            get id() {
                throw mkErr('EKEY')
            },
            hash: 'h',
        }
        let r = await runRound(newCase('compare'), { timeToleranceRemove: timeToleranceCell, funGetNew: async () => [item], funGetCurrent: async () => [] })
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-compare', code: 'EKEY', msg }])
        assert.strict.equal(r.endArg.msgCancel, 'error at proc-compare')
    })

    it('比對後讀取主鍵才拋錯: 收斂步驟整體之錯誤帶code', async function() {
        let { item, onChange } = itemBreakAfterCompare(mkErr('EKEY'))
        let fun = async () => [item]
        let r = await runRound(newCase('converge'), { timeToleranceRemove: timeToleranceCell, funGetNew: fun, funGetCurrent: fun }, { onChange })
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-coreRetake', from: 'debounce', code: 'EKEY', msg }])
        assert.strict.equal(r.endArg.msgCancel, 'no difference')
    })

    it('建立紀錄前即失敗: proc-coreDetect帶code', async function() {
        let r = await withDateFail(mkErr('ECLOCK'), () => runRound(newCase('coreDetect'), dataOf('gone')))
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-coreDetect', code: 'ECLOCK', msg }])
    })

    //withFails, 注入失敗後執行一輪
    let withFails = async (restores, fun) => {
        try {
            return await fun()
        }
        finally {
            for (let restore of restores) {
                restore()
            }
        }
    }

    it('任務紀錄寫入遇ENOSPC: 固定訊息加code', async function() {
        let fd = newCase('record')
        seed(fd, '000')
        let r = await withFails([failOn('renameSync', isActualRecord(fd), 'ENOSPC')], () => round(fd, 'add'))
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-add-callfun-add', id: 'k', code: 'ENOSPC', msg: 'failed to write task record' }])
    })

    it('移除完整任務失敗且還原(刪除本次新建之tag)亦失敗: 兩則錯誤各帶自己之code', async function() {
        let fd = newCase('rollback')
        seed(fd, '011')
        let r = await withFails([failOn('renameSync', isActualRecord(fd), 'ENOSPC'), failOn('unlinkSync', isTagFile(fd), 'EIO')], () => round(fd, 'del'))
        assert.strict.deepEqual(errorsOf(r), [
            { event: 'proc-remove-callfun-remove', id: 'k', code: 'ENOSPC', msg: 'failed to write task record' },
            { event: 'proc-remove-callfun-remove', id: 'k', code: 'EIO', msg: 'failed to delete tag file' },
        ])
    })

    it('補寫tag失敗: 逐筆之錯誤帶code', async function() {
        let fd = newCase('orphan')
        seed(fd, '001')
        let r = await withFails([failOn('writeFileSync', isTagFile(fd), 'ENOSPC')], () => round(fd, 'gone'))
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-coreRetake', id: 'k', from: 'debounce', code: 'ENOSPC', msg: 'failed to write tag file' }])
    })

    it('補掃: 逐tag與整體之錯誤帶code', async function() {
        let fd = newCase('retake')
        seed(fd, '101')
        ageTag(fd)
        let r1 = await withFsFail('readFileSync', fpTagOf(fd), mkErr('EBUSY'), () => round(fd, 'gone'))
        assert.strict.deepEqual(errorsOf(r1), [{ event: 'proc-coreRetake', id: 'k', from: 'debounce', code: 'EBUSY', msg: 'failed to read tag file' }])
        let r2 = await withFsFail('readdirSync', dirsOf(fd).fdTagRemove, mkErr('EIO'), () => round(fd, 'gone'))
        assert.strict.deepEqual(errorsOf(r2), [{ event: 'proc-coreRetake', code: 'EIO', msg: 'failed to read tag folder' }])
    })

    //E1
    let values = [
        ['字串', () => mkErr('ENOSPC'), { code: 'ENOSPC', msg }],
        ['含憑證之字串', () => mkErr('password=abc'), { code: 'password=***', msg }],
        ['數字', () => mkErr(11000), { msg }],
        ['空字串', () => mkErr(''), { msg }],
        ['未給', () => new Error(msg), { msg }],
        ['物件', () => mkErr({ a: 1 }), { msg }],
        [
            '讀取拋錯',
            () => {
                let e = new Error(msg)
                Object.defineProperty(e, 'code', {
                    get() {
                        throw new Error('getter')
                    },
                })
                return e
            },
            null,
        ],
        ['拋出null', () => null, null],
        ['拋出undefined', () => undefined, null],
    ]
    for (let i = 0; i < values.length; i++) {
        let [name, fn, expected] = values[i]
        it(`錯誤之code為${name}: ${expected && 'code' in expected ? '帶出(遮憑證)' : '無此鍵'}, 事件照常發出`, async function() {
            let r = await runRound(newCase(`value${i}`), {
                ...dataOf('gone'),
                funGetNew: async () => {
                    throw fn()
                },
            })
            let errs = errorsOf(r)
            assert.strict.equal(errs.length, 1)
            assert.strict.equal(errs[0].event, 'proc-callfun-getNew')
            assert.strict.equal('code' in errs[0], Boolean(expected && 'code' in expected))
            if (expected) {
                assert.strict.deepEqual(errs[0], { event: 'proc-callfun-getNew', ...expected })
            }
            assert.strict.equal(r.endArg.msgCancel, 'error at proc-callfun-getNew')
        })
    }

    it('錯誤之cause帶code而本身未帶: 不取用', async function() {
        let r = await runRound(newCase('cause'), {
            ...dataOf('gone'),
            funGetNew: async () => {
                throw new Error(msg, { cause: mkErr('ENOSPC') })
            },
        })
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-callfun-getNew', msg }])
    })

    //E4
    it('主鍵欄位名為code: 逐項處理之事件保留主鍵值', async function() {
        let r = await runRound(newCase('keyCode'), {
            keyId: 'code',
            funGetNew: async () => [{ code: 'x1', hash: 'h' }],
            funGetCurrent: async () => [],
            funAdd: boom('ENOSPC'),
        })
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-add-callfun-add', code: 'x1', msg }])
        assert.strict.deepEqual(r.endArg.failed, [{ id: 'x1', mode: 'add', event: 'proc-add-callfun-add', msg: 'funAdd failed' }])
    })

    //E6
    let mkHttp = (httpStatus, o = {}) => Object.assign(new Error(msg), { httpStatus, ...o })

    for (let [name, opt, expected] of stages) {
        it(`${name}拋出帶httpStatus之錯誤: 事件與紀錄帶code與httpStatus`, async function() {
            let err = mkHttp(503, { code: expected[0].code })
            let fun = async () => {
                throw err
            }
            let r = await runRound(newCase(`http-${name}`), { ...dataOf('gone'), ...opt, [name]: fun })
            assert.strict.deepEqual(errorsOf(r), expected.map((v) => ({ ...v, httpStatus: 503 })))
        })
    }

    it('錯誤事件與紀錄之欄位順序: event與主鍵在前, 其後為code、httpStatus, 訊息在最後', async function() {
        let r = await runRound(newCase('http-order'), {
            ...dataOf('add'),
            funAdd: async () => {
                throw mkHttp(503, { code: 'E_HTTP' })
            },
        })
        let ks = ['event', 'id', 'code', 'httpStatus', 'msg']
        assert.strict.deepEqual(errorsOf(r).map((v) => Object.keys(v)), [ks])
        assert.strict.deepEqual(r.msChange.filter((v) => v.type === 'error').map((v) => Object.keys(v)), [['type', ...ks]])
    })

    it('數據之讀取拋出帶httpStatus之錯誤: 比對與收斂步驟整體之錯誤皆帶httpStatus', async function() {
        let item = {
            get id() {
                throw mkHttp(502)
            },
        }
        let r = await runRound(newCase('http-compare'), { timeToleranceRemove: timeToleranceCell, funGetNew: async () => [item], funGetCurrent: async () => [] })
        assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-compare', httpStatus: 502, msg }])
        let { item: item2, onChange } = itemBreakAfterCompare(mkHttp(504))
        let fun = async () => [item2]
        let r2 = await runRound(newCase('http-converge'), { timeToleranceRemove: timeToleranceCell, funGetNew: fun, funGetCurrent: fun }, { onChange })
        assert.strict.deepEqual(errorsOf(r2), [{ event: 'proc-coreRetake', from: 'debounce', httpStatus: 504, msg }])
    })

    let mkGetter = (name, o) => {
        let e = Object.assign(new Error(msg), o)
        Object.defineProperty(e, name, {
            get() {
                throw new Error('getter')
            },
        })
        return e
    }
    let https = [
        ['整數401', () => mkHttp(401), { httpStatus: 401 }],
        ['整數0', () => mkHttp(0), { httpStatus: 0 }],
        ['字串', () => mkHttp('401'), {}],
        ['Number物件', () => mkHttp(Object(401)), {}],
        ['NaN', () => mkHttp(NaN), {}],
        ['Infinity', () => mkHttp(Infinity), {}],
        ['小數', () => mkHttp(1.5), {}],
        ['null', () => mkHttp(null), {}],
        ['讀取拋錯', () => mkGetter('httpStatus', {}), {}],
        ['讀取拋錯而code有效', () => mkGetter('httpStatus', { code: 'E_HTTP' }), { code: 'E_HTTP' }],
        ['整數而code讀取拋錯', () => mkGetter('code', { httpStatus: 401 }), { httpStatus: 401 }],
        ['整數而code為數字', () => mkHttp(401, { code: 401 }), { httpStatus: 401 }],
        ['整數而code有效', () => mkHttp(401, { code: 'E_HTTP' }), { code: 'E_HTTP', httpStatus: 401 }],
        ['未給而statusCode與status為整數', () => Object.assign(new Error(msg), { statusCode: 401, status: 401 }), {}],
    ]
    for (let i = 0; i < https.length; i++) {
        let [name, fn, expected] = https[i]
        it(`錯誤之httpStatus為${name}: 事件另帶之欄位為${JSON.stringify(expected)}`, async function() {
            let r = await runRound(newCase(`http${i}`), {
                ...dataOf('gone'),
                funGetNew: async () => {
                    throw fn()
                },
            })
            assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-callfun-getNew', ...expected, msg }])
        })
    }

    //E7
    it('主鍵欄位名為httpStatus或code: 該欄位保留主鍵值, 另一欄位照帶', async function() {
        for (let [keyId, id, expected] of [
            ['httpStatus', 'x1', { httpStatus: 'x1', code: 'E_HTTP' }],
            ['httpStatus', 7, { httpStatus: 7, code: 'E_HTTP' }],
            ['code', 'x1', { code: 'x1', httpStatus: 503 }],
        ]) {
            let r = await runRound(newCase(`key-${keyId}-${id}`), {
                keyId,
                funGetNew: async () => [{ [keyId]: id, hash: 'h' }],
                funGetCurrent: async () => [],
                funAdd: async () => {
                    throw mkHttp(503, { code: 'E_HTTP' })
                },
            })
            assert.strict.deepEqual(errorsOf(r), [{ event: 'proc-add-callfun-add', ...expected, msg }])
            assert.strict.deepEqual(r.endArg.failed, [{ id, mode: 'add', event: 'proc-add-callfun-add', msg: 'funAdd failed' }])
        }
    })

    it('change監聽函數拋出帶httpStatus之錯誤: listener-error紀錄帶httpStatus', async function() {
        let r = await runRound(newCase('http-listener'), dataOf('gone'), {
            onChange: (v) => {
                if (v.event === 'start') {
                    throw mkHttp(500)
                }
            },
        })
        assert.strict.deepEqual(r.msLog.error, [{ event: 'listener-error', name: 'change', httpStatus: 500, msg }])
    })

    //E3
    it('change監聽函數拋出帶code之錯誤: listener-error紀錄帶code; 數字code不帶', async function() {
        for (let [code, extra] of [['EBUSY', { code: 'EBUSY' }], [11000, {}]]) {
            let r = await runRound(newCase(`listener-${code}`), dataOf('gone'), {
                onChange: (v) => {
                    if (v.event === 'start') {
                        throw mkErr(code)
                    }
                },
            })
            assert.strict.deepEqual(r.msLog.error, [{ event: 'listener-error', name: 'change', ...extra, msg }])
        }
    })

    //E5
    it('failed、warn之items、funBeforeEnd與end之結果恰為四鍵, 不帶code與httpStatus', async function() {
        let before = null
        let r = await runRound(newCase('four'), {
            funGetNew: async () => [itemOf('k')],
            funGetCurrent: async () => [],
            funAdd: async () => {
                throw mkHttp(503, { code: 'E_HTTP' })
            },
            funBeforeEnd: async (v) => {
                before = v
            },
        })
        let failed = [{ id: 'k', mode: 'add', event: 'proc-add-callfun-add', msg: 'funAdd failed' }]
        let res = { success: { add: [], modify: [], remove: [] }, failed, msgCancel: '', compare: { numRemove: 0, numAdd: 1, numModify: 0, numSame: 0 } }
        assert.strict.deepEqual(r.endArg, res)
        assert.strict.deepEqual(before, res)
        assert.strict.deepEqual(r.msLog.warn, [{ event: 'fail-items-stage-main', numFail: 1, items: failed, msg: 'some items failed' }])
    })

})
