import fs from 'fs'
import get from 'lodash-es/get.js'
import size from 'lodash-es/size.js'
import iseobj from 'wsemi/src/iseobj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isp0int from 'wsemi/src/isp0int.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import ispm from 'wsemi/src/ispm.mjs'
import cdbl from 'wsemi/src/cdbl.mjs'
import str2b64 from 'wsemi/src/str2b64.mjs'
import ltdtDiffByKey from 'wsemi/src/ltdtDiffByKey.mjs'
import now2str from 'wsemi/src/now2str.mjs'
import evem from 'wsemi/src/evem.mjs'
import evEmit from 'wsemi/src/evEmit.mjs'
import istimeTZ from 'wsemi/src/istimeTZ.mjs'
import pmSeries from 'wsemi/src/pmSeries.mjs'
import delay from 'wsemi/src/delay.mjs'
import waitFun from 'wsemi/src/waitFun.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import maskDiagErr from 'wsemi/src/maskDiagErr.mjs'
import fsIsFile from 'wsemi/src/fsIsFile.mjs'
import fsIsFolder from 'wsemi/src/fsIsFolder.mjs'
import fsDeleteFile from 'wsemi/src/fsDeleteFile.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsTaskCp from 'wsemi/src/fsTaskCp.mjs'
import fsTreeFolder from 'wsemi/src/fsTreeFolder.mjs'
import isFileName from 'wsemi/src/isFileName.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import ot from 'dayjs'


/**
 * 基於檔案之數據變更驅動任務建構器
 *
 * 每輪依序取得最新數據與既有數據、比對差異，再逐項呼叫funRemove、funAdd、funModify。逐項處理中任一項失敗（函數同步拋錯、回傳之Promise被reject，或函數成功而其後任務狀態更新失敗）不中止本輪：其餘項照常處理，該項記錄error事件並列入本輪結果之failed，逐項處理結束後另發出1筆warn事件fail-items-stage-main。失敗項之任務狀態不更新，只要funGetCurrent未將其視為已完成，下輪仍比對出差異而重試，故funRemove、funAdd、funModify須可重複執行。取清單與比對階段（funAfterStart、funGetNew、funGetCurrent、比對）之錯誤則取消本輪，不進入逐項處理
 *
 * 任務狀態紀錄(fdTaskCpActualSrc、fdTaskCpSrc)以wsemi之fsTaskCp讀寫：資料夾無法建立或使用者(如該位置已是檔案)，本函數回傳之Promise於建構時即reject(Error訊息為'invalid fdTaskCpActualSrc: can not be created or used as a folder'或'invalid fdTaskCpSrc: can not be created or used as a folder'，系統錯誤碼設於code，不帶路徑)，不進行偵測；其後紀錄讀取、解析或寫入失敗者，逐項處理階段該項記為失敗，刪除防抖之補掃階段記錄該tag之error事件
 *
 * 啟用刪除防抖(timeToleranceRemove>0)時主鍵值用作刪除tag之檔名，須通過wsemi之isFileName(依執行平台之規則：不含'/'與反斜線、不為'.'與'..'；Windows另不含冒號、< > " | ? *與控制字元)且組得之路徑位於fdTagRemove內。不合者：新增與刪除階段仍呼叫funAdd或funRemove，但不更新任務狀態、不讀寫刪任何tag檔，該項列入failed(msg為'failed to update task state'，該項error事件之msg為固定詞彙'invalid key value for tag file'，不帶主鍵值)，其餘項照常處理；補掃遇不合之tag檔名記錄error事件並保留該檔。未啟用刪除防抖時不檢查主鍵值
 *
 * 本輪結果物件之格式為{ success: { add, modify, remove }, failed, msgCancel }：success之各陣列為處理成功之主鍵值；failed為失敗項陣列，各項為{ id, mode, event, msg }，id為主鍵值，mode為'add'、'modify'或'remove'，event為該階段之事件名，msg為固定詞彙（'funAdd failed'、'funModify failed'、'funRemove failed'或'failed to update task state'），原錯誤訊息只記於該項之error事件；msgCancel為本輪未進入逐項處理時之取消訊息（階段層級錯誤、'no data'、'no difference'等），否則為空字串。判定某項是否完成應以success為準，未列於success者一律視為未完成。funBeforeEnd與end事件之監聽函數各收到一份獨立之結果物件
 *
 * error事件(change事件與srLog.error)之msg為原錯誤訊息，其中之憑證（網址之帳密、password與token等鍵值對、Bearer）以wsemi之maskDiagText遮為***（超過20000字元者截斷）；useShowLog輸出至console之錯誤值以maskDiagErr遮罩，不含憑證且內容可檢查者原物件輸出，否則輸出同類別之遮罩副本
 *
 * change與end事件以wsemi(1.9.110以上)之evEmit逐一派發：監聽函數同步拋錯，或其回傳之原生Promise被reject(如async監聽函數)，皆不中止偵測流程亦不使行程結束，其餘監聽函數照常呼叫，每個拋出值各通報1次(reject者於派發之後通報)；使用端改寫回傳物件之emit者除外(拋錯者之後者不被呼叫，reject不攔截)。有監聽回傳物件之error事件者，由其收到{ fun: 'listener', name, msg, args }(msg為拋出之原值，args為該次派發之參數)；否則於srLog.error紀錄{ event: 'listener-error', name, msg }(msg遮憑證)，useShowLog時console輸出'change listener failed'或'end listener failed'與遮罩後之錯誤；error監聽函數本身亦拋錯或reject時，每個失敗之error監聽函數使原錯誤與其錯誤各紀錄1筆(後者name為'error'；其拋出或reject之值為undefined者只紀錄原錯誤)
 *
 * @param {Object} [opt={}] 輸入設定物件，預設{}
 * @param {String} [opt.keyId='keyId'] 輸入各筆數據之主鍵字串，預設'keyId'
 * @param {String} [opt.fdTagRemove='./_tagRemove'] 輸入暫存標記為刪除數據資料夾字串，預設'./_tagRemove'
 * @param {String} [opt.fdTaskCpActualSrc='./_taskCpActualSrc'] 輸入儲存來源端之完整任務狀態資料夾字串，預設'./_taskCpActualSrc'
 * @param {String} [opt.fdTaskCpSrc='./_taskCpSrc'] 輸入儲存來源端之觸發任務狀態資料夾字串，預設'./_taskCpSrc'
 * @param {Object} [opt.srLog=null] 輸入事件紀錄物件，需提供函數info、warn與error，各接收一紀錄物件，供偵測數據變更時紀錄各階段事件，未提供時不進行紀錄，其中warn用於本輪有逐項處理失敗項時之彙總紀錄（事件fail-items-stage-main，欄位numFail、items與msg）；各函數可為async函數，不等待其完成，同步拋錯或回傳之Promise(含thenable)被reject皆接住而不影響偵測流程，useShowLog為true時於console輸出固定訊息'srLog.info failed'、'srLog.warn failed'或'srLog.error failed'(不回顯原錯誤)，預設null
 * @param {Boolean} [opt.useShowLog=true] 輸入是否於偵測過程將錯誤與取消訊息輸出至console布林值，預設true
 * @param {Function} [opt.funGetNew=null] 輸入取得最新數據之hash數據處理函數，須回傳資料陣列(可為async函數，await後須為陣列)，回傳非陣列(含undefined與null)視為錯誤，記錄錯誤事件(訊息不帶回傳值)並取消本輪，不進行比對與後續連動處理，為必須，預設null
 * @param {Function} [opt.funGetCurrent=null] 輸入取得既有數據之hash數據處理函數，須回傳資料陣列(可為async函數，await後須為陣列)，首次執行尚無既有數據時須回傳空陣列[]，回傳非陣列(含undefined與null)視為錯誤，記錄錯誤事件(訊息不帶回傳值)並取消本輪，不進行比對與後續連動處理，不會視同空陣列，為必須，預設null
 * @param {Function} [opt.funAdd=null] 輸入當有新資料時，需要連動處理之函數，接收該筆新資料，可為async函數，須可重複執行；拋錯或reject時僅該筆失敗，其餘照常處理；未給予時各筆視為成功，預設null
 * @param {Function} [opt.funModify=null] 輸入當有資料需更新時，需要連動處理之函數，接收該筆最新資料，可為async函數，須可重複執行；拋錯或reject時僅該筆失敗，其餘照常處理；未給予時各筆視為成功，預設null
 * @param {Function} [opt.funRemove=null] 輸入當有資料需刪除時，需要連動處理之函數，接收該筆既有資料，可為async函數，須可重複執行；拋錯或reject時僅該筆失敗，其餘照常處理；未給予時各筆視為成功，預設null
 * @param {Function} [opt.funAfterStart=null] 輸入偵測程序剛開始啟動時，需要處理之函數，預設null
 * @param {Function} [opt.funBeforeEnd=null] 輸入偵測程序要結束前，需要處理之函數，不論前面各階段有無錯誤皆會呼叫，接收本輪結果物件{ success, failed, msgCancel }（格式見上方說明），可為async函數，預設null
 * @param {Number} [opt.timeToleranceRemove=0] 輸入刪除任務之防抖時長，單位ms，預設0，代表不使用；使用時各刪除tag檔(位於fdTagRemove第1層，檔名為主鍵值)逐一檢查，單一tag失敗(檔名不合主鍵值規則、內容不可解析、時間缺漏或無效、讀取或刪除失敗、任務狀態紀錄讀寫失敗)記錄error事件(eventNameProcCoreRetake，欄位含主鍵、from: 'debounce'與msg，時間缺漏或無效之msg為固定詞彙'invalid time in tag file'、tag檔刪除失敗者為'failed to delete tag file')後續處理其他tag，失敗之tag檔保留原狀(不刪除、不改寫)且不移除其觸發任務，每輪重新回報，須由使用者修正或移除該檔；tag檔內容為{ time, hash }，time須為YYYY-MM-DDTHH:mm:ss加Z或±HH:mm之字串。待刪之項目再次出現而funAdd成功時，直接刪除其tag檔(不讀取內容)而取消待刪
 * @param {String} [opt.eventNameProcCallfunGetNew='proc-callfun-getNew'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-callfun-getNew'
 * @param {String} [opt.eventNameProcCallfunGetCurrent='proc-callfun-getCurrent'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-callfun-getCurrent'
 * @param {String} [opt.eventNameProcCompare='proc-compare'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-compare'
 * @param {String} [opt.eventNameProcAddCallfunAdd='proc-add-callfun-add'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-add-callfun-add'
 * @param {String} [opt.eventNameProcDiffCallfunModify='proc-diff-callfun-modify'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-diff-callfun-modify'
 * @param {String} [opt.eventNameProcRemoveCallfunRemove='proc-remove-callfun-remove'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-remove-callfun-remove'
 * @param {String} [opt.eventNameProcCallfunAfterStart='proc-callfun-afterStart'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-callfun-afterStart'
 * @param {String} [opt.eventNameProcCallfunBeforeEnd='proc-callfun-beforeEnd'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-callfun-beforeEnd'
 * @param {String} [opt.eventNameProcCoreDetect='proc-coreDetect'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-coreDetect'
 * @param {String} [opt.eventNameProcRetakeRemove='proc-retake-remove'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-retake-remove'
 * @param {String} [opt.eventNameProcCoreRetake='proc-coreRetake'] 輸入觸發事件與紀錄log事件名稱字串，預設'proc-coreRetake'
 * @returns {Object} 回傳事件物件，可呼叫函數on監聽change與end事件，end事件之監聽函數接收本輪結果物件（同funBeforeEnd所接收者之內容）；另可監聽error事件接收change與end監聽函數之錯誤(同步拋出或reject，見上方說明)
 * @example
 *
 * import w from 'wsemi'
 * import WDataScheduler from './src/WDataScheduler.mjs'
 *
 * //fdTagRemove
 * let fdTagRemove = './_tagRemove'
 * w.fsCleanFolder(fdTagRemove)
 *
 * //fdTaskCpActualSrc
 * let fdTaskCpActualSrc = './_taskCpActualSrc'
 * w.fsCleanFolder(fdTaskCpActualSrc)
 *
 * //fdTaskCpSrc
 * let fdTaskCpSrc = './_taskCpSrc'
 * w.fsCleanFolder(fdTaskCpSrc)
 *
 * //funGetNew
 * let funGetNew = async() => {
 *     let items = [
 *         {
 *             'id': '114115',
 *             'hash': 'abc',
 *         },
 *     ]
 *     return items
 * }
 *
 * //funGetCurrent
 * let funGetCurrent = async() => {
 *     let items = [
 *         {
 *             'id': '114115',
 *             'hash': 'abc',
 *         },
 *         {
 *             'id': '114116',
 *             'hash': 'def',
 *         },
 *     ]
 *     return items
 * }
 *
 * //funRemove
 * let funRemove = async(v) => {
 *     //do somethings
 * }
 *
 * //funAdd
 * let funAdd = async(v) => {
 *     //do somethings
 * }
 *
 * //funModify
 * let funModify = async(v) => {
 *     //do somethings
 * }
 *
 * let opt = {
 *     fdTagRemove,
 *     fdTaskCpActualSrc,
 *     fdTaskCpSrc,
 *     funGetNew,
 *     funGetCurrent,
 *     funRemove,
 *     funAdd,
 *     funModify,
 * }
 * let ev = await WDataScheduler(opt)
 *     .catch((err) => {
 *         console.log(err)
 *     })
 * ev.on('change', (msg) => {
 *     delete msg.type
 *     delete msg.timeRunStart
 *     delete msg.timeRunEnd
 *     delete msg.timeRunSpent
 *     console.log('change', msg)
 * })
 * // change { event: 'start', msg: 'running...' }
 * // change { event: 'proc-callfun-getNew', msg: 'start...' }
 * // change { event: 'proc-callfun-getNew', num: 2, msg: 'done' }
 * // change { event: 'proc-callfun-getCurrent', msg: 'start...' }
 * // change { event: 'proc-callfun-getCurrent', num: 1, msg: 'done' }
 * // change { event: 'proc-compare', msg: 'start...' }
 * // change {
 * //   event: 'proc-compare',
 * //   numRemove: 0,
 * //   numAdd: 1,
 * //   numModify: 0,
 * //   numSame: 1,
 * //   msg: 'done'
 * // }
 * // change { event: 'proc-add-callfun-add', id: '114116', msg: 'start...' }
 * // change { event: 'proc-add-callfun-add', id: '114116', msg: 'done' }
 * // change { event: 'end', msg: 'done' }
 *
 */
let WDataScheduler = async(opt = {}) => {

    //keyId
    let keyId = get(opt, 'keyId')
    if (!isestr(keyId)) {
        keyId = `id`
    }

    //fdTagRemove, 暫存標記為刪除數據資料夾
    let fdTagRemove = get(opt, 'fdTagRemove')
    if (!isestr(fdTagRemove)) {
        fdTagRemove = './_tagRemove'
    }

    //fdTaskCpActualSrc, 儲存完整任務狀態資料夾
    let fdTaskCpActualSrc = get(opt, 'fdTaskCpActualSrc')
    if (!isestr(fdTaskCpActualSrc)) {
        fdTaskCpActualSrc = './_taskCpActualSrc'
    }
    if (!fsIsFolder(fdTaskCpActualSrc)) {
        fsCreateFolder(fdTaskCpActualSrc)
    }

    //fdTaskCpSrc, 儲存觸發任務狀態資料夾
    let fdTaskCpSrc = get(opt, 'fdTaskCpSrc')
    if (!isestr(fdTaskCpSrc)) {
        fdTaskCpSrc = './_taskCpSrc'
    }
    if (!fsIsFolder(fdTaskCpSrc)) {
        fsCreateFolder(fdTaskCpSrc)
    }

    //funGetNew
    let funGetNew = get(opt, 'funGetNew')
    if (!isfun(funGetNew)) {
        throw new Error(`invalid funGetNew`)
    }

    //funGetCurrent
    let funGetCurrent = get(opt, 'funGetCurrent')
    if (!isfun(funGetCurrent)) {
        throw new Error(`invalid funGetCurrent`)
    }

    //funAdd
    let funAdd = get(opt, 'funAdd')

    //funModify
    let funModify = get(opt, 'funModify')

    //funRemove
    let funRemove = get(opt, 'funRemove')

    //funAfterStart
    let funAfterStart = get(opt, 'funAfterStart')

    //funBeforeEnd
    let funBeforeEnd = get(opt, 'funBeforeEnd')

    // //timeToleranceAdd
    // let timeToleranceAdd = get(opt, 'timeToleranceAdd')
    // if (!isp0int(timeToleranceAdd)) {
    //     timeToleranceAdd = 60 * 60 * 1000
    // }
    // timeToleranceAdd = cdbl(timeToleranceAdd)

    // //timeToleranceModify
    // let timeToleranceModify = get(opt, 'timeToleranceModify')
    // if (!isp0int(timeToleranceModify)) {
    //     timeToleranceModify = 60 * 60 * 1000
    // }
    // timeToleranceModify = cdbl(timeToleranceModify)

    //timeToleranceRemove
    let timeToleranceRemove = get(opt, 'timeToleranceRemove')
    if (!isp0int(timeToleranceRemove)) {
        timeToleranceRemove = 0
    }
    timeToleranceRemove = cdbl(timeToleranceRemove)

    //延遲偵測是否創建資料夾
    // if (timeToleranceModify >= 0 && !fsIsFolder(fdTagModify)) {
    //     fsCreateFolder(fdTagModify)
    // }
    if (timeToleranceRemove > 0 && !fsIsFolder(fdTagRemove)) {
        fsCreateFolder(fdTagRemove)
    }

    //genTaskCp, 建立任務狀態紀錄(因不使用偵測端, 故設定fdTar=fdSrc); 紀錄資料夾無法建立或使用時(fsTaskCp拋錯)於建構時即拋固定訊息(不帶路徑, 系統錯誤碼設於code), 否則各項紀錄之讀寫皆失敗
    let genTaskCp = (fd, name) => {
        try {
            return fsTaskCp(fd, fd)
        }
        catch (err) {
            let e = new Error(`invalid ${name}: can not be created or used as a folder`)
            if (err.code !== undefined) {
                e.code = err.code
            }
            throw e
        }
    }

    //otkActual, otk
    let otkActual = genTaskCp(fdTaskCpActualSrc, 'fdTaskCpActualSrc')
    let otk = genTaskCp(fdTaskCpSrc, 'fdTaskCpSrc')

    //eventNameProcCallfunGetNew
    let eventNameProcCallfunGetNew = get(opt, 'eventNameProcCallfunGetNew')
    if (!isestr(eventNameProcCallfunGetNew)) {
        eventNameProcCallfunGetNew = 'proc-callfun-getNew'
    }

    //eventNameProcCallfunGetCurrent
    let eventNameProcCallfunGetCurrent = get(opt, 'eventNameProcCallfunGetCurrent')
    if (!isestr(eventNameProcCallfunGetCurrent)) {
        eventNameProcCallfunGetCurrent = 'proc-callfun-getCurrent'
    }

    //eventNameProcCompare
    let eventNameProcCompare = get(opt, 'eventNameProcCompare')
    if (!isestr(eventNameProcCompare)) {
        eventNameProcCompare = 'proc-compare'
    }

    //eventNameProcAddCallfunAdd
    let eventNameProcAddCallfunAdd = get(opt, 'eventNameProcAddCallfunAdd')
    if (!isestr(eventNameProcAddCallfunAdd)) {
        eventNameProcAddCallfunAdd = 'proc-add-callfun-add'
    }

    //eventNameProcDiffCallfunModify
    let eventNameProcDiffCallfunModify = get(opt, 'eventNameProcDiffCallfunModify')
    if (!isestr(eventNameProcDiffCallfunModify)) {
        eventNameProcDiffCallfunModify = 'proc-diff-callfun-modify'
    }

    //eventNameProcRemoveCallfunRemove
    let eventNameProcRemoveCallfunRemove = get(opt, 'eventNameProcRemoveCallfunRemove')
    if (!isestr(eventNameProcRemoveCallfunRemove)) {
        eventNameProcRemoveCallfunRemove = 'proc-remove-callfun-remove'
    }

    //eventNameProcCallfunAfterStart
    let eventNameProcCallfunAfterStart = get(opt, 'eventNameProcCallfunAfterStart')
    if (!isestr(eventNameProcCallfunAfterStart)) {
        eventNameProcCallfunAfterStart = 'proc-callfun-afterStart'
    }

    //eventNameProcCallfunBeforeEnd
    let eventNameProcCallfunBeforeEnd = get(opt, 'eventNameProcCallfunBeforeEnd')
    if (!isestr(eventNameProcCallfunBeforeEnd)) {
        eventNameProcCallfunBeforeEnd = 'proc-callfun-beforeEnd'
    }

    //eventNameProcCoreDetect
    let eventNameProcCoreDetect = get(opt, 'eventNameProcCoreDetect')
    if (!isestr(eventNameProcCoreDetect)) {
        eventNameProcCoreDetect = 'proc-coreDetect'
    }

    //eventNameProcRetakeRemove
    let eventNameProcRetakeRemove = get(opt, 'eventNameProcRetakeRemove')
    if (!isestr(eventNameProcRetakeRemove)) {
        eventNameProcRetakeRemove = 'proc-retake-remove'
    }

    //eventNameProcCoreRetake
    let eventNameProcCoreRetake = get(opt, 'eventNameProcCoreRetake')
    if (!isestr(eventNameProcCoreRetake)) {
        eventNameProcCoreRetake = 'proc-coreRetake'
    }

    //useShowLog
    let useShowLog = get(opt, 'useShowLog')
    if (!isbol(useShowLog)) {
        useShowLog = true
    }

    //ev
    let ev = evem()

    //srLog
    let srLog = get(opt, 'srLog', null)

    //warnSrLogFail, 使用端紀錄函數失效時之提示, 固定訊息不回顯原錯誤; console本身拋錯亦不得外拋(本函數亦於Promise之拒絕處理內呼叫)
    let warnSrLogFail = (level) => {
        if (useShowLog) {
            try {
                console.log(`srLog.${level} failed`)
            }
            catch (err) {}
        }
    }

    //callSrLog, 呼叫使用端紀錄函數srLog[level], 同步拋錯與回傳之Promise(含thenable)被reject皆接住, 不影響偵測流程亦不成為未處理之rejection; 不等待其完成
    let callSrLog = (level, args) => {
        try {
            let r = srLog[level](...args)
            if (r !== null && (typeof r === 'object' || typeof r === 'function')) {
                Promise.resolve(r).then(undefined, () => {
                    warnSrLogFail(level)
                })
            }
        }
        catch (err) {
            warnSrLogFail(level)
        }
    }

    //logListenerError, 紀錄事件監聽函數拋出之錯誤(err取自evEmit交給funLog之細節, 已由wsemi遮憑證): console(useShowLog)與srLog.error; 不派發change事件, 免拋錯之監聽函數遞迴
    let logListenerError = (name, err) => {
        if (useShowLog) {
            try {
                console.log(`${name} listener failed`, err)
            }
            catch (errConsole) {}
        }
        if (isfun(get(srLog, 'error'))) {
            callSrLog('error', [{ event: 'listener-error', name, msg: getErrorMessage(err) }])
        }
    }

    //reportListenerError, evEmit之funLog: 監聽函數同步拋錯或reject而未監聽error事件(detail.err), 或error監聽函數本身亦拋錯或reject(另有detail.err2)
    let reportListenerError = (label, safe, detail) => {
        logListenerError(get(detail, 'event'), get(detail, 'err'))
        let errOfError = get(detail, 'err2')
        if (errOfError !== undefined) {
            logListenerError('error', errOfError)
        }
    }

    //emitEv, 派發事件予使用端監聽函數, 以evEmit逐一呼叫並隔離各監聽函數之同步拋錯與原生Promise之reject(不中止偵測流程亦不使行程結束): 有監聽error事件者由evEmit交其處理, 否則經reportListenerError紀錄; 通知型(不給funSettle), 某監聽函數拋錯不影響其後者
    let emitEv = (name, msg) => {
        evEmit(ev, name, [msg], { tag: 'w-data-scheduler', funLog: reportListenerError })
    }

    //srLogInfo
    let srLogInfo = get(srLog, 'info', null)
    if (isfun(srLogInfo)) {
        srLogInfo = (...args) => {
            emitEv('change', { type: 'info', ...args[0] })
            callSrLog('info', args)
        }
    }
    else {
        srLogInfo = (...args) => {
            emitEv('change', { type: 'info', ...args[0] })
        }
    }

    //srLogWarn
    let srLogWarn = get(srLog, 'warn', null)
    if (isfun(srLogWarn)) {
        srLogWarn = (...args) => {
            emitEv('change', { type: 'warn', ...args[0] })
            callSrLog('warn', args)
        }
    }
    else {
        srLogWarn = (...args) => {
            emitEv('change', { type: 'warn', ...args[0] })
        }
    }

    //srLogError
    let srLogError = get(srLog, 'error', null)
    if (isfun(srLogError)) {
        srLogError = (...args) => {
            emitEv('change', { type: 'error', ...args[0] })
            callSrLog('error', args)
        }
    }
    else {
        srLogError = (...args) => {
            emitEv('change', { type: 'error', ...args[0] })
        }
    }

    //msgInvalidTagName, 主鍵值不可作為刪除tag檔名時之固定訊息(不帶主鍵值)
    let msgInvalidTagName = 'invalid key value for tag file'

    //getFpTag, 以主鍵值組tag檔路徑; 主鍵值須可作為單一檔名(wsemi isFileName, 依執行平台之規則)且組得之路徑嚴格位於tag資料夾內(wsemi isPathInside), 不合者拋固定訊息, 呼叫端不得對任何tag檔讀寫或刪除
    let getFpTag = (fdTag, fn) => {

        //check
        if (!isFileName(fn)) {
            throw new Error(msgInvalidTagName)
        }

        //fp
        let fp = `${fdTag}/${fn}`

        //check
        if (!isPathInside(fdTag, fp)) {
            throw new Error(msgInvalidTagName)
        }

        return fp
    }

    //addTagCore
    let addTagCore = async (mode, fn, hash = '') => {

        //fdTag
        let fdTag = ''
        if (mode === 'add') {
            // fdTag = fdTagAdd
            throw new Error(`does not support add`)
        }
        else if (mode === 'modify') {
            // fdTag = fdTagModify
            throw new Error(`does not support modify`)
        }
        else if (mode === 'remove') {
            fdTag = fdTagRemove
        }
        else {
            throw new Error(`invalid mode[${mode}]`)
        }

        //fp, 增加/變更/刪除清單資料夾內之檔案路徑
        let fp = getFpTag(fdTag, fn)

        // //check, 防抖要能刷新起算時間, 故要持續writeFileSync
        // if (fsIsFile(fp)) {
        //     return
        // }

        //o
        let o = {
            time: now2str(),
            hash,
        }

        //writeFileSync
        fs.writeFileSync(fp, JSON.stringify(o), 'utf8')

    }

    // //addTagAdd
    // let addTagAdd = async (fn) => {
    //     let r = await addTagCore('add', fn)
    //     return r
    // }

    // //addTagModify
    // let addTagModify = async (fn, hash) => {
    //     let r = await addTagCore('modify', fn, hash)
    //     return r
    // }

    //addTagRemove
    let addTagRemove = async (fn) => {
        let r = await addTagCore('remove', fn)
        return r
    }

    //checkTagCore
    let checkTagCore = async (mode, fn, opt = {}) => {

        //checkTime
        let checkTime = get(opt, 'checkTime')
        if (!isbol(checkTime)) {
            checkTime = true
        }

        //timeNow
        let timeNow = get(opt, 'timeNow')

        //fdTag, timeTolerance
        let fdTag = ''
        let timeTolerance = 0
        if (mode === 'add') {
            // fdTag = fdTagAdd
            // timeTolerance = timeToleranceAdd
            throw new Error(`does not support add`)
        }
        else if (mode === 'modify') {
            // fdTag = fdTagModify
            // timeTolerance = timeToleranceModify
            throw new Error(`does not support modify`)
        }
        else if (mode === 'remove') {
            fdTag = fdTagRemove
            timeTolerance = timeToleranceRemove
        }
        else {
            throw new Error(`invalid mode[${mode}]`)
        }

        //fp, 增加/變更/刪除清單資料夾內之檔案路徑
        let fp = getFpTag(fdTag, fn)

        //check, 預期要有檔案, 若無檔案無法讀取內容
        if (!fsIsFile(fp)) {
            return {
                b: false,
                msg: `fp[${fp}] is not a file`,
            }
        }

        //checkTime
        if (!checkTime) {
            return {
                b: true,
                msg: `fp[${fp}] exists`,
            }
        }

        //check
        if (!iseobj(timeNow)) {
            throw new Error(`invalid timeNow`) //預期調用checkTagCore時若checkTime=true就一定要給timeNow, 沒給就報錯確保程式一定要通過單元測試
        }

        //j
        let j = fs.readFileSync(fp, 'utf8')

        //o
        let o = JSON.parse(j)

        //time
        let time = get(o, 'time')

        //check, 時間缺漏或無效(非addTagCore以now2str所寫之格式YYYY-MM-DDTHH:mm:ss加Z或±HH:mm)視為無法判讀而拋錯, 不得比較成永不超時而靜默保留
        if (!istimeTZ(time)) {
            throw new Error(`invalid time in tag file`)
        }

        //ts
        let ts = ot(time)

        //te
        let te = timeNow

        //num
        let num = te.diff(ts, 'millisecond')

        //b
        let b = num >= timeTolerance
        // console.log(mode, fn, `num[${num}] >= timeTolerance[${timeTolerance}]`, b, 'checkTime', checkTime)
        if (b) {
            return {
                b,
                msg: `time difference[${num}] >= time tolerance[${timeTolerance}]`,
            }
        }
        else {
            return {
                b,
                msg: `allowable time difference`,
            }
        }
    }

    // //checkTagAdd
    // let checkTagAdd = async (fn, opt = {}) => {
    //     let r = await checkTagCore('add', fn, opt)
    //     return r
    // }

    // //checkTagModify
    // let checkTagModify = async (fn, opt = {}) => {
    //     let r = await checkTagCore('modify', fn, opt)
    //     return r
    // }

    //checkTagRemove
    let checkTagRemove = async (fn, opt = {}) => {
        let r = await checkTagCore('remove', fn, opt)
        return r
    }

    //releaseTagCore
    let releaseTagCore = async (mode, fn) => {

        //fdTag
        let fdTag = ''
        if (mode === 'add') {
            // fdTag = fdTagAdd
            throw new Error(`does not support add`)
        }
        else if (mode === 'modify') {
            // fdTag = fdTagModify
            throw new Error(`does not support modify`)
        }
        else if (mode === 'remove') {
            fdTag = fdTagRemove
        }
        else {
            throw new Error(`invalid mode[${mode}]`)
        }

        //fp, 增加/變更/刪除清單資料夾內之檔案路徑
        let fp = getFpTag(fdTag, fn)

        //check, 若有檔案才刪除
        if (!fsIsFile(fp)) {
            return
        }

        //fsDeleteFile, 釋放即取消待刪, 不讀取tag內容(內容無法判讀之tag亦直接刪除)
        let r = fsDeleteFile(fp)

        //check, 刪除失敗拋固定訊息(系統錯誤碼設於code)
        chkFsResult(r, 'failed to delete tag file')

    }

    // //releaseTagAdd
    // let releaseTagAdd = async (fn) => {
    //     let r = await releaseTagCore('add', fn)
    //     return r
    // }

    // //releaseTagModify
    // let releaseTagModify = async (fn) => {
    //     let r = await releaseTagCore('modify', fn)
    //     return r
    // }

    //releaseTagRemove
    let releaseTagRemove = async (fn) => {
        let r = await releaseTagCore('remove', fn)
        return r
    }

    //safeCall, 逐項處理階段之console輸出隔離, console拋錯不得影響該項之結果與其餘項之處理(srLog與事件派發已於callSrLog與emitEv隔離, 不拋錯)
    let safeCall = (fn) => {
        try {
            fn()
        }
        catch (err) {}
    }

    //resRound, 本輪結果: success為逐項處理成功之主鍵值, failed為逐項處理失敗之項, msgCancel為本輪未進入逐項處理之取消訊息
    let resRound = {
        success: {
            add: [],
            modify: [],
            remove: [],
        },
        failed: [],
        msgCancel: '',
    }

    //getResRound, 回傳本輪結果之副本, 各接收端所得互不影響
    let getResRound = () => {
        return {
            success: {
                add: [...resRound.success.add],
                modify: [...resRound.success.modify],
                remove: [...resRound.success.remove],
            },
            failed: resRound.failed.map((v) => {
                return { ...v }
            }),
            msgCancel: resRound.msgCancel,
        }
    }

    //failItem, 記錄逐項處理失敗之項, 不中止本輪(其餘項照常處理); msg為固定詞彙, 原錯誤訊息(遮憑證)僅記於error事件
    let failItem = (mode, event, id, msg, err) => {
        resRound.failed.push({ id, mode, event, msg })
        if (useShowLog) {
            safeCall(() => {
                console.log(maskDiagErr(err))
            })
        }
        srLogError({ event, [keyId]: id, msg: maskDiagText(getErrorMessage(err)) })
    }

    //cancelStageMain, 主階段取消(不進入逐項處理或無可處理者)
    let cancelStageMain = (msg) => {
        resRound.msgCancel = msg
        srLogInfo({ event: 'cancel-stage-main', msg })
    }

    //msgFailTaskState, 逐項處理中使用端函數成功而其後任務狀態更新失敗之固定訊息
    let msgFailTaskState = 'failed to update task state'

    //coreDetect
    let otkActualSrc = null
    let otkSrc = null
    let coreDetect = async() => {

        //因core執行初期ev尚未回傳給外部監聽, 故須delay延遲脫勾
        await delay(1)

        //ts
        let ts = ot()

        //calcTimeRun
        let calcTimeRun = () => {

            //te
            let te = ot()

            //s
            let s = te.diff(ts, 'second')

            //r
            let r = {
                timeRunStart: ts.format('YYYY-MM-DDTHH:mm:ssZ'),
                timeRunEnd: te.format('YYYY-MM-DDTHH:mm:ssZ'),
                timeRunSpent: `${s}s`,
            }

            return r
        }

        srLogInfo({ event: 'start', timeRunStart: ts.format('YYYY-MM-DDTHH:mm:ssZ'), msg: 'running...' })

        //otkActualSrc
        otkActualSrc = otkActual.buildSrc()
        // otkActualSrc.on('set', (msg) => {
        //     // console.log(`src send task...`, msg)
        // })
        // otkActualSrc.on('remove', (msg) => {
        //     // console.log(`src send task...`, msg)
        // })

        //otkSrc
        otkSrc = otk.buildSrc()
        // otkSrc.on('set', (msg) => {
        //     // console.log(`src send task...`, msg)
        // })
        // otkSrc.on('remove', (msg) => {
        //     // console.log(`src send task...`, msg)
        // })

        //msgExit
        let msgExit = ''

        //stageAfterStart
        let stageAfterStart = async() => {

            //funAfterStart
            if (isfun(funAfterStart)) {
                try {
                    srLogInfo({ event: eventNameProcCallfunAfterStart, msg: 'start...' })

                    //funAfterStart
                    let q = funAfterStart()
                    if (ispm(q)) {
                        q = await q
                    }

                    srLogInfo({ event: eventNameProcCallfunAfterStart, msg: 'done' })
                }
                catch (err) {
                    if (useShowLog) {
                        console.log(maskDiagErr(err))
                    }
                    srLogError({ event: eventNameProcCallfunAfterStart, msg: maskDiagText(getErrorMessage(err)) })
                    msgExit = `error at ${eventNameProcCallfunAfterStart}`
                }
            }

            //check
            if (isestr(msgExit)) {
                resRound.msgCancel = msgExit //開始前階段有錯誤, 主階段不執行
                if (useShowLog) {
                    console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                }
                srLogInfo({ event: 'cancel-stage-afterStart', msg: msgExit })
                return
            }

            return null
        }
        if (!isestr(msgExit)) { //開始前階段一定無錯誤(無msgExit), 一定會執行
            await stageAfterStart()
                .catch(() => {})
        }

        //stageMain
        let stageMain = async() => {

            //itemsAtt
            let itemsAtt = []
            if (true) {
                try {
                    srLogInfo({ event: eventNameProcCallfunGetNew, msg: 'start...' })

                    //funGetNew
                    let q = funGetNew()
                    if (ispm(q)) {
                        q = await q
                    }

                    //check, 須回傳陣列, 非陣列視為錯誤(ltdtDiffByKey對非陣列輸入會回空結果而靜默不做任何同步), 訊息不帶回傳值
                    if (!isarr(q)) {
                        throw new Error(`funGetNew must return an array`)
                    }

                    //save
                    itemsAtt = q

                    srLogInfo({ event: eventNameProcCallfunGetNew, num: size(q), msg: 'done' })
                }
                catch (err) {
                    if (useShowLog) {
                        console.log(maskDiagErr(err))
                    }
                    srLogError({ event: eventNameProcCallfunGetNew, msg: maskDiagText(getErrorMessage(err)) })
                    msgExit = `error at ${eventNameProcCallfunGetNew}`
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                }
                cancelStageMain(msgExit)
                return
            }

            //itemsCur
            let itemsCur = []
            if (true) {
                try {
                    srLogInfo({ event: eventNameProcCallfunGetCurrent, msg: 'start...' })

                    //funGetCurrent
                    let q = funGetCurrent()
                    if (ispm(q)) {
                        q = await q
                    }

                    //check, 須回傳陣列(首次執行尚無既有數據時須回傳[]), 非陣列視為錯誤而不視同[](ltdtDiffByKey對非陣列輸入會回空結果而靜默不做任何同步), 訊息不帶回傳值
                    if (!isarr(q)) {
                        throw new Error(`funGetCurrent must return an array`)
                    }

                    //save
                    itemsCur = q

                    srLogInfo({ event: eventNameProcCallfunGetCurrent, num: size(q), msg: 'done' })
                }
                catch (err) {
                    if (useShowLog) {
                        console.log(maskDiagErr(err))
                    }
                    srLogError({ event: eventNameProcCallfunGetCurrent, msg: maskDiagText(getErrorMessage(err)) })
                    msgExit = `error at ${eventNameProcCallfunGetCurrent}`
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                }
                cancelStageMain(msgExit)
                return
            }

            //check, itemsAtt第1次執行預期一定有數據, 第n次執行無數據視為非預期被清空須報錯
            if (size(itemsAtt) === 0) {
                if (useShowLog) {
                    console.log(`invalid data, task canceled`) //程序發生錯誤, 不進行後續動作
                }
                cancelStageMain('no data')
                return
            }

            // //check, itemsCur第1次執行會無數據, 不能偵測報錯
            // if (size(itemsCur) === 0) {
            //     console.log(`invalid data, task canceled`) //程序發生錯誤, 不進行後續動作
            //     srLogInfo({ event: 'cancel-stage-main',  msg: 'no data' })
            //     return
            // }

            // //check
            // if (size(itemsCur) - size(itemsAtt) > 10) {
            //     console.log(`difference between the data before and after is too large, size(itemsCur)[${size(itemsCur)}]-size(itemsAtt)[${size(itemsAtt)}]>10`) //當前取得數據與已儲存數據之數量差距超過10, 不進行後續動作, 當前取得數據筆數[${size(itemsAtt)}], 已儲存數據筆數[${size(itemsCur)}]
            //     srLogInfo({ event: 'cancel-stage-main',  msg: 'difference between the data before and after is too large' })
            //     return
            // }

            //ltdtDiffByKey
            let r = null
            if (true) {
                try {
                    srLogInfo({ event: eventNameProcCompare, msg: 'start...' })

                    //ltdtSrc, ltdtTar
                    let ltdtSrc = itemsAtt
                    // console.log('ltdtSrc', ltdtSrc)
                    let ltdtTar = itemsCur
                    // console.log('ltdtTar', ltdtTar)

                    //ltdtDiffByKey
                    r = ltdtDiffByKey(ltdtTar, ltdtSrc, keyId, { withInfor: false })
                    // console.log('ltdtDiffByKey', r)
                    //   del: [ {...} ],
                    //   add: [ {...} ],
                    //   same: [ {...} ],
                    //   diff: [ {...} ],
                    let numDel = size(r.del)
                    let numAdd = size(r.add)
                    let numDiff = size(r.diff)
                    let numSame = size(r.same)

                    srLogInfo({ event: eventNameProcCompare, numRemove: numDel, numAdd, numModify: numDiff, numSame, msg: 'done' })
                }
                catch (err) {
                    if (useShowLog) {
                        console.log(maskDiagErr(err))
                    }
                    srLogError({ event: eventNameProcCompare, msg: maskDiagText(getErrorMessage(err)) })
                    msgExit = `error at ${eventNameProcCompare}`
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                }
                cancelStageMain(msgExit)
                return
            }

            //check
            if (!iseobj(r)) {
                if (useShowLog) {
                    console.log(`can not calculate the difference, task canceled`) //無法計算當前取得與已儲存數據之差異, 不進行後續動作
                }
                cancelStageMain('can not calculate the difference between the data before and after')
                return
            }

            //check
            if (size(r.del) === 0 && size(r.add) === 0 && size(r.diff) === 0) {
                //當前取得與已儲存數據無差異, 不進行後續動作
                cancelStageMain('no difference')
                return
            }

            //trigger del
            await pmSeries(r.del, async(v) => {

                //id, 呼叫使用端函數前取得, 使失敗與成功紀錄不受函數改動v之影響
                let id = v[keyId]

                try {
                    srLogInfo({ event: eventNameProcRemoveCallfunRemove, [keyId]: id, msg: 'start...' })

                    //funRemove
                    if (isfun(funRemove)) {
                        let q = funRemove(v)
                        if (ispm(q)) {
                            q = await q
                        }
                    }

                    // srLogInfo({ event: eventNameProcRemoveCallfunRemove, [keyId]: v[keyId], msg: 'done' })
                }
                catch (err) {
                    failItem('remove', eventNameProcRemoveCallfunRemove, id, 'funRemove failed', err)
                    return
                }

                try {

                    //check, 啟用刪除防抖時主鍵值須可作為刪除tag檔名, 不合者拋錯而該項不更新任務狀態
                    if (timeToleranceRemove > 0) {
                        getFpTag(fdTagRemove, v[keyId])
                    }

                    //otkActualSrc.remove
                    otkActualSrc.remove(v[keyId])

                    //check
                    if (timeToleranceRemove <= 0) {
                        //若未給予刪除誤差

                        //otkSrc.remove
                        otkSrc.remove(v[keyId])

                        srLogInfo({ event: eventNameProcRemoveCallfunRemove, [keyId]: id, msg: 'done' })
                    }
                    else {
                        //若有給予刪除誤差

                        //checkTagRemove
                        let r = await checkTagRemove(v[keyId], { checkTime: false })

                        //check, 是否位於刪除清單
                        if (r.b) {
                            //若位於刪除清單, 不處理
                        }
                        else {
                            //若非位於刪除清單, 呼叫addTagRemove新增[刪除tag]

                            //addTagRemove
                            await addTagRemove(v[keyId])

                            srLogInfo({ event: eventNameProcRemoveCallfunRemove, [keyId]: id, msg: 'add-tag' })
                        }

                    }

                }
                catch (err) {
                    failItem('remove', eventNameProcRemoveCallfunRemove, id, msgFailTaskState, err)
                    return
                }

                resRound.success.remove.push(id)

            })

            //trigger add
            await pmSeries(r.add, async(v) => {

                //id
                let id = v[keyId]

                try {
                    srLogInfo({ event: eventNameProcAddCallfunAdd, [keyId]: id, msg: 'start...' })

                    //funAdd
                    if (isfun(funAdd)) {
                        let q = funAdd(v)
                        if (ispm(q)) {
                            q = await q
                        }
                    }

                    // srLogInfo({ event: eventNameProcAddCallfunAdd, [keyId]: v[keyId], msg: 'done' })
                }
                catch (err) {
                    failItem('add', eventNameProcAddCallfunAdd, id, 'funAdd failed', err)
                    return
                }

                try {

                    //check, 啟用刪除防抖時主鍵值須可作為刪除tag檔名, 不合者拋錯而該項不更新任務狀態
                    if (timeToleranceRemove > 0) {
                        getFpTag(fdTagRemove, v[keyId])
                    }

                    //hash
                    let hash = str2b64(JSON.stringify(v))

                    //otkActualSrc.set
                    otkActualSrc.set(v[keyId], hash)

                    //otkSrc.set, 因可能有非預期中斷與重啟問題, 故一律呼叫otkSrc.set, 確保跟實際otkActualSrc.set能有一致任務清單
                    otkSrc.set(v[keyId], hash)

                    //check
                    if (timeToleranceRemove > 0) {
                        //若有給予刪除誤差

                        //checkTagRemove
                        let r = await checkTagRemove(v[keyId], { checkTime: false })

                        //check, 是否位於刪除清單
                        if (r.b) {
                            //若位於刪除清單, 呼叫releaseTagRemove清除[刪除tag]

                            //releaseTagRemove
                            await releaseTagRemove(v[keyId])

                            srLogInfo({ event: eventNameProcAddCallfunAdd, [keyId]: id, msg: 'release-tag' })
                        }
                        else {
                            //若非位於刪除清單, 不處理
                        }

                    }

                    srLogInfo({ event: eventNameProcAddCallfunAdd, [keyId]: id, msg: 'done' })
                }
                catch (err) {
                    failItem('add', eventNameProcAddCallfunAdd, id, msgFailTaskState, err)
                    return
                }

                resRound.success.add.push(id)

            })

            //trigger diff
            await pmSeries(r.diff, async(v) => {

                //id
                let id = v[keyId]

                try {
                    srLogInfo({ event: eventNameProcDiffCallfunModify, [keyId]: id, msg: 'start...' })

                    //funModify
                    if (isfun(funModify)) {
                        let q = funModify(v)
                        if (ispm(q)) {
                            q = await q
                        }
                    }

                    // srLogInfo({ event: eventNameProcDiffCallfunModify, [keyId]: v[keyId], msg: 'done' })
                }
                catch (err) {
                    failItem('modify', eventNameProcDiffCallfunModify, id, 'funModify failed', err)
                    return
                }

                try {

                    //hash
                    let hash = str2b64(JSON.stringify(v))

                    //otkActualSrc.set
                    otkActualSrc.set(v[keyId], hash)

                    //otkSrc.set, 因可能有非預期中斷與重啟問題, 故一律呼叫otkSrc.set, 確保跟實際otkActualSrc.set能有一致任務清單
                    otkSrc.set(v[keyId], hash)

                    srLogInfo({ event: eventNameProcDiffCallfunModify, [keyId]: id, msg: 'done' })
                }
                catch (err) {
                    failItem('modify', eventNameProcDiffCallfunModify, id, msgFailTaskState, err)
                    return
                }

                resRound.success.modify.push(id)

            })

            //check, 本輪有逐項處理失敗之項時彙總紀錄
            if (size(resRound.failed) > 0) {
                srLogWarn({ event: 'fail-items-stage-main', numFail: size(resRound.failed), items: getResRound().failed, msg: 'some items failed' })
            }

            return null
        }
        if (!isestr(msgExit)) { //若開始前階段有錯誤發生(有msgExit), 則不執行
            await stageMain()
                .catch(() => {})
        }

        //stageBeforeEnd
        let stageBeforeEnd = async() => {

            //funBeforeEnd
            if (isfun(funBeforeEnd)) {
                try {
                    srLogInfo({ event: eventNameProcCallfunBeforeEnd, msg: 'start...' })

                    //funBeforeEnd, 傳入本輪結果, 供使用端僅對成功項做後續處理
                    let q = funBeforeEnd(getResRound())
                    if (ispm(q)) {
                        q = await q
                    }

                    srLogInfo({ event: eventNameProcCallfunBeforeEnd, msg: 'done' })
                }
                catch (err) {
                    if (useShowLog) {
                        console.log(maskDiagErr(err))
                    }
                    srLogError({ event: eventNameProcCallfunBeforeEnd, msg: maskDiagText(getErrorMessage(err)) })
                    msgExit = `error at ${eventNameProcCallfunBeforeEnd}`
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                }
                srLogInfo({ event: 'cancel-stage-beforeEnd', msg: msgExit })
                return
            }

            return null
        }
        if (true) { //不論有無錯誤, 一定會執行
            await stageBeforeEnd()
                .catch(() => {})
        }

        srLogInfo({ event: 'end', ...calcTimeRun(), msg: 'done' })
    }

    let pmDetect = coreDetect()
        .catch((err) => {
            if (useShowLog) {
                console.log(maskDiagErr(err))
            }
            srLogError({ event: eventNameProcCoreDetect, msg: maskDiagText(getErrorMessage(err)) })
        })

    let coreRetake = async() => {

        //check
        if (timeToleranceRemove <= 0) {
            //不使用偵測延遲刪除
            return
        }

        //wait
        await waitFun(() => {
            return otkSrc !== null
        })

        //timeNow
        let timeNow = ot()

        //vfpsRemove, 刪除tag皆平放於fdTagRemove下, 僅列舉第1層(wsemi 1.9.80起第2參數為opt, 未給levelLimit則窮舉全部層級)
        let vfpsRemove = fsTreeFolder(fdTagRemove, { levelLimit: 1 })

        // //vfpsModify
        // let vfpsModify = fsTreeFolder(fdTagModify, { levelLimit: 1 })

        //check
        // if (size(vfpsRemove) === 0 && size(vfpsModify) === 0) {
        //     return
        // }
        if (size(vfpsRemove) === 0) {
            return
        }

        //逐tag處理, 單一tag失敗(如tag檔內容不可解析)記錄error事件後續下一個, 回呼不得向pmSeries拋錯(pmSeries遇reject即停)
        await pmSeries(vfpsRemove, async(v) => {

            try {

                //checkTagRemove
                let r = await checkTagRemove(v.name, { timeNow, checkTime: true }) //v.name對應v[keyId]

                //b
                let b1 = r.b //刪除任務之時間已超過容許值門檻
                let b2 = !isestr(otkActualSrc.get(v.name)) //v.name對應v[keyId], 執行偵測完整任務內已不存在v[keyId]
                let hashSrc = otkSrc.get(v.name)
                let b3 = isestr(hashSrc) //v.name對應v[keyId], 執行偵測觸發任務內仍存在v[keyId]
                let b = b1 && b2 && b3 //因可能有非預期中斷與重啟問題, 故須同時檢測
                // console.log('b1', b1, 'b2', b2, 'b3', b3, 'b', b)

                //check
                if (b) {
                    //已滿足刪除任務所有條件, 呼叫otkSrc.remove, 與呼叫releaseTagRemove清除[刪除tag]
                    //先移除觸發任務後刪除tag: 移除紀錄失敗時tag原樣保留而下輪重試

                    otkSrc.remove(v.name) //v.name對應v[keyId]

                    try {
                        await releaseTagRemove(v.name) //v.name對應v[keyId]
                    }
                    catch (err) {
                        //刪除tag失敗時還原觸發任務, 使下輪仍符合條件而重試; 還原亦失敗時由其拋出之錯誤交逐tag之catch記錄
                        otkSrc.set(v.name, hashSrc)
                        throw err
                    }

                    srLogInfo({ event: eventNameProcRetakeRemove, [keyId]: v.name, from: 'debounce', msg: 'release-tag' })

                    srLogInfo({ event: eventNameProcRetakeRemove, [keyId]: v.name, from: 'debounce', msg: 'done' })

                }
                else {
                    //時間差未超過容許值門檻, 不處理
                }

            }
            catch (err) {
                //失敗之tag檔保留原狀(不刪除、不改寫、不移除觸發任務): 無法判讀時不執行刪除, 每輪記錄error事件提示處理
                if (useShowLog) {
                    safeCall(() => {
                        console.log(maskDiagErr(err))
                    })
                }
                srLogError({ event: eventNameProcCoreRetake, [keyId]: v.name, from: 'debounce', msg: maskDiagText(getErrorMessage(err)) })
            }

        })

        // await pmSeries(vfpsModify, async(v) => {

        //     //checkTagModify
        //     let r = await checkTagModify(v.name, { timeNow, checkTime: true }) //v.name對應v[keyId]

        //     //check, 變更任務之時間是否已超過容許值門檻
        //     if (r.b) {

        //         //時間差已超過容許值門檻, 則須呼叫releaseTagModify偵測與清除變更tag, 再呼叫otkSrc.set
        //         let rModify = await releaseTagModify(v.name)
        //         otkSrc.set(v.name, rModify.hash) //v.name對應v[keyId]

        //         srLogInfo({ event: 'proc-diff-modify', [keyId]: v.name, from: 'debounce', msg: 'done' })

        //     }
        //     else {
        //         //時間差未超過容許值門檻, 不處理
        //     }

        // })

    }

    let pmRetake = coreRetake()
        .catch((err) => {
            if (useShowLog) {
                console.log(maskDiagErr(err))
            }
            srLogError({ event: eventNameProcCoreRetake, msg: maskDiagText(getErrorMessage(err)) })
        })

    //emit end
    Promise.all([pmDetect, pmRetake])
        .finally(() => {
            emitEv('end', getResRound())
        })

    return ev
}


export default WDataScheduler
