import fs from 'fs'
import path from 'path'
import get from 'lodash-es/get.js'
import once from 'lodash-es/once.js'
import size from 'lodash-es/size.js'
import iseobj from 'wsemi/src/iseobj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import str2b64 from 'wsemi/src/str2b64.mjs'
import str2sha from 'wsemi/src/str2sha.mjs'
import ltdtDiffByKey from 'wsemi/src/ltdtDiffByKey.mjs'
import now2str from 'wsemi/src/now2str.mjs'
import evem from 'wsemi/src/evem.mjs'
import evEmit from 'wsemi/src/evEmit.mjs'
import istimeTZ from 'wsemi/src/istimeTZ.mjs'
import timeTZ2ms from 'wsemi/src/timeTZ2ms.mjs'
import date2str from 'wsemi/src/date2str.mjs'
import pmSeries from 'wsemi/src/pmSeries.mjs'
import delay from 'wsemi/src/delay.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import maskDiagErr from 'wsemi/src/maskDiagErr.mjs'
import fsGetEntryKind from 'wsemi/src/fsGetEntryKind.mjs'
import fsDeleteFileSafe from 'wsemi/src/fsDeleteFileSafe.mjs'
import fsWriteTextAtomic from 'wsemi/src/fsWriteTextAtomic.mjs'
import fsCreateFolder from 'wsemi/src/fsCreateFolder.mjs'
import fsTaskCp from 'wsemi/src/fsTaskCp.mjs'
import fsReadJson from 'wsemi/src/fsReadJson.mjs'
import fsRealPath from 'wsemi/src/fsRealPath.mjs'
import isFileName from 'wsemi/src/isFileName.mjs'
import isPathInside from 'wsemi/src/isPathInside.mjs'
import fsIsPathOverlap from 'wsemi/src/fsIsPathOverlap.mjs'
import chkFsResult from 'wsemi/src/chkFsResult.mjs'
import toAbsPath from './toAbsPath.mjs'


//keysRunning, 本行程執行中各輪所用之任務紀錄資料夾(實際路徑); 供判定同一組資料夾是否已有一輪執行中
let keysRunning = new Set()


//hashPending, 完整任務紀錄之註記值: 呼叫funAdd、funModify之前先寫入, 該項之兩紀錄皆更新後才改為雜湊; 其仍在者代表使用端函數之結果尚未反映於觸發任務紀錄(該輪寫檔失敗或行程中止), 由收斂步驟補齊; 括號不屬base64字元, 不可能與str2b64所得之雜湊相同
let hashPending = '(pending)'


//isThenable, 使用端函數之回傳值是否須等待: 具then函數之物件或函數(原生Promise, 與第三方函式庫之查詢物件等); 其餘為同步回傳之值, 不經await以免改變其後步驟之執行時點; 讀取then拋錯者外拋, 由呼叫處視為該函數失敗(同await)
let isThenable = (v) => {
    return v !== null && (typeof v === 'object' || typeof v === 'function') && typeof v.then === 'function'
}


/**
 * 基於檔案之數據變更驅動任務建構器
 *
 * 每輪依序取得最新數據與既有數據、比對差異，再逐項呼叫funRemove、funAdd、funModify。逐項處理中任一項失敗（函數同步拋錯、回傳之Promise被reject，或函數成功而其後任務狀態更新失敗）不中止本輪：其餘項照常處理，該項記錄error事件並列入本輪結果之failed，逐項處理結束後另發出1筆warn事件fail-items-stage-main。失敗項之觸發任務紀錄不更新(完整任務紀錄見下述前置註記)，只要funGetCurrent未將其視為已完成，下輪仍比對出差異而重試，故funRemove、funAdd、funModify須可重複執行。取清單與比對階段（funAfterStart、funGetNew、funGetCurrent、比對）之錯誤則取消本輪，不進入逐項處理
 *
 * 內容是否相同依各筆數據之JSON.stringify結果比對(欄位順序不同視為相同)：NaN、Infinity、-Infinity與null視為相同，-0與0相同，值為undefined者與沒有該欄位相同，Map與Set之內容、函數不列入比對；須分辨者請先轉為字串等可由JSON表示之值。各筆數據須能轉為JSON：主鍵同時在兩份數據而任一側之該筆不能(含BigInt、循環參照、巢狀過深，或其toJSON拋錯)者，本輪整體取消(msgCancel為比對階段之錯誤)，不只略過該筆，error事件(eventNameProcCompare)帶該筆之主鍵，msg為'a row of funGetNew can not be converted to JSON'或'a row of funGetCurrent can not be converted to JSON'，不帶該筆之內容；只在最新數據者於funAdd成功後該項失敗，error事件之msg同此
 *
 * 同一行程內同一組任務紀錄資料夾(fdTaskCpActualSrc、fdTaskCpSrc)同時只執行一輪：任一資料夾(以實際路徑判定，不同寫法與連結視為同一處)已由執行中之一輪使用者，後到之輪取消，不呼叫任何使用端函數(含funAfterStart與funBeforeEnd)，發出warn事件{ event: 'cancel-stage-main', msg: 'another round is running with the same task record folders' }與end事件(msgCancel為同一文字，success各陣列與failed為空)，回傳之Promise照常resolve事件物件。只共用fdTagRemove者不因此取消(惟各來源須各用一個fdTagRemove，見下述刪除tag之來源)。前一輪之end事件發出時即可起下一輪。不同行程之間不偵測，須由外部排程避免
 *
 * 使用端函數之回傳值具then函數者(物件或函數，不限原生Promise，如第三方函式庫之查詢物件)一律等待其完成，reject、then拋錯或讀取then拋錯者處置同該函數拋錯；其餘(含沒有then函數之函數)為同步回傳，不等待。只想回傳而不執行之查詢物件，或帶有then函數之一般資料，不得作為回傳值。funAdd、funModify、funRemove所收者為funGetNew或funGetCurrent所回傳之原物件(非副本)：主鍵值於呼叫前讀取，其後之事件、結果、任務狀態與刪除tag一律用之，函數改動所收數據之主鍵不影響處理之對象；其餘欄位之改動會反映於該項所寫之紀錄(內容取自呼叫後之物件)
 *
 * 使用端函數(funGetNew、funGetCurrent、funAdd、funModify、funRemove、funAfterStart、funBeforeEnd)須自帶時限：本套件不設逾時，永不完成者該輪不結束(不發出end事件)，同一行程內使用同一組任務紀錄資料夾之後續各輪皆取消，直到行程重啟
 *
 * 任務狀態紀錄(fdTaskCpActualSrc、fdTaskCpSrc)以wsemi之fsTaskCp讀寫：資料夾無法建立或使用者(如該位置已是檔案)，本函數回傳之Promise於建構時即reject(Error訊息為'invalid fdTaskCpActualSrc: can not be created or used as a folder'或'invalid fdTaskCpSrc: can not be created or used as a folder'，取得系統錯誤碼時設於code，不帶路徑)，不進行偵測；其後紀錄讀取、解析或寫入失敗者，逐項處理階段該項記為失敗，刪除防抖之補掃階段記錄該tag之error事件。一組只供一個數據來源使用(兩份數據皆無之主鍵，其紀錄由下述收斂步驟移除)，fdTagRemove亦同
 *
 * 刪除tag之來源(timeToleranceRemove>0)：每個數據來源須各用一個fdTagRemove。所寫之tag帶有來源識別idSrc(fdTaskCpActualSrc相對於fdTagRemove之實際路徑之雜湊，不含路徑原文；兩資料夾在同一磁碟機或同一網路分享之下者，整個專案搬移後不變)，供誤共用時分辨：他來源之tag不刪除、不改寫、不於補掃釋放，由其來源自行釋放；讀到他來源之tag之輪發出1筆warn事件{ event: 'foreign-tag', msg: 'fdTagRemove has tag files of another source, use one folder for each source' }(不列主鍵)；刪除項之主鍵已有他來源之tag者於呼叫funRemove之前判定，該項失敗(error事件之msg為固定詞彙'tag file of this key belongs to another source')，每輪重試，該tag消失後即收斂。沒有idSrc之tag(舊版所寫)視為自己者。只改變其中一個資料夾之相對位置，或兩資料夾在不同磁碟機或分享而搬移任一者，先前所寫之tag成為他來源之tag，須由使用者刪除該檔(其後由下述收斂步驟以現在時間重寫)；來源停用後所留之tag亦同
 *
 * 三個工作資料夾(fdTagRemove、fdTaskCpActualSrc、fdTaskCpSrc)任兩個不得為同一處或互相包含；未啟用刪除防抖者不使用fdTagRemove，不納入。以wsemi之fsIsPathOverlap依實際位置判定：跟進連結，尚不存在者依其既存之上層，不分大小寫之檔案系統上只差大小寫者為同一處。重疊者於建立資料夾之前即reject(Error訊息為'invalid working folders: they must not be the same or contain one another')；實際位置讀不到而無從判定者亦reject(訊息為'invalid working folders: they must be paths whose real location can be read')；皆不帶路徑。三者為相對路徑者(含預設)，以呼叫本函數當時之工作目錄為準，其後切換工作目錄不影響該輪
 *
 * 任務狀態之前置註記：呼叫funAdd或funModify之前，先把該項之完整任務紀錄(fdTaskCpActualSrc)寫為固定註記值'(pending)'；函數成功後先寫觸發任務紀錄(fdTaskCpSrc)、後寫完整任務紀錄。註記寫不出者不呼叫該函數，該項列入failed(msg為'failed to update task state')。註記仍在者代表函數之結果尚未反映於觸發任務紀錄(函數失敗、其後寫檔失敗或行程中止)，由下述收斂步驟依既有數據補齊，故一次寫檔失敗不使觸發端漏收。註記值不出現於fdTaskCpSrc；讀取fdTaskCpActualSrc者會讀到此值。註記之寫入與改寫不另發事件
 *
 * 啟用刪除防抖(timeToleranceRemove>0)時主鍵值用作刪除tag之檔名，須通過wsemi之isFileName(傳win32Strict，依執行平台之規則：不含'/'與反斜線、不為'.'與'..'；Windows另不含冒號、< > " | ? *與控制字元，尾端不為點或空白，且不為保留裝置名〔CON、NUL、COM1等，含加副檔名者如'nul.txt'〕)且組得之路徑位於fdTagRemove內。不合者無從等待，其各階段與收斂步驟之處置皆同未啟用刪除防抖者，不讀寫刪任何tag檔：新增與變更照常寫入紀錄；funRemove成功後當輪即先移除觸發任務、後移除完整任務，並發出1筆warn事件{ event, 主鍵, msg: 'key value can not be used as a tag file name, removed without waiting' }(由收斂步驟移除觸發任務者另帶from: 'debounce')；其餘項照常等待。補掃遇不合之tag檔名記錄error事件(msg為固定詞彙'invalid key value for tag file')並保留該檔。未啟用刪除防抖時不檢查主鍵值
 *
 * 刪除防抖(timeToleranceRemove>0)之任務狀態與處理順序：刪除階段(既有數據有、最新數據無)於funRemove成功後，先寫[刪除tag]、後移除完整任務之紀錄(fdTaskCpActualSrc)；寫tag失敗時完整任務未動，移除完整任務失敗時刪除本次新建之tag(原已存在之tag不刪)，兩者皆記該項失敗(msg為'failed to update task state')；若刪除本次新建之tag亦失敗，原錯誤另記error事件，該項以刪tag失敗為原因(狀態與數據不符者由下述收斂步驟處理)。自己之tag已存在而完整任務之紀錄仍在者，該tag為前次殘留(如項目再次出現時釋放tag失敗，或行程於寫入紀錄後刪除tag前結束)，其時間不是本次缺漏之起算時間，故先以現在時間重寫該tag(同新建者發出msg為'add-tag'之事件)、後移除完整任務之紀錄；重寫失敗時完整任務未動，該項失敗。tag檔以wsemi之fsWriteTextAtomic原子寫入(同資料夾暫存檔再改名，行程中途結束不留半份tag)，失敗之固定訊息為'failed to write tag file'與'failed to delete tag file'(取得系統錯誤碼時設於code)；補掃遇原子寫入時行程中止所殘留之暫存檔(檔名「主鍵.行程pid-時間戳-隨機碼.tmp」)不報錯亦不刪除(代價：主鍵名恰符合此樣式且其tag損毀者亦不報錯)。tag之有無以資料夾內之實際檔名與主鍵(數字主鍵取其字串形式)逐字相等判定：不分大小寫之檔案系統上若已有只差大小寫之他鍵tag，新增階段視為無自己之tag(不釋放該tag)，刪除階段於呼叫funRemove之前判定，該項失敗(error事件之msg為固定詞彙'tag file of another key differs only by letter case'，不帶主鍵值)，不呼叫funRemove、不覆寫該tag，每輪重試，排除該他鍵tag後即收斂；tag資料夾無法列舉或已消失者(msg為'failed to read tag folder')，不論該主鍵有無tag皆不呼叫funRemove，該項失敗並每輪重試，資料夾恢復後即收斂(取消待刪、收斂步驟與各項處理共用同1次列舉之結果，本輪寫入或刪除tag時同步更新，補掃另列舉1次，皆不隨tag個數增加；主鍵值不可作為tag檔名者依上述處置)。該次判定之後才出現之他鍵tag或才無法使用之tag資料夾，於funRemove之後更新任務狀態時才察覺，該項失敗且不覆寫他鍵tag，其後各輪由收斂步驟處理。tag檔之狀態讀不到者(如無權限、被占用；固定訊息'failed to read the state of a tag file'，取得系統錯誤碼時設於code，不帶主鍵值與路徑)不視為沒有tag，該輪不寫入亦不刪除該位置之tag：刪除與新增階段該項失敗(於funRemove之前讀不到者不呼叫funRemove)，收斂步驟不處理該主鍵並記錄error事件，補掃保留該tag與其觸發任務並記錄error事件，皆於下一輪再試；例外：主鍵值過長而使tag檔之名稱或路徑超過檔案系統上限者，不可能已有tag檔，視為無tag而非讀不到，funAdd與funRemove照常呼叫(funRemove之後寫不入tag，該項失敗，error事件之msg為'failed to write tag file'；其完整任務與觸發任務之紀錄保留，其後每輪由收斂步驟再試並記錄error事件)
 *
 * 取消待刪(timeToleranceRemove>0)：取得最新數據並確認其可供比對(陣列、非空、各筆有有效且不重複之主鍵)後，於呼叫funGetCurrent之前，隨即刪除其中待刪中之主鍵(自己之tag與觸發任務在，完整任務不在或讀不到)之tag，故其後取既有數據、比對或使用端函數失敗者亦已取消待刪，再次缺漏時由該次缺漏起算。事件之msg為'release-tag'：該主鍵由收斂步驟或新增階段處理者於該處發出，本輪未處理到者於補掃開始時以eventNameProcRetakeRemove發出。刪除失敗(含tag檔之狀態讀不到)者於該主鍵處理後再試1次，仍失敗時記錄error事件；該輪於處理該主鍵之前結束，或完整任務紀錄讀不到者，不再試亦不記錄。下列情形無法取消，其後缺漏時仍可能依原tag之時間釋放：觸發任務紀錄讀不到、tag資料夾無法列舉、該輪之寫入皆失敗、該tag刪除失敗而該輪未再試，或行程於該輪第1次寫入之前結束
 *
 * 刪除防抖之補掃(每輪於主階段結束後執行，不論主階段是否取消；end事件於補掃結束後才發出)：以本輪之起始時刻(主階段開始前)判定tag是否到期，主階段之耗時不算進容許時間，於主階段執行期間才到期者留待下一輪；本輪才寫入之tag不於同輪釋放。tag已到期、完整任務已不存在且觸發任務仍在者，移除觸發任務並刪除tag(刪tag失敗時還原觸發任務下輪重試；判定後該位置才被改為他來源或他鍵之tag、或已消失者未刪除任何檔，發出msg為'tag file changed or disappeared after it was checked, not released'之warn事件而不發'release-tag'與'done'，收斂步驟與新增階段之刪除tag亦以此代替'release-tag')；觸發任務已不在而確知兩份數據皆無該主鍵者，只刪除tag。本輪最新數據仍有之主鍵一律略過：來源仍有之項目，不論何種原因皆不於補掃移除其觸發任務。本輪未取得最新數據者(funGetNew拋錯、回傳非陣列或空陣列，或主階段未執行)、最新數據之主鍵讀不全或比對不接受者，無從得知來源仍有哪些項目，該輪不釋放任何待刪項目(不移除觸發任務亦不刪除tag)
 *
 * 收斂步驟(每輪於取得兩份數據且比對成功後、逐項處理前執行1次，不論有無差異與是否啟用刪除防抖，不呼叫funAdd、funModify、funRemove)：某次寫入失敗或行程中途結束後，主鍵之任務狀態可能與兩份數據不符，而其後各輪比對不出差異，於此使其相符。(1)主鍵同時在最新數據與既有數據者，補寫缺漏之紀錄，成功後才刪除所餘之tag：完整任務為註記值者由既有數據計算，先寫觸發任務、後寫完整任務，惟觸發任務與tag皆不在且兩份內容不同者不補寫，由變更階段處理，使funModify未成功之既有數據不致以舊內容送成新增；完整任務不在者由該筆數據計算(兩份內容不同者取既有數據)，先寫完整任務、後寫觸發任務；其餘以完整任務之內容為準；(2)主鍵皆不在者，註記值視同完整任務仍在：啟用刪除防抖時，觸發任務在則先以現在時間寫入tag、後移除完整任務(完整任務已不在而tag在者為待刪中，不重寫)，其後由補掃依容許時間釋放，觸發任務已不在則只移除完整任務；未啟用者與主鍵值不可作為tag檔名者先移除觸發任務、後移除完整任務；(3)只在其一者由新增、刪除階段處理。兩份數據皆有該主鍵而兩紀錄與tag皆無者不處理，視為啟用本套件之前即有之既有數據，待該筆內容變更或再次缺漏後才進入紀錄；其變更尚未成功而來源改回原內容者，觸發端會收到1次該內容之新增。funAdd或funModify改動所收數據，或兩份數據同一筆之欄位順序不同者，補寫所得可能與函數成功時所寫者不同，觸發端可能多收到一次變更。每次處理發出{ event: eventNameProcRetakeRemove, 主鍵, from: 'debounce', msg }，msg為'restore-record'(補寫紀錄，只改寫註記而觸發任務未變者不發)、'release-tag'(刪除tag；只在最新數據者改由新增階段以其事件名發出)、'add-tag'(寫入tag)或'remove-record'(移除紀錄而未寫tag)；單一主鍵失敗記錄error事件(eventNameProcCoreRetake)，未完成者下輪再試，不列入failed。取數據失敗、回傳無效、比對失敗、無數據、紀錄讀不到，或啟用刪除防抖而tag資料夾無法列舉之輪不執行；啟用刪除防抖時，須寫tag而同位置已有只差大小寫之他鍵tag或他來源之tag者，不處理
 *
 * 本輪結果物件之格式為{ success: { add, modify, remove }, failed, msgCancel, compare }：success之各陣列為處理成功之主鍵值；failed為失敗項陣列，各項為{ id, mode, event, msg }，id為主鍵值，mode為'add'、'modify'或'remove'，event為該階段之事件名，msg為固定詞彙（'funAdd failed'、'funModify failed'、'funRemove failed'或'failed to update task state'），原錯誤訊息只記於該項之error事件；msgCancel為本輪未進入逐項處理時之取消訊息（階段層級錯誤、'no data'、'no difference'、'another round is running with the same task record folders'等），否則為空字串；compare為比對所得之筆數{ numRemove, numAdd, numModify, numSame }(同eventNameProcCompare事件之各欄位，不論其後各項成功與否)，本輪未完成比對者為null。判定某項是否完成應以success為準，未列於success者一律視為未完成。funBeforeEnd與end事件之監聽函數各收到一份獨立之結果物件
 *
 * 帶主鍵之事件與紀錄，其主鍵值在以opt.keyId為名之欄位；opt.keyId為'type'、'event'、'msg'或'from'者與事件之固定欄位同名，主鍵值改在欄位id(同failed各項)，固定欄位維持原義。各事件之固定欄位：type('info'、'warn'、'error'，只在change事件)、event、msg，另依事件有from、code、httpStatus、num、numRemove、numAdd、numModify、numSame、numFail、items、timeRunStart、timeRunEnd、timeRunSpent
 *
 * error事件(change事件與srLog.error)之msg為原錯誤訊息，其中之憑證（網址之帳密、password與token等鍵值對、Bearer）以wsemi之maskDiagText遮為***（超過20000字元者截斷）；原錯誤之code為非空字串者(如'ENOSPC')，事件與紀錄另帶欄位code(同樣遮憑證)，數字、空字串或讀取拋錯者不帶，不從cause取；原錯誤之httpStatus為整數者(如下載類套件所記之401、503)，另帶欄位httpStatus，字串(不轉型)、非整數或讀取拋錯者不帶，亦不從cause取；opt.keyId為'code'或'httpStatus'時帶主鍵之事件其該欄位為主鍵值，另一欄位照帶；failed各項、warn事件之items與結果物件不帶code與httpStatus。useShowLog輸出至console之錯誤值以maskDiagErr遮罩，不含憑證且內容可檢查者原物件輸出，否則輸出同類別之遮罩副本
 *
 * change與end事件以wsemi(1.9.110以上)之evEmit逐一派發：監聽函數同步拋錯，或其回傳之原生Promise被reject(如async監聽函數)，皆不中止偵測流程亦不使行程結束，其餘監聽函數照常呼叫，每個拋出值各通報1次(reject者於派發之後通報)；使用端改寫回傳物件之emit者除外(拋錯者之後者不被呼叫，reject不攔截)。有監聽回傳物件之error事件者，由其收到{ fun: 'listener', name, msg, args }(msg為拋出之原值，args為該次派發之參數)；否則於srLog.error紀錄{ event: 'listener-error', name, msg }(msg遮憑證，code與httpStatus同上述error事件)，useShowLog時console輸出'change listener failed'或'end listener failed'與遮罩後之錯誤；error監聽函數本身亦拋錯或reject時，每個失敗之error監聽函數使原錯誤與其錯誤各紀錄1筆(後者name為'error'；其拋出或reject之值為undefined者只紀錄原錯誤)
 *
 * @param {Object} [opt={}] 輸入設定物件，須為一般物件(原型為Object.prototype或null)，只讀其自有屬性且每鍵只讀一次(經wsemi之getOptReader)，未給或為null時各鍵取預設，預設{}；opt非一般物件(陣列、函數、類別實例等)或不可讀(已撤銷之Proxy)時各鍵視為未給，其中下列嚴格讀取之鍵以'invalid opt: must be a readable object'拒絕
 * @param {String} [opt.keyId='id'] 輸入各筆數據之主鍵字串，須為非空白字串，給了而無效(非字串、空字串、空白)本函數回傳之Promise即reject，Error訊息為'invalid opt.keyId: must be a non-empty string'，不得靜默改用預設；為'type'、'event'、'msg'或'from'者，事件與紀錄之主鍵值在欄位id(見上方說明)，預設'id'
 * @param {String} [opt.fdTagRemove='./_tagRemove'] 輸入暫存標記為刪除數據資料夾字串，每個數據來源須各用一個，給了而無效即reject而不靜默改用預設，訊息為'invalid opt.fdTagRemove: '加下列之一：非字串或空字串為'must be a non-empty string'，只含空白為'must be a non-blank string'，路徑之某一段只含空白為'must not contain a blank path segment'，含NUL字元為'must not contain a NUL character'；啟用刪除防抖(timeToleranceRemove>0)時須可建立並作為資料夾使用，否則建構時reject(Error訊息為'invalid fdTagRemove: can not be created or used as a folder'，取得系統錯誤碼時設於code，不帶路徑)，可為連到資料夾之連結，且須與另兩個資料夾互相獨立(見上述三個工作資料夾)，預設'./_tagRemove'
 * @param {String} [opt.fdTaskCpActualSrc='./_taskCpActualSrc'] 輸入儲存來源端之完整任務狀態資料夾字串，給了而無效即reject，不得靜默改用預設(規則與訊息同fdTagRemove)，須與另兩個資料夾互相獨立(見上述三個工作資料夾)，同一行程內同時只能由一輪使用，funAdd或funModify尚未完成之項目其值為'(pending)'，預設'./_taskCpActualSrc'
 * @param {String} [opt.fdTaskCpSrc='./_taskCpSrc'] 輸入儲存來源端之觸發任務狀態資料夾字串，給了而無效即reject，不得靜默改用預設(規則與訊息同fdTagRemove)，須與另兩個資料夾互相獨立(見上述三個工作資料夾)，同一行程內同時只能由一輪使用，預設'./_taskCpSrc'
 * @param {Object} [opt.srLog=null] 輸入事件紀錄物件，需提供函數info、warn與error，各接收一紀錄物件，供偵測數據變更時紀錄各階段事件，未提供時不進行紀錄，其中warn用於本輪有逐項處理失敗項時之彙總紀錄（事件fail-items-stage-main，欄位numFail、items與msg），同一組任務紀錄資料夾已有一輪執行中而本輪取消（事件cancel-stage-main，欄位msg），以及刪除防抖之提醒（他來源之tag、主鍵值不可作為tag檔名而未等待、tag判定後才改變而未刪除，見上方說明）；各函數可為async函數，不等待其完成，同步拋錯或回傳之Promise(含thenable)被reject皆接住而不影響偵測流程，useShowLog為true時於console輸出固定訊息'srLog.info failed'、'srLog.warn failed'或'srLog.error failed'(不回顯原錯誤)，預設null
 * @param {Boolean} [opt.useShowLog=true] 輸入是否於偵測過程將錯誤與取消訊息輸出至console布林值，預設true
 * @param {Function} [opt.funGetNew=null] 輸入取得最新數據之hash數據處理函數，須回傳資料陣列(可為async函數，await後須為陣列)，回傳非陣列(含undefined與null)視為錯誤，記錄錯誤事件(訊息不帶回傳值)並取消本輪，不進行比對與後續連動處理，為必須(未給或非函數即reject，訊息'invalid opt.funGetNew: must be a function')，預設null
 * @param {Function} [opt.funGetCurrent=null] 輸入取得既有數據之hash數據處理函數，須回傳資料陣列(可為async函數，await後須為陣列)，首次執行尚無既有數據時須回傳空陣列[]，回傳非陣列(含undefined與null)視為錯誤，記錄錯誤事件(訊息不帶回傳值)並取消本輪，不進行比對與後續連動處理，不會視同空陣列，為必須(未給或非函數即reject，訊息'invalid opt.funGetCurrent: must be a function')，預設null
 * @param {Function} [opt.funAdd=null] 輸入當有新資料時，需要連動處理之函數，接收該筆新資料，可為async函數，須可重複執行；拋錯或reject時僅該筆失敗，其餘照常處理；未給予(undefined或null)時各筆視為成功，給了而非函數(如傳入物件、字串，或匯入整個模組物件而非其函數；undefined與null視為未給)本函數回傳之Promise即reject，Error訊息為'invalid opt.funAdd: must be a function'，不視為未給，預設null
 * @param {Function} [opt.funModify=null] 輸入當有資料需更新時，需要連動處理之函數，接收該筆最新資料，可為async函數，須可重複執行；拋錯或reject時僅該筆失敗，其餘照常處理；未給予(undefined或null)時各筆視為成功，給了而非函數即reject(訊息'invalid opt.funModify: must be a function')，預設null
 * @param {Function} [opt.funRemove=null] 輸入當有資料需刪除時，需要連動處理之函數，接收該筆既有資料，可為async函數，須可重複執行；拋錯或reject時僅該筆失敗，其餘照常處理；未給予(undefined或null)時各筆視為成功，給了而非函數即reject(訊息'invalid opt.funRemove: must be a function')，預設null
 * @param {Function} [opt.funAfterStart=null] 輸入偵測程序剛開始啟動時，需要處理之函數，未給予(undefined或null)時不處理，給了而非函數即reject(訊息'invalid opt.funAfterStart: must be a function')，預設null
 * @param {Function} [opt.funBeforeEnd=null] 輸入偵測程序要結束前，需要處理之函數，不論前面各階段有無錯誤皆會呼叫，接收本輪結果物件{ success, failed, msgCancel, compare }（格式見上方說明），可為async函數，未給予(undefined或null)時不處理，給了而非函數即reject(訊息'invalid opt.funBeforeEnd: must be a function')，預設null
 * @param {Number} [opt.timeToleranceRemove=0] 輸入刪除任務之防抖時長，單位ms，須為非負整數(數字字串如'60000'亦可，轉為數值使用)，預設0，代表不使用；funRemove於偵測到缺漏之當輪即呼叫，本選項只延後移除觸發任務之紀錄；補掃於每輪主階段結束後執行，以該輪之起始時刻判定是否到期，本輪寫入之tag一律於下一輪或其後釋放(tag之時間只到秒並捨去不足1秒者，故寫入至釋放之間隔可能較本值短，短少不到1秒)；給了而無效('1h'、小數、負數、Infinity、'0x10'等)本函數回傳之Promise即reject，Error訊息為'invalid opt.timeToleranceRemove: must be a non-negative integer'，不得靜默變成0(關閉防抖)或超大值(待刪永不執行)；使用時各刪除tag檔(位於fdTagRemove第1層，檔名為主鍵值)逐一檢查，單一tag失敗(檔名不合主鍵值規則、內容不可解析、時間缺漏或無效、狀態讀不到、讀取或刪除失敗、任務狀態紀錄讀寫失敗)記錄error事件(eventNameProcCoreRetake，欄位含主鍵、from: 'debounce'與msg，時間缺漏或無效之msg為固定詞彙'invalid time in tag file'、內容非JSON者為'invalid json in tag file'、讀取失敗者為'failed to read tag file'、狀態讀不到者為'failed to read the state of a tag file'、tag檔刪除失敗者為'failed to delete tag file'，皆不帶檔案內容與路徑)後續處理其他tag；tag資料夾無法列舉時記錄1筆無主鍵之error事件(msg為'failed to read tag folder')，失敗之tag檔保留原狀(不刪除、不改寫)且不移除其觸發任務，每輪重新回報，須由使用者修正或移除該檔；tag檔內容為{ time, hash, idSrc }(檔首可帶1個BOM；idSrc為來源識別，可不帶)，time須為YYYY-MM-DDTHH:mm:ss加Z或±HH:mm之字串。待刪之項目再次出現於最新數據時，於取得最新數據後隨即刪除其tag檔(內容無法判讀或讀不到者亦然，他來源者除外)而取消待刪，不論其後取既有數據、比對與funAdd是否成功，其後再缺漏者由該次缺漏起算(無法取消之情形見上述取消待刪)；未取得最新數據或其無法供比對之輪不取消亦不重新起算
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
 *         {
 *             'id': '114116',
 *             'hash': 'def',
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

    //rd, 讀取選項(wsemi getOptReader: 只讀opt之自有屬性, 每鍵只讀一次); K3例外之鍵(影響刪除時機、資料口徑、寫入目標或呼叫之函數)以嚴格讀取, 給了而無效即拋錯(本函數回傳之Promise reject), 未給(undefined與null)取預設; 其餘鍵無效取預設; 全部檢測通過後才建立任何資料夾
    let rd = getOptReader('w-data-scheduler WDataScheduler', opt)

    //isestrNonBlank
    let isestrNonBlank = (v) => {
        return typeof v === 'string' && v.trim() !== ''
    }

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

    //timeToleranceRemove, 刪除任務之防抖時長(ms), 0代表不使用; 數字字串照收, 非負整數以外(含'1h'、小數、負數、Infinity、'0x10')拒絕, 不得靜默變成0(關閉防抖)或超大值(待刪永不執行)
    let timeToleranceRemove = rd.strictInt('timeToleranceRemove', 0, { min: 0 }, 'a non-negative integer')

    //keyId, 各筆數據之主鍵字串
    let keyId = rd.strict('keyId', 'id', isestrNonBlank, 'a non-empty string')

    //keyField, 事件與紀錄中主鍵值所在之欄位: 一般為keyId; keyId與帶主鍵之事件之固定欄位同名者改用id(同failed各項), 使固定欄位不被主鍵值覆蓋, 主鍵值亦不被固定欄位覆蓋; keyId為'code'者不在此列, 該欄位為主鍵值而不帶錯誤代碼(見reportErr)
    let keyField = ['type', 'event', 'msg', 'from'].includes(keyId) ? 'id' : keyId

    //三個工作資料夾於檢測後即轉為絕對路徑(R-10 7), 其後只用該值: 紀錄與tag於使用端函數執行之後才讀寫, 其間工作目錄可能改變

    //fdTagRemove, 暫存標記為刪除數據資料夾
    let fdTagRemove = toAbsPath(rd.strictPath('fdTagRemove', './_tagRemove', { nonBlank: true }))

    //fdTaskCpActualSrc, 儲存完整任務狀態資料夾
    let fdTaskCpActualSrc = toAbsPath(rd.strictPath('fdTaskCpActualSrc', './_taskCpActualSrc', { nonBlank: true }))

    //fdTaskCpSrc, 儲存觸發任務狀態資料夾
    let fdTaskCpSrc = toAbsPath(rd.strictPath('fdTaskCpSrc', './_taskCpSrc', { nonBlank: true }))

    //funGetNew, 必須
    let funGetNew = rd.strict('funGetNew', null, isfun, 'a function')
    if (funGetNew === null) {
        throw new Error('invalid opt.funGetNew: must be a function')
    }

    //funGetCurrent, 必須
    let funGetCurrent = rd.strict('funGetCurrent', null, isfun, 'a function')
    if (funGetCurrent === null) {
        throw new Error('invalid opt.funGetCurrent: must be a function')
    }

    //funAdd, 給了而非函數即拒絕(不得視為未給而使各筆被記為成功)
    let funAdd = rd.strict('funAdd', null, isfun, 'a function')

    //funModify
    let funModify = rd.strict('funModify', null, isfun, 'a function')

    //funRemove
    let funRemove = rd.strict('funRemove', null, isfun, 'a function')

    //funAfterStart
    let funAfterStart = rd.strict('funAfterStart', null, isfun, 'a function')

    //funBeforeEnd
    let funBeforeEnd = rd.strict('funBeforeEnd', null, isfun, 'a function')

    //eventNameProcCallfunGetNew
    let eventNameProcCallfunGetNew = rd('eventNameProcCallfunGetNew', 'proc-callfun-getNew', isestr, 'a non-empty string', `'proc-callfun-getNew'`)

    //eventNameProcCallfunGetCurrent
    let eventNameProcCallfunGetCurrent = rd('eventNameProcCallfunGetCurrent', 'proc-callfun-getCurrent', isestr, 'a non-empty string', `'proc-callfun-getCurrent'`)

    //eventNameProcCompare
    let eventNameProcCompare = rd('eventNameProcCompare', 'proc-compare', isestr, 'a non-empty string', `'proc-compare'`)

    //eventNameProcAddCallfunAdd
    let eventNameProcAddCallfunAdd = rd('eventNameProcAddCallfunAdd', 'proc-add-callfun-add', isestr, 'a non-empty string', `'proc-add-callfun-add'`)

    //eventNameProcDiffCallfunModify
    let eventNameProcDiffCallfunModify = rd('eventNameProcDiffCallfunModify', 'proc-diff-callfun-modify', isestr, 'a non-empty string', `'proc-diff-callfun-modify'`)

    //eventNameProcRemoveCallfunRemove
    let eventNameProcRemoveCallfunRemove = rd('eventNameProcRemoveCallfunRemove', 'proc-remove-callfun-remove', isestr, 'a non-empty string', `'proc-remove-callfun-remove'`)

    //eventNameProcCallfunAfterStart
    let eventNameProcCallfunAfterStart = rd('eventNameProcCallfunAfterStart', 'proc-callfun-afterStart', isestr, 'a non-empty string', `'proc-callfun-afterStart'`)

    //eventNameProcCallfunBeforeEnd
    let eventNameProcCallfunBeforeEnd = rd('eventNameProcCallfunBeforeEnd', 'proc-callfun-beforeEnd', isestr, 'a non-empty string', `'proc-callfun-beforeEnd'`)

    //eventNameProcCoreDetect
    let eventNameProcCoreDetect = rd('eventNameProcCoreDetect', 'proc-coreDetect', isestr, 'a non-empty string', `'proc-coreDetect'`)

    //eventNameProcRetakeRemove
    let eventNameProcRetakeRemove = rd('eventNameProcRetakeRemove', 'proc-retake-remove', isestr, 'a non-empty string', `'proc-retake-remove'`)

    //eventNameProcCoreRetake
    let eventNameProcCoreRetake = rd('eventNameProcCoreRetake', 'proc-coreRetake', isestr, 'a non-empty string', `'proc-coreRetake'`)

    //useShowLog
    let useShowLog = rd('useShowLog', true, isbol, 'a boolean', 'true')

    //srLog, 各函數(info、warn、error)逐一判斷, 未提供者不紀錄
    let srLog = rd.read('srLog')
    if (srLog === undefined || srLog === null) {
        srLog = null
    }

    //mkFolderErr, 資料夾無法建立或使用之固定訊息(不帶路徑與原錯誤訊息, 取得系統錯誤碼時設於code); 紀錄資料夾與tag資料夾共用此一格式
    let mkFolderErr = (name, err) => {
        let msg = `invalid ${name}: can not be created or used as a folder`
        let code = get(err, 'code')
        if (typeof code === 'string' && code !== '') {
            return genErr(code, msg)
        }
        return new Error(msg)
    }

    //genTaskCp, 建立任務狀態紀錄(因不使用偵測端, 故設定fdTar=fdSrc); 紀錄資料夾無法建立或使用時(fsTaskCp拋錯)於建構時即拋固定訊息, 否則各項紀錄之讀寫皆失敗
    let genTaskCp = (fd, name) => {
        try {
            return fsTaskCp(fd, fd)
        }
        catch (err) {
            throw mkFolderErr(name, err)
        }
    }

    //prepTagFolder, 啟用刪除防抖時tag資料夾須可建立並作為資料夾使用(跟進連結, 指向資料夾之連結視為已存在), 否則建構時即拒絕, 不得到刪除階段才逐筆失敗
    let prepTagFolder = (fd, name) => {
        try {
            chkFsResult(fsCreateFolder(fd, { followLink: true }), 'failed to create folder')
        }
        catch (err) {
            throw mkFolderErr(name, err)
        }
    }

    //msgUnreadableFolders, 工作資料夾之實際位置讀不到時之固定訊息
    let msgUnreadableFolders = 'invalid working folders: they must be paths whose real location can be read'

    //chkFolders, 本輪所用之工作資料夾任兩個不得為同一處或互相包含, 依實際位置判定(wsemi fsIsPathOverlap: 跟進連結, 尚不存在者依其既存上層); 未啟用刪除防抖者不使用fdTagRemove, 不納入; 固定訊息不帶路徑; final為false時判不出者(如懸空之連結)不拋錯, 留待建立資料夾時以該資料夾之訊息拒絕
    let chkFolders = (final) => {
        let isOverlap = null
        try {
            isOverlap = fsIsPathOverlap([...(timeToleranceRemove > 0 ? [fdTagRemove] : []), fdTaskCpActualSrc, fdTaskCpSrc])
        }
        catch (err) {}
        if (isOverlap) {
            throw new Error('invalid working folders: they must not be the same or contain one another')
        }
        if (isOverlap === null && final) {
            throw new Error(msgUnreadableFolders)
        }
    }

    //check, 重疊者於建立資料夾之前即拒絕, 不留下資料夾
    chkFolders(false)

    //延遲偵測是否創建資料夾(選項已全部檢測通過)
    // if (timeToleranceModify >= 0 && !fsIsFolder(fdTagModify)) {
    //     fsCreateFolder(fdTagModify)
    // }
    if (timeToleranceRemove > 0) {
        prepTagFolder(fdTagRemove, 'fdTagRemove')
    }

    //otkActual, otk
    let otkActual = genTaskCp(fdTaskCpActualSrc, 'fdTaskCpActualSrc')
    let otk = genTaskCp(fdTaskCpSrc, 'fdTaskCpSrc')

    //check, 資料夾皆已存在而再判定1次: 判不出者不得當成沒有重疊; 不分大小寫之檔案系統上只差大小寫而原不存在者, 於此才判得為同一處
    chkFolders(true)

    //idSrc, 本來源之識別, 寫入所建之tag供分辨共用同一fdTagRemove之他來源: 取fdTaskCpActualSrc相對於fdTagRemove之實際路徑之雜湊(不含路徑原文; 兩資料夾在同一磁碟機或同一網路分享之下者, 整個專案搬移後不變); 實際位置讀不到者不得以其他寫法代替, 否則同一來源得不同識別而其tag被視為他來源
    let idSrc = ''
    if (timeToleranceRemove > 0) {
        let fdTagReal = fsRealPath(fdTagRemove)
        let fdActualReal = fsRealPath(fdTaskCpActualSrc)
        if (!fdTagReal || !fdActualReal) {
            throw new Error(msgUnreadableFolders)
        }
        idSrc = str2sha(path.relative(fdTagReal, fdActualReal).replaceAll(path.sep, '/'), 256)
    }

    //ev
    let ev = evem()

    //safeCall, console輸出之隔離, console拋錯不得影響偵測流程、該項之結果與其餘項之處理(srLog與事件派發已於callSrLog與emitEv隔離, 不拋錯)
    let safeCall = (fn) => {
        try {
            fn()
        }
        catch (err) {}
    }

    //getErrFields, 錯誤之字串代碼code(遮憑證)與HTTP狀態碼httpStatus(有限整數, 不轉型), 供併入事件與紀錄; 兩者各自判定, 不合或讀取拋錯者不帶該欄位
    let getErrFields = (err) => {
        let r = {}
        try {
            let code = err.code
            if (isestr(code)) {
                r.code = maskDiagText(code)
            }
        }
        catch (e) {}
        try {
            let httpStatus = err.httpStatus
            if (Number.isInteger(httpStatus)) {
                r.httpStatus = httpStatus
            }
        }
        catch (e) {}
        return r
    }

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
            callSrLog('error', [{ event: 'listener-error', name, ...getErrFields(err), msg: getErrorMessage(err) }])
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

    //reportErr, 流程中錯誤之唯一輸出處: console(useShowLog; console拋錯不外拋)、error事件與srLog.error; o為事件之欄位(event與主鍵等), 錯誤有字串代碼或HTTP狀態碼者另帶code、httpStatus; 後1個o使同名者(keyId為'code'或'httpStatus')保留主鍵值
    let reportErr = (o, err) => {
        if (useShowLog) {
            safeCall(() => {
                console.log(maskDiagErr(err))
            })
        }
        srLogError({ ...o, ...getErrFields(err), ...o, msg: maskDiagText(getErrorMessage(err)) })
    }

    //readTagNames, tag資料夾第1層之實際檔名(跟進連結); 讀取失敗拋固定訊息(系統錯誤碼設於code)
    let readTagNames = (fdTag) => {
        try {
            return fs.readdirSync(fdTag)
        }
        catch (err) {
            return chkFsResult({ error: err }, 'failed to read tag folder')
        }
    }

    //namesTag, 本輪已列舉之tag資料夾實際檔名集合, 尚未列舉或列舉失敗為null; 由本輪寫入或刪除tag者同步更新, 補掃開始時重新列舉
    let namesTag = null

    //getTagNames, 取得namesTag, 尚無時才列舉, 使各主鍵之判定共用1次列舉之結果; 列舉失敗者拋固定訊息而不保存
    let getTagNames = () => {
        if (namesTag === null) {
            namesTag = new Set(readTagNames(fdTagRemove))
        }
        return namesTag
    }

    //msgInvalidTagName, 主鍵值不可作為刪除tag檔名時之固定訊息(不帶主鍵值)
    let msgInvalidTagName = 'invalid key value for tag file'

    //getFpTag, 以主鍵值組tag檔路徑; 主鍵值須可作為單一檔名(wsemi isFileName, 依執行平台之規則; win32Strict使Windows另拒保留裝置名與尾端點或空白者, 此類tag寫不出, 須於此先列為失敗)且組得之路徑嚴格位於tag資料夾內(wsemi isPathInside), 不合者拋固定訊息, 呼叫端不得對任何tag檔讀寫或刪除
    let getFpTag = (fdTag, fn) => {

        //check
        if (!isFileName(fn, { win32Strict: true })) {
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

    //isTagKey, 主鍵值是否可組得tag檔路徑
    let isTagKey = (fdTag, fn) => {
        try {
            getFpTag(fdTag, fn)
            return true
        }
        catch (err) {
            return false
        }
    }

    //isUseTag, 該主鍵之刪除是否以tag等待: 啟用刪除防抖且主鍵值可作為tag檔名; 不可作為檔名者無從等待, 其任務狀態於各階段與收斂步驟皆依未啟用刪除防抖者處理
    let isUseTag = (id) => {
        return timeToleranceRemove > 0 && isTagKey(fdTagRemove, id)
    }

    //warnNoWait, 啟用刪除防抖而主鍵值不可作為tag檔名者, 移除其觸發任務後發出warn事件說明未等待; o為事件之欄位(event與主鍵等); 未啟用者不等待為正常, 不發
    let warnNoWait = (o) => {
        if (timeToleranceRemove > 0) {
            srLogWarn({ ...o, msg: 'key value can not be used as a tag file name, removed without waiting' })
        }
    }

    //msgTagNameConflict, tag資料夾內已有只差大小寫之他鍵tag(不分大小寫之檔案系統上兩主鍵指向同一檔)時之固定訊息(不帶主鍵值)
    let msgTagNameConflict = 'tag file of another key differs only by letter case'

    //msgTagForeign, 該主鍵之tag位置已有他來源之tag(共用同一fdTagRemove)時之固定訊息(不帶主鍵值)
    let msgTagForeign = 'tag file of this key belongs to another source'

    //warnForeignTag, 本輪首次讀到他來源之tag時發出warn事件, 每輪1次, 固定文字不列主鍵
    let warnForeignTag = once(() => {
        srLogWarn({ event: 'foreign-tag', msg: 'fdTagRemove has tag files of another source, use one folder for each source' })
    })

    //msgReadTagState, tag檔之狀態讀不到(權限、占用、開檔數過多等)時之固定訊息(不帶主鍵值與路徑)
    let msgReadTagState = 'failed to read the state of a tag file'

    //getTagInfo, 主鍵值fn之tag狀態{ state, rTag }: rTag只於state為'own'與'other'時有, 為以fsReadJson讀取之結果, 供其後判讀內容而不重讀
    //  state以資料夾內之實際檔名與主鍵逐字相等為準(不分大小寫之檔案系統上, 路徑存在不代表是自己之tag): 'own'(有逐字相同檔名之tag檔)、'none'(無, 含名稱或路徑超過檔案系統上限而不可能存在者)、'foreign'(該路徑之tag為共用同一資料夾之他來源所寫)、'other'(該路徑已有檔案, 但實際檔名與主鍵只差大小寫, 屬他鍵之tag); 後兩者不得刪除或覆寫
    //  來源以tag之idSrc欄位判定: 沒有該欄位者(舊版所寫、內容無法判讀或讀取失敗)視為自己者, 處置同以往
    //  主鍵值不合檔名規則者拋固定訊息(getFpTag); 狀態讀不到者拋固定訊息(系統錯誤碼設於code), 不得當成'none', 否則待刪中之tag會被重寫、他鍵之tag會被覆寫, 或tag未刪而回報已釋放
    let getTagInfo = (fdTag, fn) => {

        //fp
        let fp = getFpTag(fdTag, fn)

        //rKind, 該路徑目前之種類(不跟進連結)
        let rKind = fsGetEntryKind(fp)

        //check, 名稱或路徑超過檔案系統上限者不可能已有tag檔, 重試亦不會改變, 視為無tag; 主鍵值來自使用端數據, 當成讀不到會使該主鍵每輪皆失敗而funRemove永不被呼叫
        if (get(rKind, 'error.code') === 'ENAMETOOLONG') {
            return { state: 'none' }
        }

        //check, 路徑上無檔案(不存在, 或為資料夾、連結等檔案以外之種類)
        if (chkFsResult(rKind, msgReadTagState) !== 'file') {
            return { state: 'none' }
        }

        //names, 資料夾內之實際檔名
        let names = getTagNames()

        //rTag, 檔首之1個BOM由fsReadJson移除
        let rTag = fsReadJson(fp)

        //check, 他來源之tag
        let idSrcTag = get(rTag, 'success.idSrc')
        if (isestr(idSrcTag) && idSrcTag !== idSrc) {
            warnForeignTag()
            return { state: 'foreign' }
        }

        //數字主鍵以其字串形式比對
        return { state: names.has(String(fn)) ? 'own' : 'other', rTag }
    }

    //getTagState, 主鍵值fn之tag狀態
    let getTagState = (fdTag, fn) => {
        return getTagInfo(fdTag, fn).state
    }

    //chkTagWritable, 該主鍵之tag位置為他鍵或他來源之tag者拋固定訊息, 不得視為自己之tag, 亦不得覆寫; 否則回傳tag狀態('own'或'none')
    let chkTagWritable = (fdTag, fn) => {
        let state = getTagState(fdTag, fn)
        if (state === 'other') {
            throw new Error(msgTagNameConflict)
        }
        if (state === 'foreign') {
            throw new Error(msgTagForeign)
        }
        return state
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
            idSrc,
        }

        //fsWriteTextAtomic, 原子寫入(同資料夾暫存檔再取代), 行程中途結束時不留半份tag; 上層資料夾須已存在(建構時已確認), 失敗拋固定訊息(系統錯誤碼設於code)
        let r = fsWriteTextAtomic(fp, JSON.stringify(o), { createParent: false })
        chkFsResult(r, 'failed to write tag file')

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

    //keysTagRound, 本輪已寫入刪除tag之主鍵(字串形式, 即tag之實際檔名), 供補掃略過: 本輪才寫入者不得於同輪釋放
    let keysTagRound = new Set()

    //addTagRemove
    let addTagRemove = async (fn) => {
        let r = await addTagCore('remove', fn)
        keysTagRound.add(String(fn))
        if (namesTag !== null) {
            namesTag.add(String(fn))
        }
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

        //check, 預期要有自己之tag檔, 若無(含他鍵與他來源之tag)則不處理
        let { state, rTag } = getTagInfo(fdTag, fn)
        if (state !== 'own') {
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
        if (!Number.isFinite(timeNow)) {
            throw new Error(`invalid timeNow`) //預期調用checkTagCore時若checkTime=true就一定要給timeNow, 沒給就報錯確保程式一定要通過單元測試
        }

        //o, 讀取與解析失敗拋固定訊息(不帶檔案內容與路徑, 系統錯誤碼設於code)
        let o = chkFsResult(rTag, rTag.error instanceof SyntaxError ? 'invalid json in tag file' : 'failed to read tag file')

        //time
        let time = get(o, 'time')

        //check, 時間缺漏或無效(非addTagCore以now2str所寫之格式YYYY-MM-DDTHH:mm:ss加Z或±HH:mm)視為無法判讀而拋錯, 不得比較成永不超時而靜默保留; 須先於timeTZ2ms(其另收帶毫秒之時間, 非tag之格式)
        if (!istimeTZ(time)) {
            throw new Error(`invalid time in tag file`)
        }

        //num, 距tag時間之毫秒數
        let num = timeNow - timeTZ2ms(time)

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

    //getRealName, 路徑fp之實際檔名(不分大小寫之檔案系統上可能與所給者只差大小寫), 取不到(已消失、權限不足等)為null
    let getRealName = (fp) => {
        try {
            return path.basename(fs.realpathSync.native(fp))
        }
        catch (err) {
            return null
        }
    }

    //releaseTagCore, 回傳是否有刪除tag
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

        //check, 有自己之tag檔才刪除(只差大小寫之他鍵tag與他來源之tag不刪)
        if (getTagState(fdTag, fn) !== 'own') {
            return false
        }

        //check, 再以該路徑之實際檔名確認: 上列判定所用之檔名集合為本輪稍早列舉者, 其後該檔可能已改為只差大小寫之他鍵tag; 只查此一檔而不重新列舉, 取不到者不刪
        if (getRealName(fp) !== String(fn)) {
            return false
        }

        //fsDeleteFileSafe, 釋放即取消待刪, 內容無法判讀之tag亦直接刪除; 占用類錯誤(Windows下被他行程開著)有界重試, 同步阻塞合計50毫秒(retries: 1)
        let r = fsDeleteFileSafe(fp, { retries: 1 })

        //check, 刪除失敗拋固定訊息(系統錯誤碼設於code)
        chkFsResult(r, 'failed to delete tag file')

        //check, 刪除當下已不存在者未刪除任何檔
        if (r.absent === true) {
            return false
        }

        //namesTag
        if (namesTag !== null) {
            namesTag.delete(String(fn))
        }

        return true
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

    //releaseTagReport, 釋放已判得之tag並依結果發出事件, 回傳是否有刪除tag; o為事件之欄位(event與主鍵等); 判得之後該位置才被改為他鍵或他來源之tag、或已消失者未刪除任何檔, 發出warn事件而不得回報release-tag
    let releaseTagReport = async (o, fn) => {
        let b = await releaseTagRemove(fn)
        if (b) {
            srLogInfo({ ...o, msg: 'release-tag' })
        }
        else {
            srLogWarn({ ...o, msg: 'tag file changed or disappeared after it was checked, not released' })
        }
        return b
    }

    //resRound, 本輪結果: success為逐項處理成功之主鍵值, failed為逐項處理失敗之項, msgCancel為本輪未進入逐項處理之取消訊息, compare為比對所得之筆數(同比對事件之各num欄位), 本輪未完成比對者為null
    let resRound = {
        success: {
            add: [],
            modify: [],
            remove: [],
        },
        failed: [],
        msgCancel: '',
        compare: null,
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
            compare: resRound.compare === null ? null : { ...resRound.compare },
        }
    }

    //failItem, 記錄逐項處理失敗之項, 不中止本輪(其餘項照常處理); msg為固定詞彙, 原錯誤訊息(遮憑證)與代碼僅記於error事件
    let failItem = (mode, event, id, msg, err) => {
        resRound.failed.push({ id, mode, event, msg })
        reportErr({ event, [keyField]: id }, err)
    }

    //cancelStageMain, 主階段取消(不進入逐項處理或無可處理者)
    let cancelStageMain = (msg) => {
        resRound.msgCancel = msg
        srLogInfo({ event: 'cancel-stage-main', msg })
    }

    //msgFailTaskState, 逐項處理中任務狀態更新失敗(於使用端函數之前寫入註記, 或使用端函數成功後更新紀錄)之固定訊息
    let msgFailTaskState = 'failed to update task state'

    //setPending, 呼叫funAdd或funModify之前把該項之完整任務寫為註記值, 寫不出時拋錯而該項不得呼叫使用端函數: 使用端既有數據之改變先於紀錄之更新, 若其間寫檔失敗或行程中止, 其後各輪比對不出差異, 須由此註記得知尚未完成
    let setPending = (id) => {
        otkActualSrc.set(id, hashPending)
    }

    //getTagFolder, tag資料夾之列舉結果{ names, err }: names為實際檔名之集合(namesTag), 無法列舉時為null而err為錯誤; 供收斂步驟與刪除階段於呼叫funRemove之前判定, 失敗者亦不重試, 各主鍵共用其結果
    let getTagFolder = once(() => {
        try {
            return { names: getTagNames(), err: null }
        }
        catch (err) {
            return { names: null, err }
        }
    })

    //getKeys, 各筆數據之主鍵(字串形式)集合; 各筆須為比對所接受者(以同一比對函數檢測: 有有效之主鍵且不重複), 否則回傳null
    let getKeys = (items) => {
        try {
            return new Set(Object.keys(ltdtDiffByKey([], items, keyId).infor))
        }
        catch (err) {
            return null
        }
    }

    //genErrRow, 某筆無法轉為JSON之錯誤, name為取得該筆之使用端函數名; 訊息固定, 不帶該筆之內容(原訊息可含欄位名或使用端toJSON所拋之文字)
    let genErrRow = (name, err) => {
        return Object.assign(new Error(`a row of ${name} can not be converted to JSON`), getErrFields(err))
    }

    //getHash, 某筆數據寫入紀錄之雜湊
    let getHash = (v, name) => {
        let s = ''
        try {
            s = JSON.stringify(v)
        }
        catch (err) {
            throw genErrRow(name, err)
        }
        return str2b64(s)
    }

    //getBadRow, 比對拋錯時, 找出兩份數據皆有之主鍵中無法轉為JSON之第1筆, 回傳{ id, err }; 以比對函數比對該筆與其自身判定, 使判準(含巢狀過深者)與次序同比對; 錯誤為數據本身不為比對所接受者(如主鍵無效或重複)或找不到者回傳null
    let getBadRow = (itemsNew, itemsCur) => {
        if (getKeys(itemsNew) === null || getKeys(itemsCur) === null) {
            return null
        }
        try {
            let kpNew = new Map(itemsNew.map((v) => [v[keyId], v]))
            for (let vCur of itemsCur) {
                let id = vCur[keyId]
                if (!kpNew.has(id)) {
                    continue
                }
                for (let [name, v] of [['funGetCurrent', vCur], ['funGetNew', kpNew.get(id)]]) {
                    try {
                        ltdtDiffByKey([v], [v], keyId)
                    }
                    catch (err) {
                        return { id, err: genErrRow(name, err) }
                    }
                }
            }
        }
        catch (err) {}
        return null
    }

    //keysNew, 本輪最新數據之主鍵, 供取消待刪與補掃略過: 來源仍有之項目, 不論何種原因皆不得於補掃移除其觸發任務; 未取得最新數據(funGetNew拋錯、回傳非陣列或空陣列, 或主階段未執行)、或比對不接受者為null, 無從判定來源仍有哪些項目, 該輪不釋放任何待刪項目
    let keysNew = null

    //keysData, 本輪最新數據與既有數據之主鍵, 比對成功後才設定; null為無從判定, 補掃不刪除已無觸發任務之tag
    let keysData = null

    //timeRound, 本輪之起始時刻(主階段開始前, ms), 供補掃判定tag是否到期: 主階段之耗時不得算進容許時間
    let timeRound = null

    //keysReleased, 本輪已由releaseReturned刪除其tag而尚未發出release-tag事件之主鍵; 於處理該項時發出(收斂步驟或新增階段), 本輪未處理到該項者於補掃開始時發出
    let keysReleased = new Set()

    //otkActualSrc, otkSrc, 完整任務與觸發任務之紀錄
    let otkActualSrc = null
    let otkSrc = null

    //releaseReturned, 待刪中(自己之tag與觸發任務在, 完整任務不在)之項目再現於最新數據者, 刪除其tag而取消待刪: 若留著, 其後真正缺漏時會依舊tag之時間釋放, 未等滿容許時間
    //  於取得最新數據後隨即執行, 不等既有數據與比對: 該輪其後失敗或中止者亦不留下該tag
    //  完整任務讀不到者視同不在(來源仍有該項目, 其tag不論為待刪中或前次殘留皆不再需要); 觸發任務讀不到或不在者不處理
    //  刪除失敗者不記錄: 其後補齊紀錄或新增成功時再刪除1次, 仍失敗時由該處記錄; 該輪未處理到該主鍵者不再試亦不記錄(已載明為限制)
    let releaseReturned = async () => {

        //check, 未啟用刪除防抖、未取得最新數據或比對不接受者
        if (keysNew === null) {
            return
        }

        //kpActual, kpTrigger
        let kpActual = {}
        let kpTrigger = {}
        try {
            kpTrigger = otkSrc.readKp()
            kpActual = otkActualSrc.readKp()
        }
        catch (err) {}

        for (let id of keysNew) {
            if (isestr(kpTrigger[id]) && !isestr(kpActual[id])) {
                try {
                    if (await releaseTagRemove(id)) {
                        keysReleased.add(id)
                    }
                }
                catch (err) {}
            }
        }

    }

    //convergeState, 收斂步驟(每輪於主階段取得兩份數據且比對成功後執行1次): 某次寫入失敗或行程中途結束後, 主鍵之狀態(自己之tag之有無; 完整任務為無、註記值或雜湊; 觸發任務之有無)可能與兩份數據不符, 而其後各輪比對不出差異, 於此使其收斂; 不呼叫使用端函數; 未啟用刪除防抖者與主鍵值不可作為tag檔名者(isUseTag為否)無tag, 其餘處置相同
    //  主鍵同時在兩份數據: 補寫缺漏之紀錄, 成功後才釋放所餘之tag; 完整任務為雜湊者以其為準; 為註記值者由既有數據(使用端函數實際做到之結果)重算, 先寫觸發任務後寫完整任務; 不在者由該筆數據計算, 先寫完整任務後寫觸發任務; 兩紀錄與tag皆無者(如啟用本套件之前即有之既有數據)不處理
    //    為註記值而觸發任務與tag皆不在, 且兩份內容不同者不補寫: 可能為啟用之前即有之既有數據而funModify未成功, 補寫會使觸發端收到舊內容之新增; 由變更階段處理, 成功後才寫入觸發任務
    //  主鍵不在兩份數據: 註記值視同完整任務仍在; 啟用刪除防抖時觸發任務在者先寫tag(完整任務仍在者其tag為前次殘留, 以現在時間重寫), 成功後才移除完整任務, 其後由補掃依容許時間釋放; 觸發任務不在者只移除完整任務, 所餘之tag由補掃於到期後刪除; 未啟用者先移除觸發任務後移除完整任務
    //  主鍵只在其一: 由新增、刪除階段處理
    //  取數據失敗、回傳無效(含比對所拒之數據)、無數據、tag資料夾無法列舉、紀錄讀不到之輪不執行(同一故障由主階段、補掃與逐項處理階段記錄, 此處不重複); 單一主鍵失敗記錄error事件續下一個, 下輪再試, 不影響本輪結果
    let convergeState = async(r, itemsCur) => {
        try {

            //keyOf
            let keyOf = (v) => String(v[keyId])

            //keysDel, keysAdd, 只在既有數據與只在最新數據之主鍵; keysDiff, 在兩份數據而內容不同之主鍵
            let keysDel = new Set(r.del.map(keyOf))
            let keysAdd = new Set(r.add.map(keyOf))

            //kpBoth, 主鍵同時在兩份數據者之該筆數據; 兩份內容不同者取既有數據(最新內容於變更階段之funModify成功後才寫入)
            let kpCur = new Map(itemsCur.map((v) => [keyOf(v), v]))
            let kpBoth = new Map(r.same.map((v) => [keyOf(v), v]))
            let keysDiff = new Set(r.diff.map(keyOf))
            for (let k of keysDiff) {
                kpBoth.set(k, kpCur.get(k))
            }

            //keysData
            keysData = new Set([...keysDel, ...keysAdd, ...kpBoth.keys()])

            //names, 未啟用刪除防抖者無tag, 不讀取tag資料夾(可不存在)
            let names = timeToleranceRemove > 0 ? getTagFolder().names : new Set()
            if (names === null) {
                return
            }

            //kpActual, kpTrigger, 兩紀錄之全部主鍵與hash
            let kpActual = null
            let kpTrigger = null
            try {
                kpActual = otkActualSrc.readKp()
                kpTrigger = otkSrc.readKp()
            }
            catch (err) {
                return
            }

            for (let id of new Set([...Object.keys(kpActual), ...Object.keys(kpTrigger), ...names])) {

                //check, 只在既有數據者由刪除階段處理, 只在最新數據者由新增階段處理
                if (keysDel.has(id) || keysAdd.has(id)) {
                    continue
                }

                //check, 其tag已於取得最新數據時刪除
                if (keysReleased.delete(id)) {
                    srLogInfo({ event: eventNameProcRetakeRemove, [keyField]: id, from: 'debounce', msg: 'release-tag' })
                }

                //hasActual, isPending, hasTrigger
                let hashActual = kpActual[id]
                let hashTrigger = kpTrigger[id]
                let hasActual = isestr(hashActual)
                let isPending = hashActual === hashPending
                let hasTrigger = isestr(hashTrigger)

                //check, 已與兩份數據相符(穩態下之多數), 不查詢檔案
                if (kpBoth.has(id) && hasActual && hashActual === hashTrigger && !names.has(id)) {
                    continue
                }

                //check, 不在兩份數據且兩紀錄皆無者(只有tag資料夾內之項目)無處置, 不查詢檔案; 其釋放由補掃判定
                if (!kpBoth.has(id) && !hasActual && !hasTrigger) {
                    continue
                }

                //useTag
                let useTag = isUseTag(id)

                try {

                    //tagState, 狀態讀不到者拋錯, 該主鍵本輪不處理(紀錄與tag皆不動), 下輪再試
                    let tagState = useTag ? getTagState(fdTagRemove, id) : 'none'
                    let hasTag = tagState === 'own'

                    if (kpBoth.has(id)) {

                        //check, 觸發任務與tag皆不在: 完整任務亦不在者不處理; 為註記值而兩份內容不同者由變更階段處理
                        if (!hasTrigger && !hasTag && (!hasActual || (isPending && keysDiff.has(id)))) {
                            continue
                        }

                        //hash, 完整任務為雜湊者取其值(最近一次成功處理時所寫), 為註記值者由既有數據計算, 不在者由該筆數據計算
                        let hash = hashActual
                        if (!hasActual || isPending) {
                            hash = getHash(isPending ? kpCur.get(id) : kpBoth.get(id), isPending || keysDiff.has(id) ? 'funGetCurrent' : 'funGetNew')
                        }

                        //完整任務不在者先寫完整任務, 使其後任一失敗皆不致留下待刪中之狀態(tag與觸發任務在而完整任務不在); 為註記值者最後才改寫, 任一失敗時註記仍在而下輪再試
                        let b = !hasActual || hashTrigger !== hash
                        if (!hasActual) {
                            otkActualSrc.set(id, hash)
                        }
                        if (hashTrigger !== hash) {
                            otkSrc.set(id, hash)
                        }
                        if (isPending) {
                            otkActualSrc.set(id, hash)
                        }
                        if (b) {
                            srLogInfo({ event: eventNameProcRetakeRemove, [keyField]: id, from: 'debounce', msg: 'restore-record' })
                        }

                        //releaseTagRemove, 紀錄補齊後才釋放
                        if (hasTag) {
                            await releaseTagReport({ event: eventNameProcRetakeRemove, [keyField]: id, from: 'debounce' }, id)
                        }

                    }
                    else if (useTag) {

                        //b, 是否須寫tag; 待刪中者(完整任務已不在而tag在)不重寫, 否則每輪刷新起算時間而永不到期
                        let b = hasTrigger && (hasActual || !hasTag)

                        //check, 該位置為只差大小寫之他鍵tag或他來源之tag者不得覆寫, 該tag排除後才處理
                        if (b && (tagState === 'other' || tagState === 'foreign')) {
                            continue
                        }

                        //先寫tag後移除完整任務: 寫tag失敗時狀態不變
                        if (b) {
                            await addTagRemove(id)
                        }
                        if (hasActual) {
                            otkActualSrc.remove(id)
                        }
                        if (b || hasActual) {
                            srLogInfo({ event: eventNameProcRetakeRemove, [keyField]: id, from: 'debounce', msg: b ? 'add-tag' : 'remove-record' })
                        }

                    }
                    else if (hasActual || hasTrigger) {

                        //未啟用刪除防抖者無容許時間(主鍵值不可作為tag檔名者亦不等待), 先移除觸發任務後移除完整任務: 任一失敗時仍有紀錄可據以再試
                        if (hasTrigger) {
                            otkSrc.remove(id)
                            warnNoWait({ event: eventNameProcRetakeRemove, [keyField]: id, from: 'debounce' })
                        }
                        if (hasActual) {
                            otkActualSrc.remove(id)
                        }
                        srLogInfo({ event: eventNameProcRetakeRemove, [keyField]: id, from: 'debounce', msg: 'remove-record' })

                    }
                }
                catch (err) {
                    reportErr({ event: eventNameProcCoreRetake, [keyField]: id, from: 'debounce' }, err)
                }

            }

        }
        catch (err) {
            reportErr({ event: eventNameProcCoreRetake, from: 'debounce' }, err)
        }
    }

    //coreDetect
    let coreDetect = async() => {

        //因core執行初期ev尚未回傳給外部監聽, 故須delay延遲脫勾
        await delay(1)

        //ts
        let ts = Date.now()
        timeRound = ts

        //calcTimeRun
        let calcTimeRun = () => {

            //te
            let te = Date.now()

            //r, 秒數捨去小數
            let r = {
                timeRunStart: date2str(ts),
                timeRunEnd: date2str(te),
                timeRunSpent: `${Math.trunc((te - ts) / 1000)}s`,
            }

            return r
        }

        srLogInfo({ event: 'start', timeRunStart: date2str(ts), msg: 'running...' })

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
                    if (isThenable(q)) {
                        q = await q
                    }

                    srLogInfo({ event: eventNameProcCallfunAfterStart, msg: 'done' })
                }
                catch (err) {
                    reportErr({ event: eventNameProcCallfunAfterStart }, err)
                    msgExit = `error at ${eventNameProcCallfunAfterStart}`
                }
            }

            //check
            if (isestr(msgExit)) {
                resRound.msgCancel = msgExit //開始前階段有錯誤, 主階段不執行
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                    })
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
                    if (isThenable(q)) {
                        q = await q
                    }

                    //check, 須回傳陣列, 非陣列視為錯誤(ltdtDiffByKey對非陣列輸入會回空結果而靜默不做任何同步), 訊息不帶回傳值
                    if (!isarr(q)) {
                        throw new Error(`funGetNew must return an array`)
                    }

                    //save
                    itemsAtt = q

                    //keysNew, 須於呼叫其後之使用端函數前取得(其可能改動各筆數據); 空陣列視同未取得最新數據
                    if (timeToleranceRemove > 0 && size(itemsAtt) > 0) {
                        keysNew = getKeys(itemsAtt)
                    }

                    srLogInfo({ event: eventNameProcCallfunGetNew, num: size(q), msg: 'done' })
                }
                catch (err) {
                    reportErr({ event: eventNameProcCallfunGetNew }, err)
                    msgExit = `error at ${eventNameProcCallfunGetNew}`
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                    })
                }
                cancelStageMain(msgExit)
                return
            }

            //releaseReturned
            await releaseReturned()

            //itemsCur
            let itemsCur = []
            if (true) {
                try {
                    srLogInfo({ event: eventNameProcCallfunGetCurrent, msg: 'start...' })

                    //funGetCurrent
                    let q = funGetCurrent()
                    if (isThenable(q)) {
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
                    reportErr({ event: eventNameProcCallfunGetCurrent }, err)
                    msgExit = `error at ${eventNameProcCallfunGetCurrent}`
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                    })
                }
                cancelStageMain(msgExit)
                return
            }

            //check, itemsAtt第1次執行預期一定有數據, 第n次執行無數據視為非預期被清空須報錯
            if (size(itemsAtt) === 0) {
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`invalid data, task canceled`) //程序發生錯誤, 不進行後續動作
                    })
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

                    //save
                    resRound.compare = { numRemove: numDel, numAdd, numModify: numDiff, numSame }

                    srLogInfo({ event: eventNameProcCompare, ...resRound.compare, msg: 'done' })
                }
                catch (err) {

                    //bad, 因某筆無法轉為JSON而失敗者指出其來源與主鍵; 本輪整體取消, 不只略過該筆(否則使用端以為已同步)
                    let bad = getBadRow(itemsAtt, itemsCur)
                    if (bad === null) {
                        reportErr({ event: eventNameProcCompare }, err)
                    }
                    else {
                        reportErr({ event: eventNameProcCompare, [keyField]: bad.id }, bad.err)
                    }

                    msgExit = `error at ${eventNameProcCompare}`
                    keysNew = null //比對不接受之數據不得據以釋放待刪項目
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                    })
                }
                cancelStageMain(msgExit)
                return
            }

            //check, 不可達之防禦: 兩輸入已先通過陣列檢查, ltdtDiffByKey必回物件, 拋錯者已於上方isestr(msgExit)結束
            if (!iseobj(r)) {
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`can not calculate the difference, task canceled`) //無法計算當前取得與已儲存數據之差異, 不進行後續動作
                    })
                }
                cancelStageMain('can not calculate the difference between the data before and after')
                return
            }

            //convergeState, 不論本輪有無差異皆執行(狀態與數據不符者, 比對不出差異)
            await convergeState(r, itemsCur)

            //check
            if (size(r.del) === 0 && size(r.add) === 0 && size(r.diff) === 0) {
                //當前取得與已儲存數據無差異, 不進行後續動作
                cancelStageMain('no difference')
                return
            }

            //trigger del
            await pmSeries(r.del, async(v) => {

                //id, 呼叫使用端函數前取得, 其後之紀錄、tag與結果一律用之, 不再由v讀主鍵(函數可能改動v)
                let id = v[keyId]

                //useTag
                let useTag = isUseTag(id)

                try {
                    srLogInfo({ event: eventNameProcRemoveCallfunRemove, [keyField]: id, msg: 'start...' })

                    //check, 啟用刪除防抖時先判定tag狀態: tag資料夾無法列舉或已消失(不論該主鍵有無tag), 或同位置已有只差大小寫之他鍵tag或他來源之tag者, 不呼叫funRemove(否則使用端既有數據已無該筆, 下輪不再比對出差異而狀態停住); 主鍵值不可作為tag檔名者不使用tag, 不判定
                    if (useTag) {
                        try {
                            let { err: errTagFolder } = getTagFolder()
                            if (errTagFolder !== null) {
                                throw errTagFolder
                            }
                            chkTagWritable(fdTagRemove, id)
                        }
                        catch (err) {
                            failItem('remove', eventNameProcRemoveCallfunRemove, id, msgFailTaskState, err)
                            return
                        }
                    }

                    //funRemove
                    if (isfun(funRemove)) {
                        let q = funRemove(v)
                        if (isThenable(q)) {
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

                    //check
                    if (!useTag) {
                        //若未給予刪除誤差, 或主鍵值不可作為tag檔名而無從等待, 先移除觸發任務後移除完整任務: 任一失敗時仍有紀錄可供收斂步驟再試

                        //otkSrc.remove
                        otkSrc.remove(id)
                        warnNoWait({ event: eventNameProcRemoveCallfunRemove, [keyField]: id })

                        //otkActualSrc.remove
                        otkActualSrc.remove(id)

                        srLogInfo({ event: eventNameProcRemoveCallfunRemove, [keyField]: id, msg: 'done' })
                    }
                    else {
                        //若有給予刪除誤差

                        //tagState, 以實際檔名判定是否已有自己之tag; funRemove執行期間該位置可能改變, 故於其後再判定一次, 已為他鍵或他來源之tag者該項失敗而不更新任務狀態
                        let tagState = chkTagWritable(fdTagRemove, id)

                        //b, 本次是否新建tag
                        let b = tagState === 'none'

                        //bLeft, 自己之tag已存在而完整任務仍在者, 該tag為前次殘留(項目再現時釋放tag失敗、未能判得該tag, 或於寫入紀錄後刪tag前中止), 其時間不是本次缺漏之起算時間, 須以現在時間重寫; 完整任務已不在者為待刪中之tag, 不重寫(否則每輪刷新起算時間而永不到期)
                        let bLeft = !b && isestr(otkActualSrc.get(id))

                        //先寫[刪除tag], 後移除完整任務: 寫tag失敗時完整任務未動; 若先移除完整任務而寫tag失敗, 使用端之funRemove已成功(既有數據已無該筆), 下輪不再比對出差異, 觸發任務將永遠留著
                        if (b || bLeft) {
                            await addTagRemove(id)
                        }

                        //otkActualSrc.remove
                        try {
                            otkActualSrc.remove(id)
                        }
                        catch (err) {
                            //移除失敗: 刪除本次新建之tag(原已存在之tag不刪, 含本次重寫者), 使狀態回到本項處理前; 刪tag亦失敗時原錯誤另行紀錄, 該項以刪tag失敗為原因(孤兒tag須處理)
                            if (b) {
                                try {
                                    await releaseTagRemove(id)
                                }
                                catch (errTag) {
                                    reportErr({ event: eventNameProcRemoveCallfunRemove, [keyField]: id }, err)
                                    throw errTag
                                }
                            }
                            throw err
                        }

                        //check, 是否本次寫入tag(新建或重寫)
                        if (b || bLeft) {
                            srLogInfo({ event: eventNameProcRemoveCallfunRemove, [keyField]: id, msg: 'add-tag' })
                        }
                        else {
                            //若已位於刪除清單, 不處理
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

                //id, 呼叫使用端函數前取得, 使註記與其後之紀錄為同一主鍵
                let id = v[keyId]

                try {
                    srLogInfo({ event: eventNameProcAddCallfunAdd, [keyField]: id, msg: 'start...' })

                    //check, 其tag已於取得最新數據時刪除
                    if (keysReleased.delete(String(id))) {
                        srLogInfo({ event: eventNameProcAddCallfunAdd, [keyField]: id, msg: 'release-tag' })
                    }

                    //setPending, 寫不出者不呼叫funAdd
                    try {
                        setPending(id)
                    }
                    catch (err) {
                        failItem('add', eventNameProcAddCallfunAdd, id, msgFailTaskState, err)
                        return
                    }

                    //funAdd
                    if (isfun(funAdd)) {
                        let q = funAdd(v)
                        if (isThenable(q)) {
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

                    //hash
                    let hash = getHash(v, 'funGetNew')

                    //otkSrc.set, 先於完整任務: 其間失敗或中止者完整任務仍為註記值, 下輪由收斂步驟補齊
                    otkSrc.set(id, hash)

                    //otkActualSrc.set, 改寫註記值
                    otkActualSrc.set(id, hash)

                    //check, 主鍵值不可作為tag檔名者不可能有tag
                    if (isUseTag(id)) {
                        //若有給予刪除誤差

                        //checkTagRemove
                        let r = await checkTagRemove(id, { checkTime: false })

                        //check, 是否位於刪除清單
                        if (r.b) {
                            //若位於刪除清單, 呼叫releaseTagRemove清除[刪除tag]

                            //releaseTagReport
                            await releaseTagReport({ event: eventNameProcAddCallfunAdd, [keyField]: id }, id)
                        }
                        else {
                            //若非位於刪除清單, 不處理
                        }

                    }

                    srLogInfo({ event: eventNameProcAddCallfunAdd, [keyField]: id, msg: 'done' })
                }
                catch (err) {
                    failItem('add', eventNameProcAddCallfunAdd, id, msgFailTaskState, err)
                    return
                }

                resRound.success.add.push(id)

            })

            //trigger diff
            await pmSeries(r.diff, async(v) => {

                //id, 呼叫使用端函數前取得, 使註記與其後之紀錄為同一主鍵
                let id = v[keyId]

                try {
                    srLogInfo({ event: eventNameProcDiffCallfunModify, [keyField]: id, msg: 'start...' })

                    //setPending, 寫不出者不呼叫funModify
                    try {
                        setPending(id)
                    }
                    catch (err) {
                        failItem('modify', eventNameProcDiffCallfunModify, id, msgFailTaskState, err)
                        return
                    }

                    //funModify
                    if (isfun(funModify)) {
                        let q = funModify(v)
                        if (isThenable(q)) {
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
                    let hash = getHash(v, 'funGetNew')

                    //otkSrc.set, 先於完整任務: 其間失敗或中止者完整任務仍為註記值, 下輪由收斂步驟補齊
                    otkSrc.set(id, hash)

                    //otkActualSrc.set, 改寫註記值
                    otkActualSrc.set(id, hash)

                    srLogInfo({ event: eventNameProcDiffCallfunModify, [keyField]: id, msg: 'done' })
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
                    if (isThenable(q)) {
                        q = await q
                    }

                    srLogInfo({ event: eventNameProcCallfunBeforeEnd, msg: 'done' })
                }
                catch (err) {
                    reportErr({ event: eventNameProcCallfunBeforeEnd }, err)
                    msgExit = `error at ${eventNameProcCallfunBeforeEnd}`
                }
            }

            //check
            if (isestr(msgExit)) {
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`error occurred, task canceled`) //程序發生錯誤, 不進行後續動作
                    })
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

    //keysRun, 本輪所用之任務紀錄資料夾(實際路徑; 資料夾已於genTaskCp確認可用, 取不到實際路徑時用絕對路徑)
    let keysRun = [fdTaskCpActualSrc, fdTaskCpSrc].map((fd) => fsRealPath(fd) || path.resolve(fd))

    //check, 同一行程內已有一輪使用相同之任務紀錄資料夾(同時改寫同一份紀錄且同一項重複處理), 本輪取消: 不登記、不移除他輪之登記、不呼叫任何使用端函數; 判定與登記之間不得有await; 只共用fdTagRemove者不攔
    if (keysRun.some((k) => keysRunning.has(k))) {

        //msgOverlap
        let msgOverlap = 'another round is running with the same task record folders'

        //須delay延遲脫勾, 使呼叫端已掛上監聽
        delay(1)
            .then(() => {
                resRound.msgCancel = msgOverlap
                if (useShowLog) {
                    safeCall(() => {
                        console.log(`${msgOverlap}, task canceled`)
                    })
                }
                srLogWarn({ event: 'cancel-stage-main', msg: msgOverlap })
                emitEv('end', getResRound())
            })

        return ev
    }
    for (let k of keysRun) {
        keysRunning.add(k)
    }

    let pmDetect = coreDetect()
        .catch((err) => {
            reportErr({ event: eventNameProcCoreDetect }, err)
        })

    //reTmpTagName, wsemi fsWriteTextAtomic之暫存檔名樣式(「目標檔名.行程pid-時間戳base36-隨機碼.tmp」, 隨機碼至多4碼)
    let reTmpTagName = /\.\d+-[0-9a-z]+-[0-9a-z]{0,4}\.tmp$/

    let coreRetake = async() => {

        //check
        if (timeToleranceRemove <= 0) {
            //不使用偵測延遲刪除
            return
        }

        //check, 主階段於建立紀錄前即失敗(該錯誤已由主階段記錄)
        if (otkSrc === null) {
            return
        }

        //已取消待刪而本輪未處理到該項者(取既有數據失敗、比對不接受, 或收斂步驟因紀錄或tag資料夾讀不到而未執行)
        for (let id of keysReleased) {
            srLogInfo({ event: eventNameProcRetakeRemove, [keyField]: id, from: 'debounce', msg: 'release-tag' })
        }

        //timeNow, 以本輪起始時刻判定是否到期: 前次之tag於主階段執行期間才到期者留待下一輪
        let timeNow = timeRound

        //namesRemove, 刪除tag皆平放於fdTagRemove下, 僅列舉第1層; 重新列舉1次, 其後逐tag之判定共用其結果
        let namesRemove = readTagNames(fdTagRemove)
        namesTag = new Set(namesRemove)

        // //namesModify
        // let namesModify = readTagNames(fdTagModify)

        //getRecords, 兩紀錄之全部主鍵與hash{ kpActual, kpTrigger, err }: 首次須判定時各讀1次, 其後各tag共用(同一tag檔名只處理1次, 本步驟所移除者不會再被判定); 讀取失敗者不重試, 錯誤以回傳值保存而由各tag各自記錄
        let getRecords = once(() => {
            try {
                return { kpActual: otkActualSrc.readKp(), kpTrigger: otkSrc.readKp(), err: null }
            }
            catch (err) {
                return { err }
            }
        })

        //逐tag處理, 單一tag失敗(如tag檔內容不可解析)記錄error事件後續下一個, 回呼不得向pmSeries拋錯(pmSeries遇reject即停)
        await pmSeries(namesRemove, async(name) => {

            //check, 本輪才寫入之tag不得於同輪釋放(tag之時間只到秒, 且系統時間可能於輪內被調整, 不能只憑時間比較)
            if (keysTagRound.has(name)) {
                return
            }

            //check, 原子寫入tag時行程中止所殘留之暫存檔不是tag, 於讀取內容之前即略過(不警告、不報錯、不刪除): 其內容可能完整且為他來源所寫; 觸發任務紀錄內有該主鍵者為檔名恰符合此樣式之合法主鍵, 其tag照常處理
            if (reTmpTagName.test(name) && !isestr(get(getRecords(), ['kpTrigger', name]))) {
                return
            }

            try {

                //checkTagRemove
                let r = await checkTagRemove(name, { timeNow, checkTime: true }) //name對應v[keyId]

                //kpActual, kpTrigger, 紀錄讀不到者不論該tag是否到期皆記錄(該輪可能沒有其他階段讀取而記錄之)
                let { kpActual, kpTrigger, err: errRecords } = getRecords()
                if (errRecords !== null) {
                    throw errRecords
                }

                //b
                let b1 = r.b //刪除任務之時間已超過容許值門檻
                let b2 = !isestr(kpActual[name]) //name對應v[keyId], 執行偵測完整任務內已不存在v[keyId]
                let hashSrc = kpTrigger[name]
                let b3 = isestr(hashSrc) //name對應v[keyId], 執行偵測觸發任務內仍存在v[keyId]
                let b4 = keysNew !== null && !keysNew.has(name) //本輪最新數據內無該主鍵
                let b5 = keysData !== null && !keysData.has(name) //觸發任務已不在者(如行程於移除觸發任務後刪除tag前結束), 須確知兩份數據皆無該主鍵才刪除其tag
                let b = b1 && b2 && b4 && (b3 || b5) //因可能有非預期中斷與重啟問題, 故須同時檢測
                // console.log('b1', b1, 'b2', b2, 'b3', b3, 'b4', b4, 'b5', b5, 'b', b)

                //check
                if (b) {
                    //已滿足刪除任務所有條件, 呼叫otkSrc.remove, 與呼叫releaseTagRemove清除[刪除tag]
                    //先移除觸發任務後刪除tag: 移除紀錄失敗時tag原樣保留而下輪重試

                    if (b3) {
                        otkSrc.remove(name) //name對應v[keyId]
                    }

                    //o, 本項事件之欄位
                    let o = { event: eventNameProcRetakeRemove, [keyField]: name, from: 'debounce' }

                    //released, 未釋放者(判定後該位置才被改為他鍵或他來源之tag、或已消失)已由releaseTagReport發出warn事件, 不發done; 觸發任務不還原: 該主鍵已滿容許時間而兩份數據皆無
                    let released = false
                    try {
                        released = await releaseTagReport(o, name) //name對應v[keyId]
                    }
                    catch (err) {
                        //刪除tag失敗時還原觸發任務, 使下輪仍符合條件而重試; 還原亦失敗時由其拋出之錯誤交逐tag之catch記錄
                        if (b3) {
                            otkSrc.set(name, hashSrc)
                        }
                        throw err
                    }

                    if (released) {
                        srLogInfo({ ...o, msg: 'done' })
                    }

                }
                else {
                    //時間差未超過容許值門檻, 不處理
                }

            }
            catch (err) {
                //檔名符合暫存檔樣式之合法主鍵, 其tag無法判讀時與殘留之暫存檔無法區分, 略過不記
                if (reTmpTagName.test(name)) {
                    return
                }

                //失敗之tag檔保留原狀(不刪除、不改寫、不移除觸發任務): 無法判讀時不執行刪除, 每輪記錄error事件提示處理
                reportErr({ event: eventNameProcCoreRetake, [keyField]: name, from: 'debounce' }, err)
            }

        })

        // await pmSeries(namesModify, async(name) => {

        //     //checkTagModify
        //     let r = await checkTagModify(name, { timeNow, checkTime: true }) //name對應v[keyId]

        //     //check, 變更任務之時間是否已超過容許值門檻
        //     if (r.b) {

        //         //時間差已超過容許值門檻, 則須呼叫releaseTagModify偵測與清除變更tag, 再呼叫otkSrc.set
        //         let rModify = await releaseTagModify(name)
        //         otkSrc.set(name, rModify.hash) //name對應v[keyId]

        //         srLogInfo({ event: 'proc-diff-modify', [keyId]: name, from: 'debounce', msg: 'done' })

        //     }
        //     else {
        //         //時間差未超過容許值門檻, 不處理
        //     }

        // })

    }

    //pmRetake, 補掃接在主階段之後(主階段之錯誤已於pmDetect接住, 不論其是否取消皆執行)
    let pmRetake = pmDetect
        .then(coreRetake)
        .catch((err) => {
            reportErr({ event: eventNameProcCoreRetake }, err)
        })

    //emit end, 於補掃結束後; 先移除本輪之登記再發出, 使end監聽函數內可立即起下一輪
    pmRetake
        .finally(() => {
            for (let k of keysRun) {
                keysRunning.delete(k)
            }
            emitEv('end', getResRound())
        })

    return ev
}


export default WDataScheduler
