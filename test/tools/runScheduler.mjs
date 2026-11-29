import w from 'wsemi'
import fsTaskCp from 'wsemi/src/fsTaskCp.mjs'
import WDataScheduler from '../../src/WDataScheduler.mjs'


//dirsOf, 單一案例之三個資料夾
export let dirsOf = (fd) => {
    return {
        fdTagRemove: `${fd}/tagRemove`,
        fdTaskCpActualSrc: `${fd}/taskCpActualSrc`,
        fdTaskCpSrc: `${fd}/taskCpSrc`,
    }
}


//recordsOf, 單一案例之任務狀態紀錄(actual: 完整任務, trigger: 觸發任務), 供讀寫紀錄; 紀錄資料夾無法使用或讀寫失敗時fsTaskCp拋錯
export let recordsOf = (fd) => {
    let { fdTaskCpActualSrc, fdTaskCpSrc } = dirsOf(fd)
    return {
        actual: fsTaskCp(fdTaskCpActualSrc, fdTaskCpActualSrc).buildSrc(),
        trigger: fsTaskCp(fdTaskCpSrc, fdTaskCpSrc).buildSrc(),
    }
}


//hasTrigger, 觸發任務(fdTaskCpSrc)內是否仍有該主鍵
export let hasTrigger = (fd, id) => {
    return recordsOf(fd).trigger.get(id) !== ''
}


//rmTime, 移除紀錄內之執行時間欄位
let rmTime = (v) => {
    let r = { ...v }
    delete r.timeRunStart
    delete r.timeRunEnd
    delete r.timeRunSpent
    return r
}


//runRound, 執行一輪偵測, 以end事件同步(不以延時); 回傳change事件、srLog紀錄、console.log引數與end結果
//o.onChange為追加之change監聽函數(排在紀錄用監聽函數之後)
export let runRound = async (fd, opt = {}, o = {}) => {

    let msChange = []
    let msLog = { info: [], warn: [], error: [] }
    let msConsole = []
    let srLog = {
        info: (v) => {
            msLog.info.push(rmTime(v))
        },
        warn: (v) => {
            msLog.warn.push(rmTime(v))
        },
        error: (v) => {
            msLog.error.push(rmTime(v))
        },
    }

    w.fsCreateFolder(fd)

    let endArg = null
    let consoleLogOri = console.log
    console.log = (...args) => {
        msConsole.push(args)
    }
    try {
        let pm = w.genPm()
        let ev = await WDataScheduler({ ...dirsOf(fd), srLog, useShowLog: false, ...opt })
        ev.on('change', (msg) => {
            msChange.push(rmTime(msg))
        })
        if (o.onChange) {
            ev.on('change', o.onChange)
        }
        ev.on('end', (r) => {
            endArg = r
            pm.resolve()
        })
        await pm
    }
    finally {
        console.log = consoleLogOri
    }

    return { msChange, msLog, msConsole, endArg }
}
