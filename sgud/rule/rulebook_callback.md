# 規則帳本:訊息遮罩、紀錄函數、事件與選項

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

## R-05 對外錯誤訊息與 console 錯誤值之憑證遮罩

依跨套件規格〈診斷輸出與遮罩〉D1、D3(只遮憑證).

**規則**
1. 流程中之錯誤一律經單一出口 `reportErr(o, err)`(`o` 為事件之欄位):console(`useShowLog`,以 `safeCall` 隔離)、`error` 事件與 `srLog.error`,兩者內容相同;各 catch 不自行組事件或輸出 console.`msg` 一律 `maskDiagText(getErrorMessage(err))`.
2. 輸出至 console 之錯誤值一律 `console.log(maskDiagErr(err))`:無應處理者原物件輸出,有者(含憑證,或含無法檢查之內容)輸出保型副本.**不得**以 `maskDiagText(err)` 處理物件(非字串原樣回傳,等於未遮).
3. 本套件自組之固定訊息(結果 `failed[].msg`、取消訊息、`srLog.<level> failed`)不經遮罩,亦不內插外來值.
4. 事件名與欄位不因遮罩改變;不另寫遮罩實作,不加本套件秘密清單(本套件無帳密類選項).
5. **`code` 與 `httpStatus`**(`getErrFields(err)`):錯誤自己之 `code` 為非空字串者,事件與紀錄另帶 `code`(經 `maskDiagText`);數字、空字串、未給、讀取拋錯者無此鍵.錯誤自己之 `httpStatus` 為有限整數(`Number.isInteger`)者另帶 `httpStatus`(下載類套件以之記 HTTP 狀態碼,使用端據以分辨如 401 與 503);字串、小數、`NaN`、未給、讀取拋錯者無此鍵.兩者各自判定,一者讀取拋錯不影響另一者,事件照常發出;不自 `cause` 取、不轉型.事件之欄位已有同名者(`opt.keyId` 為 `'code'` 或 `'httpStatus'`)保留主鍵值.`opt.keyId` 為 `'type'`、`'event'`、`'msg'`、`'from'` 者**固定欄位優先**:主鍵值改置於 `id`(`keyField`,同 `failed` 各項),事件與 `srLog` 紀錄相同;其他名稱者欄位即 `opt.keyId`.
   - 各事件之固定欄位:`type`(只在 `change` 事件)、`event`、`msg`;依事件另有 `from`、`code`、`httpStatus`、`num`、`numRemove`、`numAdd`、`numModify`、`numSame`、`numFail`、`items`、`timeRunStart`、`timeRunEnd`、`timeRunSpent`.帶主鍵之事件只有 `type`、`event`、`msg`、`from`、`code`、`httpStatus`,故只此六名須處置(後二者以主鍵值為先);帶主鍵之事件新增固定欄位時,須同時加入 `keyField` 之名單與 README.`failed` 各項、warn 之 `items` 與 `end` 之結果不帶 `code` 與 `httpStatus`.
6. 保留原錯誤類別只及使用端函數所拋之錯誤;檔案操作之失敗由 `chkFsResult` 另造固定訊息之一般 `Error`(只留 `code`),原錯誤與其訊息不輸出.
   - **某筆數據無法轉為 JSON**(含 `BigInt`、循環參照、巢狀過深、其 `toJSON` 拋錯)者改拋固定訊息 `a row of <funGetNew 或 funGetCurrent> can not be converted to JSON`(`genErrRow`,只留 `code` 與 `httpStatus`):原訊息可含欄位名或使用端之文字.比對時失敗者整輪取消(不得只略過該筆而使使用端以為已同步),error 事件帶主鍵(`getBadRow`:以比對函數比對該筆與其自身,依既有數據之順序找第 1 筆,同一主鍵先既有後最新;找不到者照報原錯誤而不帶主鍵);計算雜湊時失敗者(`getHash`,新增、變更階段與收斂步驟)依各處之單筆失敗處置.數據依 `JSON.stringify` 之結果比對,其視為相同者(`NaN` 與 `null` 等)由 README 與 JSDoc 載明,不另加判定.
7. **使用端函數之回傳值**:為物件或函數且其 `then` 為函數者(`isThenable`)一律 `await`,與語言之 `await` 同一判準(原生 Promise、查詢建構物件等);reject 者處置同該函數拋錯.其餘之值(含不具 `then` 函數之函數、`then` 為一般資料之物件)即時使用,**不經 `await`**,同步回傳者其後步驟於同一段同步執行內接續,事件順序不變.讀取 `then` 拋錯者視為該函數拋錯.不以 wsemi `ispm` 判定(只認原生 Promise,以及具 `then` 而無 `subscribe` 之函數).

**why**:使用端函數拋出之錯誤常帶連線字串或標頭(排程第 710 項,實測原文外洩).規則 5 之固定欄位:主鍵欄位名與之相同時,事件之種類或名稱被主鍵值取代,監聽端無法判讀(實測).規則 7:只認原生 Promise 者,回傳具 `then` 之物件未執行而該項列為成功,reject 無人知曉(實測).

**站點全集**(盤點指令:Grep `reportErr\(|getErrFields\(|getErrorMessage\(|catch \(|\.catch\(|console\.log\(` 於 `src/`;2026-12-30 實跑)
- `reportErr(` 呼叫 13 站(比對 2,有無指出主鍵):`failItem`(7 個逐項 catch 共用)、刪除階段移除完整任務與回復皆失敗時之原錯誤、`funAfterStart`、`funGetNew`、`funGetCurrent`、比對、收斂步驟逐筆、收斂步驟整體、`funBeforeEnd`、`coreDetect`、補掃逐 tag、補掃整體;`srLogError(` 只在 `reportErr` 內 1 處
- `getErrFields(` 3 站:`reportErr`、`logListenerError`、`genErrRow` 各 1;`getErrorMessage(` 2 站:`reportErr` 與 `logListenerError` 各 1
- `JSON.stringify(` 2 站(`getHash`、寫 tag 之固定欄位);`getHash(` 3 站(收斂步驟、新增、變更階段);`genErrRow(` 2 站(`getHash`、`getBadRow`)
- `isThenable(` 7 站(`funAfterStart`、`funGetNew`、`funGetCurrent`、`funRemove`、`funAdd`、`funModify`、`funBeforeEnd`;Grep `isThenable\(|ispm\(|= fun[A-Z]\w+\(` 於 `src/`,2026-12-28 實跑命中 14 列＝呼叫使用端函數 7＋判定 7,`ispm(` 0),即呼叫使用端函數之全部;`srLog` 各函數不等待其回傳值(R-06),監聽函數依 R-07
- `[keyField]` 23 站(Grep `\[keyField\]|\[keyId\]:` 於 `src/`,2026-12-30 實跑命中 27 列＝23 站＋已停用之行首註解 4 列,`[keyId]:` 只在該註解),即帶主鍵之事件與紀錄之全部
- 不輸出之 catch(不需遮):`safeCall`、`getErrFields` 之讀取保護、`getBadRow`(判不出者照報原錯誤)、`isTagKey`、`warnSrLogFail` 與 `logListenerError` 內之 console 保護、`getTagFolder`(錯誤以回傳值交呼叫端)、`getKeys`、取消待刪(其後之步驟再試並記錄)、收斂步驟讀取兩紀錄(同一故障由補掃與逐項處理階段記錄)、三個階段之 `.catch(() => {})`;只轉拋之 catch:`genTaskCp`、`prepTagFolder`、`readTagNames`、`getHash`(改拋固定訊息)、補掃讀取兩紀錄(以回傳值保存,逐 tag 拋出)、補掃之刪 tag 失敗還原(R-04 4);`callSrLog` 之接住只輸出固定訊息
- 監聽函數之錯誤(R-07)由 wsemi `evEmit` 交給 `funLog` 之細節已遮憑證,`logListenerError` 直接使用,不重遮

**判準**:`test/unit-maskDiag.test.mjs`、`test/unit-errCode.test.mjs`、`test/unit-keyField.test.mjs`、`test/unit-rowJson.test.mjs`、`test/unit-thenable.test.mjs` 全綠;拿掉 `reportErr` 之 console 或 msg 之遮罩、console 改為遮罩字串、改為 `maskDiagText(err)`、任一站不經 `reportErr`、不帶或不遮 `code`、數字代碼亦帶、不帶 `httpStatus`、非整數或字串之 `httpStatus` 亦帶、覆寫主鍵值、無法轉為 JSON 者不指出來源或主鍵或轉出原訊息、任一站之主鍵欄位改回 `keyId`、名單少任一名、任一呼叫站改回 `ispm` 或一律 `await` 皆須轉紅.

**測試對照**:`test/unit-errCode.test.mjs`——12 個錯誤出口與 `listener-error` 各至少一案帶 `code`、代碼之各種值、`httpStatus` 之各種值與各出口、主鍵欄位名為 `code` 或 `httpStatus`、結果維持四鍵;`test/unit-keyField.test.mjs`——四個固定欄位名與六個一般名稱,各跑出帶主鍵之全部事件;`test/unit-rowJson.test.mjs`——四種無法轉為 JSON 之內容 × 兩份數據、多筆時所指者、只在最新數據者、收斂步驟、數據不為比對所接受者;`test/unit-thenable.test.mjs`——七個函數 × 具 `then` 之各種物件(完成、失敗、讀取 `then` 拋錯)與同步回傳(含不具 `then` 函數之各種值)之接續;`test/unit-maskDiag.test.mjs`——使用端函數與整體之錯誤出口各一案(逐項三模式)、tag 檔讀取、解析與列舉失敗為固定訊息、無憑證時原物件輸出、附加屬性之憑證、非 Error 值;共用語料(`wsemi/src/_diagCases.mjs`,規格 D5)之 wire 案 T07、K09、R01 經逐項呼叫點重跑(R07 固定詞彙原樣由 `unit-itemFail` 之固定訊息斷言覆蓋;其餘 wire 案以已登錄秘密為前提或測本套件未用之函數,不適用).

**依主控裁定不套**:規格 D2(預設只輸出安全摘要、`opt.logDetail`／`opt.funLog`)——本套件維持遮憑證後之原錯誤訊息(排程使用端函數之錯誤,只給摘要難以查故障);適用範圍由跨套件規格另行註明.

## R-06 使用端紀錄函數失效之隔離

**規則**
1. 使用端 `srLog.info`／`warn`／`error` 一律經 `callSrLog(level, args)` 呼叫;`srLogInfo`／`srLogWarn`／`srLogError` 不直接回傳使用端函數之回傳值.
2. 同步拋錯、回傳之 Promise 或 thenable 被 reject 一律由 wsemi `pm2resolve` 接住(外包一層 async 函數,使只有 `then` 之物件亦接得到),以結果之 `state` 判定而不看 `msg`;紀錄函數於當下呼叫,不等待回傳值;偵測流程之事件序列、結果與任務狀態與紀錄函數正常時相同.
3. `useShowLog` 時輸出固定訊息 `srLog.<level> failed`,不回顯原錯誤;console 本身拋錯亦不得外拋(同步與 reject 兩路徑).
4. JSDoc(`opt.srLog`)與 README〈Breaking changes〉須載明.

**why**:async 紀錄函數 reject 成為未處理之 rejection,Node 預設結束行程;同步拋錯者依拋錯位置取消本輪或外溢(排程第 724 項,實測).

**站點全集**(盤點指令:Grep `srLog\.(info|warn|error)\(|srLog\[level\]|callSrLog\(` 於 `src/`)
- `callSrLog` 之 `srLog[level]` 呼叫 1 處(在 `pm2resolve` 之內);`callSrLog` 呼叫 3 站(info、warn、error),無其他直接呼叫

**判準**:`test/unit-srLogFail.test.mjs` 全綠(子行程,沿用 Node 預設之 unhandled rejection 處置);植入「拿掉同步接住／拿掉 reject 接住／任一層級不經 `callSrLog`／console 無保護／忽略 `useShowLog`／回顯原文／只認原生 Promise／靜默吞掉」皆須轉紅.

**測試對照**:`test/unit-srLogFail.test.mjs`(子行程腳本 `test/tools/faultChild.mjs`,起子行程之共用函數 `test/tools/runFaultChild.mjs`)——失效形式 4 種(同步、reject、延後 reject、thenable)× 層級 4(info、warn、error、全部)、正常與 resolve 之對照、`useShowLog: false`、console 拋錯.

## R-07 事件派發之監聽函數隔離

**規則**
1. 使用端事件一律經 `emitEv(name, msg)`(wsemi `evEmit`,`tag: 'w-data-scheduler'`、`funLog: reportListenerError`)派發;`src/` 內不直接呼叫 `ev.emit`.
2. 監聽函數同步拋錯不中止流程、不使行程結束,其餘監聽函數照常呼叫(wsemi 1.9.110 起逐一派發);每個拋出值各通報一次.不給 `funSettle`(通知型事件).
3. 使用端監聽回傳物件之 `error` 事件者,由 `evEmit` 交其 `{ fun: 'listener', name, msg, args }`(`msg` 為原值,屬程式化通道);否則 `logListenerError` 記 `srLog.error({ event: 'listener-error', name, msg })`(另有 `code`、`httpStatus` 者同 R-05 5;未提供 `error` 函數者略過),`useShowLog` 時 console 輸出 `<name> listener failed` 與錯誤;`error` 監聽函數本身拋錯或 reject 時,每個失敗之 `error` 監聽函數使原錯誤與其錯誤各記一筆(後者 `name: 'error'`;其值為 `undefined` 者只記原錯誤).末句為現況描述而非目標:不只一個失敗時原錯誤重複記錄、`undefined` 值不記,皆列 `state.md` 之已知缺口.
4. 紀錄只經 `callSrLog` 與 console(console 拋錯不外拋),**不得**再派發 `change`(拋錯之監聽函數會遞迴).
5. 監聽函數回傳之原生 Promise 被 reject(如 `async` 監聽函數)由 `evEmit` 攔截,依 3 通報(通報於派發之後),不成未處理之 rejection;本套件不自行掛接.README 與 JSDoc 須載明.
6. 依賴之下限為 `wsemi` 1.9.110(2、5 之行為由其提供);打包檔 `dist/` 內嵌打包當時之 wsemi,行為隨發布時重建而定.
7. 2、5 之前提為回傳物件之 `emit` 未被使用端改寫;改寫者 `evEmit` 整次呼叫其 `emit`(拋錯者之後者不被呼叫、reject 不攔截).README 與 JSDoc 須載明.
8. **console 輸出全數隔離**:`src/` 內每一處 `console.log` 皆以 `safeCall` 或 `try` 包覆;console 本身拋錯時,事件、紀錄、`msgCancel`、`end` 與任務流程皆與 console 正常時相同.

**why**:監聽函數於階段層級事件拋錯會取消該階段,於 `end` 或錯誤處理內拋錯成為未處理之 rejection 使行程結束(實測).2、5 於 2026-12-09 隨 wsemi `evEmit` 改為逐一派發而改(原為:拋錯者之後者不被呼叫、reject 不攔截).

**站點全集**(盤點指令:Grep `ev\.emit|emitEv\(` 與 `^\s*console\.log\(` 於 `src/`;2026-12-24 實跑)
- `emitEv` 呼叫 8 站:`srLogInfo`／`srLogWarn`／`srLogError` 各 2(有無使用端函數)、`end` 2(一般、重疊取消〔R-13〕);`ev.emit` 0 站
- `console.log` 執行處 11 站:`safeCall` 包覆 9(`reportErr` 1、取消之固定文字 7、重疊取消 1)、`try` 包覆 2(`warnSrLogFail`、`logListenerError`);取消之固定文字中「無法計算差異」1 站為不可達之防禦(兩輸入已先通過陣列檢查)

**判準**:`test/unit-listenerFail.test.mjs`、`test/unit-consoleFail.test.mjs` 全綠;植入「任一派發站改回 `ev.emit`／不給 `funLog`／忽略 `useShowLog`／console 無保護／再派發 change／漏記 `error` 監聽函數之錯誤／不查 `srLog.error` 是否為函數／不紀錄／任一 console 站拿掉隔離(不可達者除外)」皆須轉紅(遞迴類變異用有界版,無界版使行程耗盡資源).

**測試對照**:`test/unit-listenerFail.test.mjs`——`change` 監聽函數於全部／info／warn／error 事件拋錯 × 有無 `srLog`、`end` 監聽函數、拋字串、`error` 監聽函數(接收、本身拋錯、`async` 者 reject)、`useShowLog: false`、紀錄通道同時失效、`async` 監聽函數(自行處理／未處理而由紀錄或 `error` 事件通報)、同步拋錯與 reject 並存而其後者照常收到(`change`、`end`);`test/unit-consoleFail.test.mjs`——各錯誤出口與取消文字於 console 拋錯時與正常時逐一比對.

## R-10 選項之讀取與檢測

**規則**
1. 建構時選項一律經 wsemi `getOptReader('w-data-scheduler WDataScheduler', opt)` 讀取(只讀 `opt` 之自有屬性,每鍵只讀一次;`opt` 未給或為 `null` 時各鍵取預設;給了而非一般物件〔陣列、函數、類別實例等〕或不可讀〔已撤銷之 Proxy〕時,讀第一個嚴格鍵即以固定訊息 `invalid opt: must be a readable object` 拒絕,不建立任何資料夾);`src/WDataScheduler.mjs` 之建構段不另以 `get(opt, …)` 讀選項.
2. **嚴格鍵**(K3 例外:影響刪除時機、資料口徑、寫入目標或呼叫之函數者):給了(非 `undefined`、非 `null`)而無效即 `throw`,`WDataScheduler` 回傳之 Promise reject,訊息固定且不帶輸入值——`timeToleranceRemove`(`rd.strictInt`、`{ min: 0 }`,非負整數,數字字串照收;`'1h'`、小數、負數、`Infinity`、`'0x10'` 皆拒,不得靜默變 0 或超大值)、`keyId`(非空白字串,預設 `'id'`)、`fdTagRemove`／`fdTaskCpActualSrc`／`fdTaskCpSrc`(`rd.strictPath`、`{ nonBlank: true }`;訊息依情形為 `must be a non-empty string`〔非字串或空字串〕、`must be a non-blank string`〔只含空白〕、`must not contain a blank path segment`〔某一段名稱只含空白,如 `a/ /b`〕、`must not contain a NUL character`)、`funAdd`／`funModify`／`funRemove`／`funAfterStart`／`funBeforeEnd`(函數;給了而非函數**不得視為未給**)、`funGetNew`／`funGetCurrent`(必須為函數,訊息 `invalid opt.<名>: must be a function`).
3. **寬鬆鍵**:十一個事件名稱(`eventName*`,須非空字串)與 `useShowLog`(布林)無效取預設,不拋錯;僅 `opt.debug === true` 時經 `opt.funLog` 通報 `[<tag>] invalid opt.<鍵>: must be <說明>, using default <預設描述>`(每進程每 tag 每鍵一次,不含輸入值);`srLog` 以 `rd.read` 取原值,其函數之檢查維持逐呼叫(R-06).
4. 全部選項檢測通過後才建立任何資料夾:無效即 reject 時不得留下 `fdTagRemove`／`fdTaskCpActualSrc`／`fdTaskCpSrc`.
5. 啟用刪除防抖(`timeToleranceRemove > 0`)時 `fdTagRemove` 於建構期以 `prepTagFolder` 建立,以 `fsCreateFolder(fd, { followLink: true })` 為單一判定(既有資料夾與連到資料夾之連結視為可用,位置為檔案、懸空之連結與無法建立者不可用),不另行預判或複驗;不可用即 reject 固定訊息 `invalid fdTagRemove: can not be created or used as a folder`(取得錯誤碼時設於 `code`〔位置為檔案、懸空之連結為 `ENOTDIR`;wsemi 1.9.128 起.資料夾名稱含 Windows 不允許之字元者由 wsemi 於入口拒收,沒有 `code`,且不建立任何資料夾;wsemi 1.9.132 起〕,不帶路徑與原錯誤訊息;既有資料夾而讀不到其狀態〔`lstatSync` 失敗〕者亦於此以同一訊息拒絕並帶 `code`;狀態可讀而實際位置讀不到〔`statSync` 失敗〕者由 R-08 6 以 `invalid working folders: they must be paths whose real location can be read` 拒絕,不帶 `code`;與 `genTaskCp` 同格式,共用 `mkFolderErr`);未啟用時不使用、不檢查、不建立該資料夾.與兩個紀錄資料夾是否互相獨立另依 R-08 6.
6. 未給選項(`undefined`、`null`)時之行為與修前相同;JSDoc 與 README〈Breaking changes〉須載明各鍵之有效值、拒絕訊息與預設(`opt.keyId` 預設 `'id'`).
7. **三個資料夾於檢測後即轉為絕對路徑**(2027-01-01,so2061;跨套件規格〈輸入參數之檢測機制〉V25):wsemi `fsGetAbsPath(rd.strictPath(…))`,其後只用該值;不自寫轉換.紀錄與 tag 於使用端函數執行之後才讀寫,其間切換工作目錄者不影響該輪.先檢測再轉;訊息不帶路徑,不受影響.
   - `fsGetAbsPath` 對已為完整路徑者原樣交回;其餘於 Windows 為 `path.resolve` 並保留結尾之分隔字元,其他平台只接上工作目錄而不消去 `..`:其前為目錄連結者,系統由連結之目標往上,以字面消去會使給絕對路徑者改指他處;取不到工作目錄者交回原字串而不拋錯,由其後之檔案操作回報.
   - 站點全集(收路徑之對外入口):`fdTagRemove`、`fdTaskCpActualSrc`、`fdTaskCpSrc` 3 處,皆已套;其餘選項不收路徑.盤點指令:Grep `fsGetAbsPath\(|strictPath\(` 於 `src/WDataScheduler.mjs`,2027-01-02 實跑命中 3 列,二者於各列皆成對.
   - 測試:`test/unit-absPath.test.mjs`.

**why**:修前以 `isp0int`／`isestr`／`isfun` 逐鍵判定而一律靜默改取預設:`timeToleranceRemove: '1h'` 使刪除防抖靜默關閉(刪除即時生效、使用端以為有延後確認),`keyId` 打錯字改用 `'id'` 使比對之主鍵口徑錯誤,資料夾給壞值改寫到預設位置,把整個模組物件而非其函數傳給回呼使該回呼靜默不被呼叫、各項照列成功.

**站點全集**(盤點指令:Grep `\brd(\.strict|\.strictInt|\.strictPath|\.read)?\(` 於 `src/WDataScheduler.mjs`,輸出各列;2026-12-22 實跑命中 25 列)
- `rd.strictInt` 1(`timeToleranceRemove`)、`rd.strict` 8(`keyId`、`funGetNew`、`funGetCurrent`、五個回呼)、`rd.strictPath` 3
- `rd(` 12(十一個事件名稱＋`useShowLog`,皆寬鬆)、`rd.read` 1(`srLog`)
- 合計 25 鍵＝嚴格 12＋寬鬆 12＋原值 1;`get(opt, …)` 僅餘 `checkTagCore` 之內部參數 2 處(`checkTime`、`timeNow`,非建構選項)與註解 2 處
- 錯誤出口:`prepTagFolder`／`genTaskCp` 經 `mkFolderErr` 1 處、`funGetNew`／`funGetCurrent` 之 throw 2 處(V19 訊息,於 `rd.strict` 回 `null` 後)

**判準**:`test/unit-optRead.test.mjs`(175 案)、`test/unit-optDefault.test.mjs`(7 案)、`test/unit-tagFolder.test.mjs`(7 案)與 `test/unit-taskRecord.test.mjs` 全綠;植入「嚴格鍵改回 `rd`〔寬鬆〕／`rd.strictInt` 拿掉 `min`／`timeToleranceRemove` 改回 `isp0int`／回呼無效視為未給／`keyId` 空白改取預設／訊息帶輸入值／資料夾建立移到選項檢測之前／`prepTagFolder` 只在 `timeToleranceRemove > 0` 以外執行或不判斷可作為資料夾／三個資料夾之預設路徑被拿掉或改動／`prepTagFolder` 之建立或判定錯誤被吞掉而不帶系統錯誤碼」皆須轉紅(變異證據見 `sgud/exp/experience.md`);預設值變異中**無可觀察差異者屬等價**:五個回呼之預設 `null`／`undefined`(使用處皆經 `isfun` 守門)、`timeToleranceRemove` 預設 0／-1(使用處皆為對 0 之比較)、`srLog` 之 `undefined` 不正規化為 `null`(取用皆經 `get`).

**測試對照**:`test/unit-optRead.test.mjs`——O1 `timeToleranceRemove` 無效 19 種(`'1h'`、`3600000.5`、`-1`、`±Infinity`、`NaN`、`'0x10'`、`'-1'`、`'1.5'`、空字串、空白、`'abc'`、布林、陣列、物件、`1e21`、`2 ** 70` 等)reject 且不建資料夾、有效值(小值 4 種只斷言接受與刪除成功;大值 4 種斷言寫 tag)、未給／`0`／`'0'` 不啟用防抖;五個回呼 × 十種非函數;`keyId` 之無效值,三個資料夾之無效值逐一釘住其訊息(四種,不以同時接受兩種之樣式比對);O2 兩個必須函數;O3 全部通過才建資料夾;O4 非一般物件之 `opt`(陣列、類別實例、已撤銷之 Proxy)、getter 只讀一次、事件名稱與 `useShowLog` 預設、`opt.debug` 警告之逐字訊息;O5 tag 資料夾(防抖啟用時位置為檔案等,`code`、不帶路徑;未啟用時不檢查);O6 JSDoc 之 `opt.keyId` 預設為 `'id'`.`test/unit-optDefault.test.mjs`——三個資料夾未給時之預設位置(以專用資料夾為 cwd 執行,測完還原)、啟用防抖而 `fdTagRemove` 未給時 tag 寫於預設資料夾、tag 資料夾之建立(`mkdirSync`)、既有資料夾之狀態(`lstatSync`)與實際位置(`statSync`)遇系統錯誤(暫換 `fs` 方法注入),由本次新建而狀態讀不到者依 R-08 6 拒絕.`test/unit-tagFolder.test.mjs`——不存在、巢狀、既有、連結、檔案、懸空之連結、上層為檔案、不合法字元、未啟用防抖.`test/unit-taskRecord.test.mjs`——NUL 與兩個必須函數之訊息.
