//子行程: 以指定方式使srLog函數或事件監聽函數失效, 執行一輪偵測, 結束時(beforeExit, 事件迴圈已空)以JSON輸出結果
//用法: node test/tools/faultChild.mjs '<json>'
//json: { fd, kind, level, useShowLog, consoleBroken, noSrLog, listener, errorListener, recordAfter }
//  kind: srLog函數之失效形式'ok'|'okAsync'|'sync'|'reject'|'delayed'|'thenable'; level: 'info'|'warn'|'error'|'all'
//  listener: 拋錯之監聽函數{ on: 'change'|'end', pick: 'all'|'info'|'warn'|'error', mode: 'sync'|'syncString'|'async'|'asyncCaught', msg, seq }, 可為陣列(依序註冊), 未給則無; syncString拋出字串; msg為錯誤訊息, 未給用預設; seq為true時訊息前加該監聽函數第幾次拋出之'#n '
//  errorListener: 'ok'(監聽error事件)|'throw'(監聽error事件且拋錯)|'reject'(async監聽error事件且reject), 未給則不監聽
//  recordAfter: true時於拋錯之監聽函數之後再註冊紀錄用監聽函數, 收到者輸出於changesAfter與endAfter
//不自行監聽unhandledRejection與uncaughtException, 沿用Node預設(未處理者即結束行程)
import w from 'wsemi'
import WDataScheduler from '../../src/WDataScheduler.mjs'
import { dirsOf, hasTrigger } from './runScheduler.mjs'


let sc = JSON.parse(process.argv[2])

//lines, console.log之輸出
let lines = []
console.log = (...args) => {
    lines.push(args.map((v) => String(v)).join(' '))
    if (sc.consoleBroken) {
        throw new Error('console broken')
    }
}

let calls = []
let changes = []
let errorEvents = []
let end = null
let changesAfter = []
let endAfter = null

let mkErr = () => {
    return new Error('logger broken password=pw-logger-kv')
}

//mkLog, 依sc產生srLog之函數
let srLog = {}
let mkLog = (level) => {
    return function(v) {
        let rec = { level, event: v.event, self: this === srLog }
        if (v.event === 'listener-error') {
            rec.name = v.name
            rec.msg = v.msg
        }
        calls.push(rec)
        let hit = sc.level === 'all' || sc.level === level
        if (!hit || sc.kind === 'ok') {
            return undefined
        }
        if (sc.kind === 'okAsync') {
            return Promise.resolve(level)
        }
        if (sc.kind === 'sync') {
            throw mkErr()
        }
        if (sc.kind === 'reject') {
            return Promise.reject(mkErr())
        }
        if (sc.kind === 'delayed') {
            return new Promise((resolve, reject) => {
                setTimeout(() => reject(mkErr()), 10)
            })
        }
        if (sc.kind === 'thenable') {
            return {
                then: (resolve, reject) => {
                    reject(mkErr())
                },
            }
        }
        throw new Error('unknown kind')
    }
}
for (let level of ['info', 'warn', 'error']) {
    srLog[level] = mkLog(level)
}

//beforeExit於事件迴圈已無工作時觸發, 未處理之錯誤會使行程於此之前結束
let printed = false
process.on('beforeExit', () => {
    if (printed) {
        return
    }
    printed = true
    let state = {}
    for (let id of ['a1', 'a2', 'm1', 'r1']) {
        state[id] = hasTrigger(sc.fd, id)
    }
    process.stdout.write(JSON.stringify({ calls, changes, end, lines, state, errorEvents, changesAfter, endAfter }))
})

//資料: 新增a1(funAdd失敗, 引發error與warn紀錄)、a2, 變更m1, 刪除r1
let nw = [{ id: 'a1', hash: '1' }, { id: 'a2', hash: '2' }, { id: 'm1', hash: 'new' }]
let cur = [{ id: 'm1', hash: 'old' }, { id: 'r1', hash: '3' }]

w.fsCleanFolder(sc.fd)
let opt = {
    ...dirsOf(sc.fd),
    useShowLog: sc.useShowLog,
    funGetNew: async () => nw,
    funGetCurrent: async () => cur,
    funAdd: async (v) => {
        if (v.id === 'a1') {
            throw new Error('add failed')
        }
    },
}
if (!sc.noSrLog) {
    opt.srLog = srLog
}
let ev = await WDataScheduler(opt)

//normChange, 去掉change事件內之時間欄位
let normChange = (msg) => {
    let r = { ...msg }
    delete r.timeRunStart
    delete r.timeRunEnd
    delete r.timeRunSpent
    return r
}

//紀錄用監聽函數, 排於拋錯者之前, 作流程比對之基準
ev.on('change', (msg) => {
    changes.push(normChange(msg))
})
ev.on('end', (r) => {
    end = r
})

//拋錯之監聽函數, 依序註冊
for (let li of [].concat(sc.listener || [])) {
    let boom = (v) => {
        if (li.on === 'change' && li.pick !== 'all' && v.type !== li.pick) {
            return false
        }
        return true
    }
    let nThrown = 0
    let mkListenerErr = () => {
        nThrown++
        let msg = li.msg || 'listener broken password=pw-listener-kv'
        return new Error(li.seq ? `#${nThrown} ${msg}` : msg)
    }
    if (li.mode === 'sync' || li.mode === 'syncString') {
        ev.on(li.on, (v) => {
            if (boom(v)) {
                throw li.mode === 'sync' ? mkListenerErr() : mkListenerErr().message
            }
        })
    }
    else if (li.mode === 'async') {
        ev.on(li.on, async (v) => {
            if (boom(v)) {
                throw mkListenerErr()
            }
        })
    }
    else {
        ev.on(li.on, async (v) => {
            try {
                if (boom(v)) {
                    throw mkListenerErr()
                }
            }
            catch (err) {}
        })
    }
}
if (sc.errorListener) {
    let onError = (m) => {
        errorEvents.push({ fun: m.fun, name: m.name, msg: m.msg.message, args: m.args.map((v) => v.event || null) })
        if (sc.errorListener === 'throw' || sc.errorListener === 'reject') {
            throw new Error('error listener broken token=tk-errlistener')
        }
    }
    ev.on('error', sc.errorListener === 'reject' ? async (m) => onError(m) : onError)
}

//排於拋錯者之後之紀錄用監聽函數
if (sc.recordAfter) {
    ev.on('change', (msg) => {
        changesAfter.push(normChange(msg))
    })
    ev.on('end', (r) => {
        endAfter = r
    })
}
