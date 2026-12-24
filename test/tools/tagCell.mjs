import fs from 'fs'
import path from 'path'
import w from 'wsemi'
import { dirsOf, recordsOf, runRound } from './runScheduler.mjs'


//刪除防抖之任務狀態表(R-04 4, R-11)用之共用工具: 以〔tag有/無〕×〔完整任務有/無〕×〔觸發任務有/無〕(以'TAS'三碼表示, 如'001'為tag無、完整任務無、觸發任務有)為起點, 於刪除階段、新增階段、補掃各情境下取得其終點狀態; 完整任務為註記值者第2碼為'p'

//pending, 完整任務之註記值(R-11 1), 與src/WDataScheduler.mjs之hashPending相同
export let pending = '(pending)'

//keyCell, 狀態表所用之主鍵
export let keyCell = 'k'

//timeToleranceCell, 防抖容忍時間(毫秒), 取大值使新寫之tag不會於同輪被補掃釋放; 要使tag到期以ageTag改寫其時間
export let timeToleranceCell = 60000

//tagOld, 已到期之tag內容(格式同addTagCore所寫: time為now2str格式, hash為空字串)
export let tagOld = JSON.stringify({ time: '2000-01-01T00:00:00+08:00', hash: '' })

//itemOf
export let itemOf = (id) => ({ id, hash: `h-${id}` })

//labels, 八種起點狀態(依T、A、S由小到大)
export let labels = ['000', '001', '010', '011', '100', '101', '110', '111']

//fpTagOf
export let fpTagOf = (fd, id = keyCell) => `${dirsOf(fd).fdTagRemove}/${id}`

//seed, 依狀態字串建立起點; tag內容為當下時間(未到期), 完整任務與觸發任務之hash為固定字串
export let seed = (fd, label, id = keyCell) => {
    w.fsCreateFolder(fd)
    w.fsCreateFolder(dirsOf(fd).fdTagRemove)
    let rec = recordsOf(fd)
    if (label[1] === '1') {
        rec.actual.set(id, 'hA')
    }
    if (label[2] === '1') {
        rec.trigger.set(id, 'hS')
    }
    if (label[0] === '1') {
        fs.writeFileSync(fpTagOf(fd, id), JSON.stringify({ time: w.now2str(), hash: '' }), 'utf8')
    }
}

//stateOf, 目前之'TAS'三碼
export let stateOf = (fd, id = keyCell) => {
    let rec = recordsOf(fd)
    let t = fs.existsSync(fpTagOf(fd, id)) ? '1' : '0'
    let hash = rec.actual.get(id)
    let a = hash === pending ? 'p' : hash !== '' ? '1' : '0'
    let s = rec.trigger.get(id) !== '' ? '1' : '0'
    return `${t}${a}${s}`
}

//ageTag, 使tag(若存在)到期
export let ageTag = (fd, id = keyCell) => {
    if (fs.existsSync(fpTagOf(fd, id))) {
        fs.writeFileSync(fpTagOf(fd, id), tagOld, 'utf8')
    }
}

//dataOf, 資料情境: del(主鍵於既有數據不在最新數據), add(於最新數據不在既有數據), gone(兩者皆無, 如使用端funRemove後既有數據已不含該筆), alive(兩者皆有且相同)
export let dataOf = (mode, id = keyCell) => {
    let keep = itemOf('keep')
    let x = itemOf(id)
    let m = {
        del: { funGetNew: async() => [keep], funGetCurrent: async() => [keep, x] },
        add: { funGetNew: async() => [keep, x], funGetCurrent: async() => [keep] },
        gone: { funGetNew: async() => [keep], funGetCurrent: async() => [keep] },
        alive: { funGetNew: async() => [keep, x], funGetCurrent: async() => [keep, x] },
    }
    return m[mode]
}

//round, 執行一輪(啟用刪除防抖, 使用端函數成功)
export let round = async(fd, mode, o = {}, id = keyCell) => {
    return runRound(fd, { timeToleranceRemove: timeToleranceCell, ...dataOf(mode, id), funAdd: async() => {}, funModify: async() => {}, funRemove: async() => {}, ...o })
}

//settle, 連續數輪(每輪前使tag到期)不給差異, 觀察狀態收斂至何處; 兩輪涵蓋〔第1輪補寫tag, 到期後第2輪釋放〕, 既有tag者第1輪即釋放
export let settle = async(fd, id = keyCell, n = 2) => {
    for (let i = 0; i < n; i++) {
        ageTag(fd, id)
        await round(fd, 'gone')
    }
    return stateOf(fd, id)
}

//failOn, 令fs[name]對符合條件之路徑拋錯(模擬磁碟滿、I/O錯誤等非占用類錯誤, 不觸發重試等待), 回傳還原函數; 比對之引數位置: renameSync為目的路徑(第2個), 其餘為第1個
export let failOn = (name, isTarget, code) => {
    let ori = fs[name]
    let idx = name === 'renameSync' ? 1 : 0
    fs[name] = function(...args) {
        if (isTarget(path.resolve(String(args[idx])))) {
            throw Object.assign(new Error(`mock ${name}`), { code })
        }
        return ori.apply(this, args)
    }
    return () => {
        fs[name] = ori
    }
}

//itemBreakAfterCompare, 一筆於比對完成後讀取其主鍵即拋出err之數據, 供造出收斂步驟整體失敗; 放入兩份數據(內容相同)並以onChange為追加之change監聽函數
export let itemBreakAfterCompare = (err) => {
    let broken = false
    let item = {
        get id() {
            if (broken) {
                throw err
            }
            return 'bad'
        },
        hash: 'h',
    }
    let onChange = (v) => {
        if (v.event === 'proc-compare' && v.msg === 'done') {
            broken = true
        }
    }
    return { item, onChange }
}

//isTagFile, 路徑為該主鍵之tag檔, 或其原子寫入之暫存檔(舊版直接寫目標檔, 新版寫同夾暫存檔再改名)
export let isTagFile = (fd, id = keyCell) => {
    let fp = path.resolve(fpTagOf(fd, id))
    return (p) => p === fp || (p.startsWith(`${fp}.`) && p.endsWith('.tmp'))
}

//isActualRecord, 路徑為完整任務之紀錄檔
export let isActualRecord = (fd) => {
    let fp = path.resolve(`${dirsOf(fd).fdTaskCpActualSrc}/fpHash.json`)
    return (p) => p === fp
}

//brief, 一輪結果之摘要(失敗項之主鍵、模式、訊息與error事件訊息)
export let brief = (r) => {
    return {
        failed: r.endArg.failed.map((v) => `${v.mode}:${v.id}:${v.msg}`),
        success: r.endArg.success,
        errors: r.msLog.error.map((v) => v.msg),
    }
}

//scenarios, 情境名稱: 起點狀態seed後, 於指定階段執行一輪(可注入失敗), 再連續數輪不給差異(settle)取終點
//  delOk: 刪除階段(既有數據有、最新數據無)成功
//  delTagFail: 刪除階段, 寫tag失敗(fs.writeFileSync於tag檔或其暫存檔拋ENOSPC; 新建與重寫皆然)
//  delRemoveFail: 刪除階段, 移除完整任務失敗(完整任務紀錄之改名拋ENOSPC)
//  delBothFail: 刪除階段, 移除完整任務失敗, 且還原(刪除本次新建之tag)亦失敗(fs.unlinkSync於tag檔拋EIO)
//  addOk: 新增階段(最新數據有、既有數據無)成功
//  addReleaseFail: 新增階段, 釋放自己之tag失敗(fs.unlinkSync於tag檔拋EIO), 其後下一輪(差異仍在, 無注入)重試
//  sweep: 不執行階段, 只連續數輪不給差異(補掃)
export let scenarioNames = ['delOk', 'delTagFail', 'delRemoveFail', 'delBothFail', 'addOk', 'addReleaseFail', 'sweep']

//runScenario, 回傳{ first: 第1輪後之狀態, r1: 第1輪摘要, second: (addReleaseFail)第2輪後之狀態, r2, final: settle後之狀態 }
export let runScenario = async(fd, name, label) => {
    seed(fd, label)

    let out = { first: label, r1: null, second: null, r2: null, final: '' }

    let withFail = async(restores, mode) => {
        let r = null
        try {
            r = await round(fd, mode)
        }
        finally {
            for (let restore of restores) {
                restore()
            }
        }
        return r
    }

    if (name === 'delOk') {
        out.r1 = brief(await round(fd, 'del'))
    }
    else if (name === 'delTagFail') {
        out.r1 = brief(await withFail([failOn('writeFileSync', isTagFile(fd), 'ENOSPC')], 'del'))
    }
    else if (name === 'delRemoveFail') {
        out.r1 = brief(await withFail([failOn('renameSync', isActualRecord(fd), 'ENOSPC')], 'del'))
    }
    else if (name === 'delBothFail') {
        out.r1 = brief(await withFail([failOn('renameSync', isActualRecord(fd), 'ENOSPC'), failOn('unlinkSync', isTagFile(fd), 'EIO')], 'del'))
    }
    else if (name === 'addOk') {
        out.r1 = brief(await round(fd, 'add'))
    }
    else if (name === 'addReleaseFail') {
        out.r1 = brief(await withFail([failOn('unlinkSync', isTagFile(fd), 'EIO')], 'add'))
        out.first = stateOf(fd)
        out.r2 = brief(await round(fd, 'add'))
        out.second = stateOf(fd)
    }
    else if (name !== 'sweep') {
        throw new Error(`invalid scenario[${name}]`)
    }

    if (name !== 'sweep' && name !== 'addReleaseFail') {
        out.first = stateOf(fd)
    }

    out.final = await settle(fd)

    return out
}
