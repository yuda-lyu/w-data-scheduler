import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import { dirsOf, recordsOf, runRound } from './runScheduler.mjs'
import { fpTagOf, stateOf, itemOf, timeToleranceCell, pending } from './tagCell.mjs'
import { withDate } from './mockEnv.mjs'


//收斂步驟(R-11)之共用工具: 使用端數據以world表示, 使用端函數真的改動其既有數據, 使各輪之間之差異與實際使用相同

//tol, 容許時間; tBase, 第1輪之時刻(各輪以固定時刻執行, 到期與否只取決於所給之時刻)
export let tol = timeToleranceCell
export let tBase = new Date('2024-01-01T00:00:00Z').getTime()

//hashOf, 新增與變更階段所寫之紀錄內容
export let hashOf = (item) => w.str2b64(JSON.stringify(item))

//mkWorld, hasNew與hasCur為主鍵id是否在最新數據與既有數據; itemCur為既有數據之該筆(預設與最新者相同); calls為使用端函數被呼叫之紀錄; dead為模擬行程已中止
export let mkWorld = (hasNew, hasCur, id = 'k', itemCur = itemOf(id)) => {
    return {
        src: [itemOf('keep'), ...(hasNew ? [itemOf(id)] : [])],
        cur: [itemOf('keep'), ...(hasCur ? [itemCur] : [])],
        calls: [],
        dead: false,
    }
}

//seedAt, 依'TAS'三碼建立起點(A為'p'者完整任務為註記值): tag之時間為t, 兩紀錄之內容預設為該筆之hash
export let seedAt = (fd, label, t, id = 'k', { hashActual = hashOf(itemOf(id)), hashTrigger = hashOf(itemOf(id)) } = {}) => {
    w.fsCreateFolder(dirsOf(fd).fdTagRemove)
    let rec = recordsOf(fd)
    if (label[1] !== '0') {
        rec.actual.set(id, label[1] === 'p' ? pending : hashActual)
    }
    if (label[2] === '1') {
        rec.trigger.set(id, hashTrigger)
    }
    if (label[0] === '1') {
        fs.writeFileSync(fpTagOf(fd, id), JSON.stringify({ time: new Date(t).toISOString().slice(0, 19) + 'Z', hash: '' }), 'utf8')
    }
}

//optOf, 以world為使用端數據之設定; save於每次改動既有數據後呼叫
export let optOf = (world, save = () => {}) => {
    let put = (v) => [...world.cur.filter((x) => x.id !== v.id), v]
    let act = (mode, fun) => async (v) => {
        if (world.dead) {
            throw new Error('mock aborted')
        }
        world.calls.push(`${mode} ${v.id}`)
        world.cur = fun(v)
        save()
    }
    return {
        timeToleranceRemove: tol,
        funGetNew: async () => world.src.map((v) => ({ ...v })),
        funGetCurrent: async () => world.cur.map((v) => ({ ...v })),
        funAdd: act('add', put),
        funModify: act('modify', put),
        funRemove: act('remove', (v) => world.cur.filter((x) => x.id !== v.id)),
    }
}

//roundAt, 於時刻t執行一輪
export let roundAt = (t, fd, world, opt = {}, o = {}) => withDate(() => t, () => runRound(fd, { ...optOf(world), ...opt }, o))

//eventsOf, 該主鍵之事件(逐項處理、收斂步驟與補掃), 格式為'<階段>:<msg>', 錯誤者階段後加'-error'; 欄位from不合者(收斂步驟與補掃須為'debounce', 逐項處理不帶)末尾加'(from?)', 使各案之比對轉紅
export let eventsOf = (r, id = 'k') => {
    let m = {
        'proc-add-callfun-add': 'add',
        'proc-remove-callfun-remove': 'remove',
        'proc-diff-callfun-modify': 'modify',
        'proc-retake-remove': 'retake',
        'proc-coreRetake': 'retake',
    }
    return r.msChange.filter((v) => String(v.id) === String(id) && m[v.event]).map((v) => {
        let okFrom = m[v.event] === 'retake' ? v.from === 'debounce' : !('from' in v)
        return `${m[v.event]}${v.type === 'error' ? '-error' : ''}:${v.msg}${okFrom ? '' : '(from?)'}`
    })
}

//snapOf, 該主鍵之狀態與兩紀錄之內容
export let snapOf = (fd, id = 'k') => {
    let rec = recordsOf(fd)
    return { state: stateOf(fd, id), actual: rec.actual.get(id), trigger: rec.trigger.get(id) }
}

//hookWrites, 攔截fd內之寫檔點(寫暫存檔、改名、刪檔), 依序編號(自1起), 於每次執行前呼叫onWrite(n, 名稱); onWrite拋錯即為該次寫入失敗而不執行; 回傳還原函數
export let hookWrites = (fd, onWrite) => {
    let root = path.resolve(fd) + path.sep
    let oris = {}
    let n = 0
    for (let name of ['writeFileSync', 'renameSync', 'unlinkSync', 'rmSync']) {
        let ori = fs[name]
        oris[name] = ori
        fs[name] = function(...args) {
            if (path.resolve(String(args[0])).startsWith(root)) {
                n++
                onWrite(n, name)
            }
            return ori.apply(this, args)
        }
    }
    return () => {
        Object.assign(fs, oris)
    }
}

//faultAt, 於第at個寫檔點植入失敗後執行fun: mode為'once'者只該次失敗; 為'abort'者自該次起全部寫入與使用端函數皆不執行, 等同行程於該次寫入之前中止(其後磁碟內容與使用端數據不再改變); 回傳是否到達該寫檔點
export let faultAt = async (fd, world, at, mode, fun) => {
    let hit = false
    let restore = hookWrites(fd, (n, name) => {
        if (n === at || (mode === 'abort' && n > at)) {
            hit = true
            world.dead = mode === 'abort'
            throw Object.assign(new Error(`mock ${name}`), { code: 'EIO' })
        }
    })
    try {
        await fun()
    }
    finally {
        restore()
        world.dead = false
    }
    return hit
}
