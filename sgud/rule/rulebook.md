# 規則帳本(rulebook)

> 藍圖:以規則為單位記程式碼須長成什麼樣.現況(做到哪)見 `sgud/state/state.md`.規則狀態:已做／部分／未做.
> 本帳本自 2026-11-12 起建立,先收本輪確立之規則;既有行為之規則於後續輪次補入.

## 索引

| 編號 | 規則 | 狀態 |
|---|---|---|
| R-01 | `funGetNew`、`funGetCurrent` 之回傳(`await` 後)須為陣列;非陣列取消本輪並記錄錯誤 | 已做 |
| R-02 | 呼叫 wsemi 列舉函數(`fsTreeFolder` 等)須以設定物件明寫層數意圖,不用舊式數字或省略第 2 參數;列舉所得之暫存檔名依 R-12 處置 | 已做 |
| R-03 | 逐項處理(`funRemove`、`funAdd`、`funModify`)之單項失敗不中止本輪;失敗項記錄並下輪重試;本輪結果交 `funBeforeEnd` 與 `end` | 已做 |
| R-04 | 刪除 tag 之處置:補掃單一 tag 失敗(含時間缺漏或無效)不中止其餘、保留並記 error 事件;新增路徑釋放 tag 不讀取內容直接刪除(`fsDeleteFileSafe`、`retries: 1`);暫存檔名樣式之失敗 tag 不逐輪回報(R-12) | 已做 |
| R-05 | 對外之錯誤訊息與 console 之錯誤值一律以 wsemi 遮罩函數遮憑證 | 已做 |
| R-06 | 使用端紀錄函數(`srLog.info`／`warn`／`error`)失效(同步拋錯、reject)一律接住,不影響偵測流程 | 已做 |
| R-07 | 事件派發(`change`、`end`)以 wsemi `evEmit` 逐一呼叫並隔離監聽函數之同步拋錯與 reject,不影響偵測流程 | 已做 |
| R-08 | 任務狀態紀錄之失敗回報:紀錄資料夾不可用於建構時拒絕;紀錄讀寫失敗使該項列 `failed`／該 tag 記 error;建構期選項之檢測見 R-10 | 已做 |
| R-09 | 以主鍵值組刪除 tag 檔名前以 wsemi `isFileName`＋`isPathInside` 判定,不合者不寫不刪 tag 檔、該項列 `failed`;tag 之有無以資料夾內實際檔名與主鍵逐字相等判定(不分大小寫之檔案系統上只差大小寫者非自己之 tag) | 已做 |
| R-10 | 選項以 wsemi `getOptReader` 讀取:K3 例外之鍵(`timeToleranceRemove`、`keyId`、三個資料夾、五個回呼、`funGetNew`／`funGetCurrent`)給了而無效即 reject,未給取預設;其餘鍵無效取預設;全部檢測通過後才建立資料夾;啟用刪除防抖時 `fdTagRemove` 須可作為資料夾 | 已做 |
| R-11 | 刪除防抖之任務狀態順序與復原:刪除階段先寫 tag 後移除完整任務,失敗只回復本次新建之 tag;觸發任務在、完整任務與 tag 皆無且使用端已無該筆者由主階段補寫 tag;任務狀態表(tag × 完整任務 × 觸發任務)每格之去向有測試 | 已做(殘留卡死格見 `state.md`) |
| R-12 | tag 以 wsemi `fsWriteTextAtomic` 原子寫入(`createParent: false`,內容與檔名不變);補掃遇暫存檔名樣式之失敗項不逐輪回報 | 已做 |

## R-01 `funGetNew`／`funGetCurrent` 回傳須為陣列

**規則**
1. `src/WDataScheduler.mjs` 之主階段(`stageMain`)於呼叫 `funGetNew()`、`funGetCurrent()` 並 `await` 後,回傳值須通過 `isarr`(`wsemi/src/isarr.mjs`)檢查,在該函數自己的 `try` 內檢查,不合即 `throw new Error('funGetNew must return an array')`／`'funGetCurrent must return an array'`,沿用該階段既有之錯誤路徑(`console.log`〔`useShowLog`〕＋`srLogError({ event, msg })`〔兩者依 R-05 遮憑證〕＋`msgExit = 'error at <event>'`＋`cancel-stage-main`),不進入比對,`funAdd`／`funModify`／`funRemove` 皆不被呼叫.
2. 訊息固定,**不帶回傳值**.
3. 不把非陣列視同 `[]`(自有套件不留相容路徑).`undefined`、`null`、字串、數字、物件(含空物件與單一筆資料物件)一律視為非陣列.
4. 合法輸入之既有行為不變:`funGetCurrent` 回 `[]`(首次執行)→ 全數新增;`funGetNew` 回 `[]` → 既有之 `cancel-stage-main`(`msg: 'no data'`),非錯誤.
5. JSDoc 之 `opt.funGetNew`、`opt.funGetCurrent` 須寫明須回傳陣列(首次執行無資料回 `[]`)與非陣列之處置;README 〈Breaking changes〉須載明.

**why**:wsemi 新版 `ltdtDiffByKey` 對非陣列亦非物件之輸入回空結果 `{ del: [], add: [], same: [], diff: [] }`(修前視同 `[]` 照常比對);若本套件不檢查,使用端 `funGetCurrent` 回 `undefined`／`null`(例如首次執行未回 `[]`)時,本輪會靜默不做任何同步.`funGetNew` 非陣列時原訊息「無數據」亦與實情不符.

**站點全集**(盤點指令:Grep `funGetNew\(\)|funGetCurrent\(\)` 於 `src/`)
- `src/WDataScheduler.mjs` `stageMain` 內 `funGetNew()` 呼叫處之後(`isarr` 檢查 1 處)
- `src/WDataScheduler.mjs` `stageMain` 內 `funGetCurrent()` 呼叫處之後(`isarr` 檢查 1 處)
- 共 2 站,無其他呼叫站(`funAfterStart`、`funBeforeEnd` 之回傳值不在本規則範圍)

**判準**:`test/unit-funGetReturn.test.mjs` 全綠;植入「移除任一檢查／弱化為 `!q`、僅 `undefined/null`、`typeof !== 'object'`／訊息帶值／訊息互換／非陣列視同 `[]`／`[]` 誤判為錯誤」皆須轉紅(變異證據見 `sgud/exp/experience.md`).

**測試對照**:`test/unit-funGetReturn.test.mjs`——兩函數 × 六種非陣列值(`undefined`、`null`、`'x'`、`1`、`{}`、單筆資料物件)、非 async 函數各一、`useShowLog` 預設為 true 之 console 輸出與訊息不帶值、`funGetCurrent` 回 `[]` 全數新增、`funGetNew` 回 `[]` 維持 `no data`.

## R-02 wsemi 列舉函數須以設定物件明寫層數意圖

**規則**
1. wsemi 1.9.80 起,`fsTreeFolder`、`fsTreeFolderWithHash`、`fsGetFilesInFolder`、`fsGetFilesWithHashInFolder`、`fsGetFoldersInFolder`(及各 `*Core`)之第 2 參數為設定物件 `opt = {}`:`opt.levelLimit` 為有效正整數才限層,**未給即窮舉全部層級**(舊版第 2 參數為層數、預設 1 層);第 2 參數給了而非物件(舊寫法之數字)拋 `invalid opt: must be an object`,第 3 個引數有給拋 `invalid arguments: must be fd and opt only`.
2. 本套件呼叫這類函數時,第 2 參數一律為物件且**明寫層數意圖**:要第 1 層者寫 `{ levelLimit: 1 }`;本意窮舉者可省略第 2 參數,但須在呼叫處註明為刻意窮舉.不寫舊式數字,不依賴省略即第 1 層.
3. 刪除 tag 皆平放於 `fdTagRemove` 下(`addTagCore` 以 `${fdTag}/${fn}` 寫入),防抖補掃(`coreRetake`)只需第 1 層,故為 `{ levelLimit: 1 }`;不得改為窮舉(會多讀子夾,子層之檔名亦會被帶入 `checkTagRemove(v.name)` 而與第 1 層之 tag 同名者重複處理).
4. tag 以 `fsWriteTextAtomic` 寫入(R-12)後,`fdTagRemove` 第 1 層可能出現中途結束殘留之暫存檔(`<主鍵>.<pid>-<時間戳 base36>-<隨機碼>.tmp`),補掃列舉會帶入其檔名;其處理依 R-12,不得改為窮舉或另開子夾迴避.

**why**:省略第 2 參數之舊寫法於新版**靜默**由第 1 層變窮舉(無從以錯誤攔截),數字寫法則於補掃階段才拋錯(以 `proc-coreRetake` 之 error 事件呈現,不影響主流程,補掃卻靜默失效、刪除 tag 不再釋放).

**站點全集**(盤點指令:`git grep -nE "\b(fsTreeFolder|fsTreeFolderWithHash|fsGetFilesInFolder|fsGetFilesWithHashInFolder|fsGetFoldersInFolder)(Core)?\s*\(" -- . ':!dist' ':!docs'`)
- `src/WDataScheduler.mjs` `coreRetake` 之 `fsTreeFolder(fdTagRemove, { levelLimit: 1 })`:1 站,已套(第 1 層)
- 同檔註解內之 `fsTreeFolder(fdTagModify, { levelLimit: 1 })`(已停用之變更 tag 掃描):1 處,已改寫為新寫法,不計站
- 共 1 站(src);根目錄範例 `g*.mjs`、README、JSDoc 無此類呼叫

**判準**:盤點指令之每一處第 2 參數皆為物件;`test/unit-retakeLevel.test.mjs` 全綠;植入「改回舊式數字／省略／`levelLimit: 2`／`null`／`0`／空物件」皆須轉紅(變異證據見 `sgud/exp/experience.md`).

**測試對照**:`test/unit-retakeLevel.test.mjs`——①自檢:`fsTreeFolder` 窮舉會讀子夾(`fs.readdirSync` 呼叫路徑)、`{ levelLimit: 1 }` 不讀;②`coreRetake` 之補掃:`fdTagRemove` 內另放 `sub/`、`sub/deeper/` 之檔,補掃期間 `readdirSync` 讀了 `fdTagRemove` 本身而不讀其子夾,第 1 層之超時 tag 仍被釋放(`proc-retake-remove` 之 `release-tag`、`done`),且無 error 事件.行為層無法分辨第 1 層與窮舉(子層之檔名不對應任何 tag),故以 `readdirSync` 之呼叫路徑為可觀察量.

## R-03 逐項處理之單項失敗不中止本輪

**規則**
1. `src/WDataScheduler.mjs` `stageMain` 之三個逐項處理迴圈(`r.del`、`r.add`、`r.diff`):任一項之使用端函數同步拋錯或其 Promise 被 reject,或其後之任務狀態更新(`otkActualSrc`、`otkSrc`、刪除 tag;紀錄讀寫失敗之回報依 R-08,tag 檔名檢查依 R-09)拋錯,只記該項失敗;不設 `msgExit`、不中止本輪,其餘項與其後階段照常處理.各項回呼不得向 `pmSeries` 拋錯(`pmSeries` 遇 reject 即停).
2. 失敗以單一出口 `failItem(mode, event, id, msg, err)` 記錄:列入結果 `failed`(`{ id, mode, event, msg }`,`msg` 固定詞彙 `funRemove failed`／`funAdd failed`／`funModify failed`／`failed to update task state`,不含原錯誤訊息)、`console.log`(`useShowLog`)、`srLogError({ event, [keyId]: id, msg: 原錯誤訊息 })`(console 與 msg 依 R-05 遮憑證);呼叫後立即 `return`(不更新任務狀態、不列入 `success`).
3. 兩段皆未拋錯才列入 `success[mode]`;`id` 取自呼叫使用端函數前之 `v[keyId]`.未給予 `funAdd` 等函數者視為成功.
4. 通道(srLog、change 監聽函數、console)同步拋錯不影響各項結果與其餘項:srLog 依 R-06(`callSrLog`)、監聽函數依 R-07(`emitEv`)於派發層隔離,故 `srLog*` 不拋錯;console 輸出以 `safeCall` 隔離.
5. 有失敗項時,三迴圈後發 1 筆 warn 事件 `fail-items-stage-main`(`numFail`、`items`〔失敗項副本〕、`msg: 'some items failed'`);全部成功時不發.
6. 本輪結果 `{ success: { add, modify, remove }, failed, msgCancel }` 一律經 `getResRound()` 取副本交付:`funBeforeEnd(結果)` 與 `end` 事件各一份.`msgCancel` 於主階段每一取消站點(`cancelStageMain`)與開始前階段錯誤處設定,完成逐項處理者為 `''`.使用端以 `success` 判定已完成項.
7. 階段層級(`funAfterStart`、`funGetNew`、`funGetCurrent`、比對、`no data`、`no difference`)之取消行為與事件不變.
8. 失敗項之任務狀態不更新,重試由下輪比對達成;`funAdd`、`funModify`、`funRemove` 須可重複執行.JSDoc 與 README〈Breaking changes〉須載明.

**why**:舊行為遇錯即停(`msgExit` 一經設定,其後各項與階段全部略過),一個永遠處理失敗之壞項使其後各項每輪被略過(Gitea #216 §2).

**站點全集**(盤點指令:Grep `failItem\(|resRound\.success\.(add|modify|remove)\.push|cancelStageMain\(|msgCancel = |getResRound\(\)` 於 `src/`)
- `failItem` 呼叫 6 站(三迴圈 × 使用端函數段與任務狀態段),已套
- `success[mode].push` 3 站,已套
- `cancelStageMain` 呼叫 6 站(getNew、getCurrent、無數據、比對、無法計算、無差異)＋開始前階段 `msgCancel` 1 站,已套
- `getResRound()` 交付 3 站(warn 事件、`funBeforeEnd`、`end`),已套
- 防抖補掃(`coreRetake`)之逐 tag 處理非 add／modify／remove 之逐項處理,依 R-04

**判準**:`test/unit-itemFail.test.mjs`、`test/unit-srLog.test.mjs` 全綠;單點變異(中止迴圈、漏記或誤記、固定訊息互換、缺 `return`、副本改為參照、缺傳結果、缺設 `msgCancel`、通道不隔離)皆須轉紅(變異證據見 `sgud/exp/experience.md`).

**測試對照**:`test/unit-itemFail.test.mjs`——三階段 × 壞項在前／中／後、多個與全部失敗、同步拋錯／reject／非 Error 值／await 後拋錯、任務狀態更新失敗(三階段)、刪除防抖、紀錄與輸出通道失效、下輪重試至成功、結果之副本與 `keyId`、階段層級取消之結果;`test/unit-srLog.test.mjs`——失敗時之事件序列、warn 紀錄與 console 輸出.

## R-04 刪除 tag 之處置

**規則**
1. `src/WDataScheduler.mjs` `coreRetake` 之 `pmSeries(vfpsRemove, …)` 回呼逐 tag `try`／`catch`,回呼不得向 `pmSeries` 拋錯(`pmSeries` 遇 reject 即停).
2. 失敗(內容不可解析、時間缺漏或無效、讀取或刪除失敗等任何拋錯):`console.log(maskDiagErr(err))`(`useShowLog`,包 `safeCall`)＋`srLogError({ event: eventNameProcCoreRetake, [keyId]: v.name, from: 'debounce', msg: maskDiagText(getErrorMessage(err)) })`,續下一個 tag.
3. 補掃時 tag 之 `time` 須通過 `istimeTZ`(`wsemi/src/istimeTZ.mjs`;`YYYY-MM-DDTHH:mm:ss` 加 `Z` 或 `±HH:mm`,即 `addTagCore` 以 `now2str` 所寫之格式),不合即拋固定訊息 `invalid time in tag file`(不帶內容);只在比時間之路徑檢查(`checkTime`),`checkTagRemove(…, { checkTime: false })` 只看檔案存在.不得讓無法判讀之時間比成永不超時而靜默保留.
4. 補掃失敗之 tag 檔**保留原狀**:不刪除、不改寫、不隔離,不移除觸發任務(`otkSrc`);每輪重新回報(無法判讀時不執行刪除,並提示).滿足條件而釋放時**先移除觸發任務、後刪除 tag**:移除紀錄失敗(寫檔拋錯)時 tag 尚未動;刪除 tag 失敗時以先前讀得之值 `otkSrc.set(v.name, hashSrc)` 還原觸發任務再拋出(還原亦失敗者拋出還原之錯誤);成功時事件序列仍為 `release-tag`、`done`.
5. 新增路徑(待刪之項目再次出現且 `funAdd` 成功):`releaseTagCore` **不讀取、不解析**內容,直接刪除(釋放即取消待刪);刪除結果以 `chkFsResult(r, 'failed to delete tag file')` 判定(固定訊息,系統錯誤碼設於 `code`);刪除失敗依 R-03(固定訊息 `failed to update task state`、error 事件 `msg` 為 `failed to delete tag file`),tag 保留、下輪重試.
6. JSDoc(`opt.timeToleranceRemove`)與 README〈Breaking changes〉須載明處置、時間格式與復原方式(改寫為 `{"time":"2000-01-01T00:00:00Z","hash":""}` 使待刪執行;刪除檔即放棄該待刪,除非該項再被列為刪除).
7. 釋放(`releaseTagCore`)之刪檔經 wsemi `fsDeleteFileSafe(fp, { retries: 1 })`(占用類錯誤有界重試,同步阻塞合計約 50 毫秒),不再直接 `fsDeleteFile`;結果一律 `chkFsResult` 檢查.`checkTagCore`／`releaseTagCore` 僅對 `getTagState(...) === 'own'` 之 tag 動作(R-09).
8. 補掃之釋放條件不變(tag 到期 ∧ 完整任務已不存在 ∧ 觸發任務在);補掃不負責補寫 tag——「觸發任務在、完整任務與 tag 皆無」之孤兒由主階段補寫,見 R-11.

**why**:任一 tag 檔不可解析使補掃中止,其後之 tag 每輪都不處理(排程第 709 項,實測);壞 tag 之項目再次出現時釋放失敗而每輪列 `failed`;時間缺漏或無效之 tag(`dayjs(undefined)` 為現在、無效日期之差為 `NaN`)永不超時且無提示(皆實測).

**站點全集**(盤點指令:Grep `pmSeries\(vfpsRemove|JSON\.parse|releaseTagRemove\(|checkTagRemove\(` 於 `src/`)
- `coreRetake` 之逐 tag 回呼:1 站,已套
- `JSON.parse` 僅 `checkTagCore` 之比時間路徑 1 站(其後接時間格式檢查),由補掃之 `try` 接住
- `releaseTagRemove` 呼叫 3 站(刪除階段移除完整任務失敗時回復本次新建之 tag〔R-11〕、新增路徑、補掃),皆不解析
- `checkTagRemove` 呼叫 2 站:新增路徑以 `checkTime: false`,補掃以 `checkTime: true`;刪除階段改以 `getTagState` 判定(R-09、R-11),不再呼叫(盤點於 2026-12-22 實跑:`pmSeries(vfpsRemove` 1、`JSON.parse` 1、`releaseTagRemove(` 3、`checkTagRemove(` 2)

**判準**:`test/unit-retakeBadTag.test.mjs`、`test/unit-releaseTag.test.mjs` 全綠(補掃之順序與還原另見 R-08 判準;釋放之重試預算見 `test/unit-tagAtomic.test.mjs`);植入「拿掉逐 tag 接住／靜默吞掉／事件名或主鍵欄位錯／刪除壞 tag／釋放時讀取或解析／忽略刪除錯誤／不刪／不檢查時間／只查字串或 dayjs 可解析／訊息帶內容／檢查移到只看存在之路徑」皆須轉紅.

**測試對照**:`test/unit-retakeBadTag.test.mjs`——壞 tag 於前中後(截斷、非 JSON、空檔)兩輪、時間缺漏或無效 11 種與 `Z` 時區、本套件所寫之 tag、自訂 `keyId` 與事件名、讀取失敗、監聽函數拋錯;`test/unit-releaseTag.test.mjs`——六種內容再次出現即刪除、不讀取、`funAdd` 失敗保留、刪除失敗與下輪成功.

## R-05 對外錯誤訊息與 console 錯誤值之憑證遮罩

依跨套件規格〈診斷輸出與遮罩〉D1、D3(只遮憑證).

**規則**
1. `error` 事件(change 事件與 `srLog.error`)之 `msg`,凡取自外來錯誤者一律 `maskDiagText(getErrorMessage(err))`.
2. 輸出至 console 之錯誤值一律 `console.log(maskDiagErr(err))`:無應處理者原物件輸出,有者(含憑證,或含無法檢查之內容)輸出保型副本.**不得**以 `maskDiagText(err)` 處理物件(非字串原樣回傳,等於未遮).
3. 本套件自組之固定訊息(結果 `failed[].msg`、取消訊息、`srLog.<level> failed`)不經遮罩,亦不內插外來值.
4. 事件名與欄位不因遮罩改變;不另寫遮罩實作,不加本套件秘密清單(本套件無帳密類選項).

**why**:使用端函數拋出之錯誤常帶連線字串或標頭(排程第 710 項,實測原文外洩).

**站點全集**(盤點指令:Grep `catch \(|\.catch\(|console\.log\(|getErrorMessage` 於 `src/`)
- 有輸出之 catch 9 站,每站 event msg 與 console 各 1:`failItem`(6 個逐項 catch 共用)、`funAfterStart`、`funGetNew`、`funGetCurrent`、比對、`funBeforeEnd`、`coreDetect`、補掃逐 tag、補掃整體
- 不輸出之 catch(不需遮):`safeCall`、`warnSrLogFail` 與 `logListenerError` 內之 console 保護、三個階段之 `.catch(() => {})`;只轉拋之 catch:`genTaskCp`(改拋固定訊息,R-08)、補掃之刪 tag 失敗還原(R-04 4);`callSrLog` 之接住只輸出固定訊息
- 監聽函數之錯誤(R-07)由 wsemi `evEmit` 交給 `funLog` 之細節已遮憑證,`logListenerError` 直接使用,不重遮

**判準**:`test/unit-maskDiag.test.mjs` 全綠;逐站拿掉 console 或 msg 之遮罩(18 項)、console 改為遮罩字串、改為 `maskDiagText(err)` 皆須轉紅.

**測試對照**:`test/unit-maskDiag.test.mjs`——上列 9 站各一案(逐項三模式)、解析錯誤帶入 tag 檔內容、無憑證時原物件輸出、附加屬性之憑證、非 Error 值;共用語料(`wsemi/src/_diagCases.mjs`,規格 D5)之 wire 案 T07、K09、R01 經逐項呼叫點重跑(R07 固定詞彙原樣由 `unit-itemFail` 之固定訊息斷言覆蓋;其餘 wire 案以已登錄秘密為前提或測本套件未用之函數,不適用).

**依主控裁定不套**:規格 D2(預設只輸出安全摘要、`opt.logDetail`／`opt.funLog`)——本套件維持遮憑證後之原錯誤訊息(排程使用端函數之錯誤,只給摘要難以查故障);適用範圍由跨套件規格另行註明.

## R-06 使用端紀錄函數失效之隔離

**規則**
1. 使用端 `srLog.info`／`warn`／`error` 一律經 `callSrLog(level, args)` 呼叫;`srLogInfo`／`srLogWarn`／`srLogError` 不直接回傳使用端函數之回傳值.
2. 同步拋錯、回傳之 Promise 或 thenable 被 reject 一律接住;不等待回傳值;偵測流程之事件序列、結果與任務狀態與紀錄函數正常時相同.
3. `useShowLog` 時輸出固定訊息 `srLog.<level> failed`,不回顯原錯誤;console 本身拋錯亦不得外拋(同步與 reject 兩路徑).
4. JSDoc(`opt.srLog`)與 README〈Breaking changes〉須載明.

**why**:async 紀錄函數 reject 成為未處理之 rejection,Node 預設結束行程;同步拋錯者依拋錯位置取消本輪或外溢(排程第 724 項,實測).

**站點全集**(盤點指令:Grep `srLog\.(info|warn|error)\(|srLog\[level\]|callSrLog\(` 於 `src/`)
- `callSrLog` 之 `srLog[level]` 呼叫 1 處;`callSrLog` 呼叫 3 站(info、warn、error),無其他直接呼叫

**判準**:`test/unit-srLogFail.test.mjs` 全綠(子行程,沿用 Node 預設之 unhandled rejection 處置);植入「拿掉同步接住／拿掉 reject 接住／任一層級不經 `callSrLog`／console 無保護／忽略 `useShowLog`／回顯原文／只認原生 Promise／靜默吞掉」皆須轉紅.

**測試對照**:`test/unit-srLogFail.test.mjs`(子行程腳本 `test/tools/faultChild.mjs`,起子行程之共用函數 `test/tools/runFaultChild.mjs`)——失效形式 4 種(同步、reject、延後 reject、thenable)× 層級 4(info、warn、error、全部)、正常與 resolve 之對照、`useShowLog: false`、console 拋錯.

## R-07 事件派發之監聽函數隔離

**規則**
1. 使用端事件一律經 `emitEv(name, msg)`(wsemi `evEmit`,`tag: 'w-data-scheduler'`、`funLog: reportListenerError`)派發;`src/` 內不直接呼叫 `ev.emit`.
2. 監聽函數同步拋錯不中止流程、不使行程結束,其餘監聽函數照常呼叫(wsemi 1.9.110 起逐一派發);每個拋出值各通報一次.不給 `funSettle`(通知型事件).
3. 使用端監聽回傳物件之 `error` 事件者,由 `evEmit` 交其 `{ fun: 'listener', name, msg, args }`(`msg` 為原值,屬程式化通道);否則 `logListenerError` 記 `srLog.error({ event: 'listener-error', name, msg })`(未提供 `error` 函數者略過),`useShowLog` 時 console 輸出 `<name> listener failed` 與錯誤;`error` 監聽函數本身拋錯或 reject 時,每個失敗之 `error` 監聽函數使原錯誤與其錯誤各記一筆(後者 `name: 'error'`;其值為 `undefined` 者只記原錯誤).末句為現況描述而非目標:不只一個失敗時原錯誤重複記錄、`undefined` 值不記,皆列 `state.md` 之已知缺口.
4. 紀錄只經 `callSrLog` 與 console(console 拋錯不外拋),**不得**再派發 `change`(拋錯之監聽函數會遞迴).
5. 監聽函數回傳之原生 Promise 被 reject(如 `async` 監聽函數)由 `evEmit` 攔截,依 3 通報(通報於派發之後),不成未處理之 rejection;本套件不自行掛接.README 與 JSDoc 須載明.
6. 依賴之下限為 `wsemi` 1.9.110(2、5 之行為由其提供);打包檔 `dist/` 內嵌打包當時之 wsemi,行為隨發布時重建而定.
7. 2、5 之前提為回傳物件之 `emit` 未被使用端改寫;改寫者 `evEmit` 整次呼叫其 `emit`(拋錯者之後者不被呼叫、reject 不攔截).README 與 JSDoc 須載明.

**why**:監聽函數於階段層級事件拋錯會取消該階段,於 `end` 或錯誤處理內拋錯成為未處理之 rejection 使行程結束(實測).2、5 於 2026-12-09 隨 wsemi `evEmit` 改為逐一派發而改(原為:拋錯者之後者不被呼叫、reject 不攔截).

**站點全集**(盤點指令:Grep `ev\.emit|emitEv\(` 於 `src/`)
- `emitEv` 呼叫 7 站:`srLogInfo`／`srLogWarn`／`srLogError` 各 2(有無使用端函數)、`end` 1;`ev.emit` 0 站

**判準**:`test/unit-listenerFail.test.mjs` 全綠;植入「任一派發站改回 `ev.emit`／不給 `funLog`／忽略 `useShowLog`／console 無保護／再派發 change／漏記 `error` 監聽函數之錯誤／不查 `srLog.error` 是否為函數／不紀錄」皆須轉紅(遞迴類變異用有界版,無界版使行程耗盡資源).

**測試對照**:`test/unit-listenerFail.test.mjs`——`change` 監聽函數於全部／info／warn／error 事件拋錯 × 有無 `srLog`、`end` 監聽函數、拋字串、`error` 監聽函數(接收、本身拋錯、`async` 者 reject)、`useShowLog: false`、紀錄通道同時失效、`async` 監聽函數(自行處理／未處理而由紀錄或 `error` 事件通報)、同步拋錯與 reject 並存而其後者照常收到(`change`、`end`).

## R-08 任務狀態紀錄之失敗回報

**規則**
1. 兩紀錄(`fdTaskCpActualSrc`、`fdTaskCpSrc`)之 `fsTaskCp` 於建構期以 `genTaskCp` 建立;拋錯(資料夾無法建立或使用、`fpHash.json` 已存在而非檔案)時改拋固定訊息 `invalid <opt 名>: can not be created or used as a folder`(原錯誤有 `code` 者設於 `code`;不帶路徑與原錯誤訊息),`WDataScheduler` 回傳之 Promise reject,不進行偵測.選項之檢測(含 `funGetNew`／`funGetCurrent`、路徑含 NUL〔訊息 `invalid opt.<名>: must not contain a NUL character`〕)先於此,依 R-10;啟用刪除防抖時 `fdTagRemove` 以同一格式之訊息判定(`mkFolderErr`,見 R-10).
2. `buildSrc()` 仍於 `coreDetect` 呼叫(補掃以 `waitFun` 等 `otkSrc` 之時序不變);不得把 `fsTaskCp` 之建立移回 `coreDetect`.
3. 逐項處理之紀錄讀取、解析、寫入失敗(`fsTaskCp` 拋固定訊息)由 R-03 之任務狀態更新段接住,該項列 `failed`,不列 `success`.不得吞掉紀錄函數之拋錯.
4. 補掃之紀錄讀寫失敗依 R-04 4(記 error、保留 tag 與觸發任務).
5. JSDoc 與 README〈Breaking changes〉須載明.

**why**:wsemi 1.9.86 之前紀錄讀寫失敗靜默,紀錄資料夾不可用時各項照列成功;1.9.86 起建立即拋錯、讀寫失敗拋出.若建立仍留在 `coreDetect` 內,刪除防抖下補掃會等 `otkSrc` 至 `waitFun` 逾次(預設 200 次×1000ms)才送出 `end`(實測 8 秒內未送達),且 `end` 之結果看似「無任何項」.

**站點全集**(盤點指令:Grep `genTaskCp\(|fsTaskCp\(|(otkActualSrc|otkSrc)\.(get|set|remove)\(` 於 `src/`)
- `genTaskCp` 呼叫 2 站、`fsTaskCp` 呼叫 1 站(在 `genTaskCp` 內),建構期
- 逐項處理段:`remove` 3 站(刪除階段:未啟用防抖時完整任務與觸發任務各 1,啟用防抖時只移除完整任務 1〔觸發任務留給補掃,R-11〕)、`set` 4 站(新增、變更階段各 2),皆在任務狀態更新段之 `try` 內
- 補掃:`get` 2 站、`remove` 1 站、`set` 1 站(還原),皆在逐 tag 之 `try` 內
- 主階段孤兒補寫(R-11):`readKp` 1 站、完整任務 `get` 1 站,讀取失敗者靜默略過(該故障於補掃與逐項處理階段自會記 error,不重複記錄)
- 同檔註解內之 `otkSrc.set(v.name, rModify.hash)`(已停用之變更 tag):不計站
- 盤點於 2026-12-22 實跑(`genTaskCp\(|fsTaskCp\(|(otkActualSrc|otkSrc)\.(get|set|remove|readKp)\(`):`genTaskCp(` 2、`fsTaskCp(` 1、`remove` 4(刪除階段 3＋補掃 1)、`set` 5(新增與變更各 2＋補掃還原 1;命中另有 1 列為行首 `//` 之註解,不計)、`get` 3(補掃 2＋孤兒補寫 1)、`readKp` 1

**判準**:`test/unit-taskRecord.test.mjs`、`test/unit-itemFail.test.mjs` 全綠;植入「建立移回 `coreDetect`／直接拋原錯誤／不設 `code`／吞掉建立之拋錯／補掃順序改回先刪 tag／不還原觸發任務／吞掉刪除或還原之錯誤／還原寫錯值」皆須轉紅.

**測試對照**:`test/unit-taskRecord.test.mjs`——兩紀錄資料夾 × 位置為檔案、`fpHash.json` 為資料夾、上層為檔案(`code`)、含 NUL(訊息依 R-10);建構錯誤先後;補掃之讀取失敗(兩紀錄)、移除寫入失敗、刪除 tag 失敗與還原、還原亦失敗.`test/unit-itemFail.test.mjs`——三階段 × 兩紀錄 × 讀取、解析、寫入失敗(18 案).

## R-09 刪除 tag 之檔名檢查

**規則**
1. `addTagCore`、`checkTagCore`、`releaseTagCore` 一律以 `getFpTag(fdTag, fn)` 組 tag 檔路徑:`isFileName(fn)`(wsemi,不傳 `opt.platform`,依執行平台)且 `isPathInside(fdTag, fp)`(wsemi);不合拋固定訊息 `invalid key value for tag file`(不帶主鍵值),呼叫端不讀、不寫、不刪任何 tag 檔.
2. 逐項處理之刪除與新增階段,於任務狀態更新段開頭、`timeToleranceRemove > 0` 時先判定:新增階段以 `getFpTag(fdTagRemove, v[keyId])`,刪除階段以 `getTagState(fdTagRemove, v[keyId])`(其內先經 `getFpTag`);不合者該項列 `failed`(R-03),**不更新任務狀態**.`funRemove`／`funAdd` 照常呼叫(判定在其後).
3. 變更(modify)階段不用 tag,不檢查;`timeToleranceRemove <= 0` 不檢查.
4. 補掃遇不合之檔名:依 R-04 記 error 事件(同固定訊息)、保留該檔、續下一個.
5. 檢查之值即使用之值:core 函數對所收之 `fn` 判定並以同一值組路徑;不得改為只在迴圈開頭判定一次.
6. 本套件不自寫路徑或檔名之判定(不以字串前綴、正則判斷),一律用 wsemi 之 `isFileName`、`isPathInside`.
7. **tag 之有無以資料夾內實際檔名與主鍵逐字相等為準**(`getTagState(fdTag, fn)` → `'none'`／`'own'`／`'other'`):路徑上有檔案(`fsIsFile`)且 `fs.readdirSync(fdTag)` 含 `fn` 逐字相同者為 `'own'`;路徑上有檔案而實際檔名不含 `fn`(不分大小寫之檔案系統〔Windows〕上以只差大小寫之他鍵 tag 解析到同一檔)為 `'other'`;無檔案為 `'none'`.區分大小寫之檔案系統上路徑存在即檔名逐字相同,行為不變(本機為 Windows,該側僅以推理驗證,未實跑).
8. `'other'` 之處置:`checkTagCore`／`releaseTagCore` 不動作(視同無自己之 tag,不讀、不刪);新增階段因此視為「無自己之 tag」(不刪他鍵 tag);刪除階段該項列 `failed`(`failed to update task state`),error 事件 `msg` 為固定詞彙 `tag file of another key differs only by letter case`(不帶主鍵值),**不覆寫他鍵 tag**;孤兒補寫(R-11)與補掃之列舉名稱(實際檔名,必為逐字相同)不補寫、不誤刪.
9. 刪除階段之 `'other'` 判定在 `funRemove` 之後(與 2 同):使用端函數已成功而該項失敗,該筆其後自使用端數據消失而不再比對出差異,觸發任務留著——須使用端不讓兩主鍵只差大小寫(README 已載明);判定前移至 `funRemove` 之前列待辦(見 `state.md` 已知缺口).

**why**:主鍵值原樣組入路徑,跳出 tag 資料夾之值使寫入與刪除落在資料夾外;Windows 上含 `:` 之值寫成他檔之資料流而照列成功;其餘 Windows 不允許之字元使寫檔以系統錯誤失敗.

**站點全集**(盤點指令:Grep `getFpTag\(|\$\{fdTag\}/` 於 `src/`)
- `getFpTag` 呼叫 5 站:`getTagState` 1(刪除階段事前判定、`checkTagCore`／`releaseTagCore` 之守門與孤兒補寫皆經它)、`addTagCore`、`checkTagCore`、`releaseTagCore` 3,新增階段之事前判定 1
- `getTagState` 呼叫 4 站:`checkTagCore`、`releaseTagCore` 之守門 2,刪除階段 1,孤兒補寫 1
- `${fdTag}/` 組路徑僅 `getFpTag` 內 1 處
- 盤點於 2026-12-22 實跑(`getFpTag\(|\$\{fdTag\}/` 於 `src/`):命中 6 列＝`getFpTag` 之組路徑 1(含 `${fdTag}/`)＋呼叫 5(`getTagState`、`addTagCore`、`checkTagCore`、`releaseTagCore`、新增階段事前判定);另 `getTagState\(` 命中 4 列＝呼叫 4(定義為 `let getTagState = (` 不在內)

**判準**:`test/unit-tagName.test.mjs`、`test/unit-tagCase.test.mjs`(7 案,其中 4 案以執行期探測〔`fs.existsSync` 以另一大小寫寫法能否找到剛建之檔〕限不分大小寫之檔案系統)全綠;植入「拿掉 `isFileName` 或 `isPathInside`／平台判斷反轉或固定／任一 core 改回直接組路徑／拿掉任一事前判定／事前判定改用呼叫前之 `id`／不分是否啟用防抖皆檢查／訊息帶主鍵值」皆須轉紅.

**測試對照**:`test/unit-tagName.test.mjs`——注入平台(暫換 `process.platform`)之表列(各平台不合、僅 Windows 不合、合法含數字)× 刪除與新增、NTFS 資料流寫法之既有檔不刪、未啟用防抖與變更不檢查、使用端函數改主鍵、主鍵值第 n 次讀取起改指資料夾外、補掃之列舉追加不合名稱、磁碟機相對路徑之 tag 資料夾(只有 `isPathInside` 抓得到);`test/unit-releaseTag.test.mjs`——刪除失敗之固定訊息與 `code`;`test/unit-tagCase.test.mjs`——刪除階段之他鍵 tag 衝突(固定訊息不含主鍵值、他鍵 tag 不被覆寫或刪除)、新增階段視為無自己之 tag、孤兒補寫與補掃之名稱判定,各以同大小寫之對照案釘住不變(4 案限不分大小寫之檔案系統).

## R-10 選項之讀取與檢測

**規則**
1. 建構時選項一律經 wsemi `getOptReader('w-data-scheduler WDataScheduler', opt)` 讀取(只讀 `opt` 之自有屬性,每鍵只讀一次;`opt` 非一般物件〔陣列、函數、類別實例〕或不可讀〔已撤銷之 Proxy〕時各鍵視為未給);`src/WDataScheduler.mjs` 之建構段不另以 `get(opt, …)` 讀選項.
2. **嚴格鍵**(K3 例外:影響刪除時機、資料口徑、寫入目標或呼叫之函數者):給了(非 `undefined`、非 `null`)而無效即 `throw`,`WDataScheduler` 回傳之 Promise reject,訊息固定且不帶輸入值——`timeToleranceRemove`(`rd.strictInt`、`{ min: 0 }`,非負整數,數字字串照收;`'1h'`、小數、負數、`Infinity`、`'0x10'` 皆拒,不得靜默變 0 或超大值)、`keyId`(非空白字串,預設 `'id'`)、`fdTagRemove`／`fdTaskCpActualSrc`／`fdTaskCpSrc`(`rd.strictPath`、`{ nonBlank: true }`,非空白路徑字串且不含 NUL)、`funAdd`／`funModify`／`funRemove`／`funAfterStart`／`funBeforeEnd`(函數;給了而非函數**不得視為未給**)、`funGetNew`／`funGetCurrent`(必須為函數,訊息 `invalid opt.<名>: must be a function`).
3. **寬鬆鍵**:十一個事件名稱(`eventName*`,須非空字串)與 `useShowLog`(布林)無效取預設,不拋錯;僅 `opt.debug === true` 時經 `opt.funLog` 通報 `[<tag>] invalid opt.<鍵>: must be <說明>, using default <預設描述>`(每進程每 tag 每鍵一次,不含輸入值);`srLog` 以 `rd.read` 取原值,其函數之檢查維持逐呼叫(R-06).
4. 全部選項檢測通過後才建立任何資料夾:無效即 reject 時不得留下 `fdTagRemove`／`fdTaskCpActualSrc`／`fdTaskCpSrc`.
5. 啟用刪除防抖(`timeToleranceRemove > 0`)時 `fdTagRemove` 於建構期以 `prepTagFolder` 建立並確認可作為資料夾(以 `stat` 跟進連結判定,同 `fsTaskCp` 對紀錄資料夾),不可用即 reject 固定訊息 `invalid fdTagRemove: can not be created or used as a folder`(系統錯誤碼設於 `code`,不帶路徑與原錯誤訊息;與 `genTaskCp` 同格式,共用 `mkFolderErr`);未啟用時不使用、不檢查、不建立該資料夾.
6. 未給選項(`undefined`、`null`)時之行為與修前相同;JSDoc 與 README〈Breaking changes〉須載明各鍵之有效值、拒絕訊息與預設(`opt.keyId` 預設 `'id'`).

**why**:修前以 `isp0int`／`isestr`／`isfun` 逐鍵判定而一律靜默改取預設:`timeToleranceRemove: '1h'` 使刪除防抖靜默關閉(刪除即時生效、使用端以為有延後確認),`keyId` 打錯字改用 `'id'` 使比對之主鍵口徑錯誤,資料夾給壞值改寫到預設位置,把整個模組物件而非其函數傳給回呼使該回呼靜默不被呼叫、各項照列成功.

**站點全集**(盤點指令:Grep `\brd(\.strict|\.strictInt|\.strictPath|\.read)?\(` 於 `src/WDataScheduler.mjs`,輸出各列;2026-12-22 實跑命中 25 列)
- `rd.strictInt` 1(`timeToleranceRemove`)、`rd.strict` 8(`keyId`、`funGetNew`、`funGetCurrent`、五個回呼)、`rd.strictPath` 3
- `rd(` 12(十一個事件名稱＋`useShowLog`,皆寬鬆)、`rd.read` 1(`srLog`)
- 合計 25 鍵＝嚴格 12＋寬鬆 12＋原值 1;`get(opt, …)` 僅餘 `checkTagCore` 之內部參數 2 處(`checkTime`、`timeNow`,非建構選項)與註解 2 處
- 錯誤出口:`prepTagFolder`／`genTaskCp` 經 `mkFolderErr` 1 處、`funGetNew`／`funGetCurrent` 之 throw 2 處(V19 訊息,於 `rd.strict` 回 `null` 後)

**判準**:`test/unit-optRead.test.mjs`(163 案)、`test/unit-optDefault.test.mjs`(4 案)與 `test/unit-taskRecord.test.mjs` 全綠;植入「嚴格鍵改回 `rd`〔寬鬆〕／`rd.strictInt` 拿掉 `min`／`timeToleranceRemove` 改回 `isp0int`／回呼無效視為未給／`keyId` 空白改取預設／訊息帶輸入值／資料夾建立移到選項檢測之前／`prepTagFolder` 只在 `timeToleranceRemove > 0` 以外執行或不判斷可作為資料夾／三個資料夾之預設路徑被拿掉或改動／`prepTagFolder` 之建立或判定錯誤被吞掉而不帶系統錯誤碼」皆須轉紅(變異證據見 `sgud/exp/experience.md`);預設值變異中**無可觀察差異者屬等價**:五個回呼之預設 `null`／`undefined`(使用處皆經 `isfun` 守門)、`timeToleranceRemove` 預設 0／-1(使用處皆為對 0 之比較)、`srLog` 之 `undefined` 不正規化為 `null`(取用皆經 `get`)、`prepTagFolder` 之 `fsIsFolder(fd)` 預判(只省去對既有資料夾之冪等建立).

**測試對照**:`test/unit-optRead.test.mjs`——O1 `timeToleranceRemove` 無效 19 種(`'1h'`、`3600000.5`、`-1`、`±Infinity`、`NaN`、`'0x10'`、`'-1'`、`'1.5'`、空字串、空白、`'abc'`、布林、陣列、物件、`1e21`、`2 ** 70` 等)reject 且不建資料夾、有效值(小值 4 種只斷言接受與刪除成功;大值 4 種斷言寫 tag)、未給／`0`／`'0'` 不啟用防抖;五個回呼 × 十種非函數;`keyId` 與三個資料夾之無效值;O2 兩個必須函數;O3 全部通過才建資料夾;O4 非一般物件之 `opt`(陣列、類別實例、已撤銷之 Proxy)、getter 只讀一次、事件名稱與 `useShowLog` 預設、`opt.debug` 警告之逐字訊息;O5 tag 資料夾(防抖啟用時位置為檔案等,`code`、不帶路徑;未啟用時不檢查);O6 JSDoc 之 `opt.keyId` 預設為 `'id'`.`test/unit-optDefault.test.mjs`——三個資料夾未給時之預設位置(以專用資料夾為 cwd 執行,測完還原)、啟用防抖而 `fdTagRemove` 未給時 tag 寫於預設資料夾、tag 資料夾建立(`mkdirSync`)與其後判定(`statSync`)遇系統錯誤時固定訊息與 `code`(暫換 `fs` 方法注入).`test/unit-taskRecord.test.mjs`——NUL 與兩個必須函數之訊息.

## R-11 刪除防抖之任務狀態順序與復原

**用語**:tag(`fdTagRemove/<主鍵>`)＝T,完整任務紀錄(`fdTaskCpActualSrc`)＝A,觸發任務紀錄(`fdTaskCpSrc`)＝S;狀態以 `TAS` 三位數字記(1 有、0 無),例 `101`＝有 tag、無完整任務、有觸發任務.

**規則**(僅 `timeToleranceRemove > 0`)
1. **刪除階段順序**:`funRemove` 成功後,先判 tag 狀態(`getTagState`,R-09;`'other'` 即該項失敗)、**先寫 tag 後移除完整任務**(`addTagRemove` 再 `otkActualSrc.remove`),不得顛倒:顛倒時寫 tag 失敗而完整任務已移除,使用端既有數據已無該筆、下輪不再比對出差異,觸發任務永遠留著.觸發任務不在刪除階段移除,留給補掃(到期 ∧ 完整任務不在 ∧ 觸發任務在)釋放.
2. **失敗之回復**:移除完整任務失敗時只刪除**本次呼叫新建**之 tag(`b = tagState === 'none'`;原已存在之 tag 不動),使狀態回到本項處理前,該項列 `failed`(`failed to update task state`);回復刪 tag 亦失敗時原錯誤另記一筆 `error` 事件(事件名同刪除階段),該項以刪 tag 失敗為原因,tag 保留(殘留格見下表).
3. **孤兒補寫**(`recoverOrphanTrigger`,主階段於取得最新與既有數據、確認最新數據非空之後、比對之前執行,不論本輪有無差異):觸發任務在(`otkSrc.readKp()` 之值為非空字串)、tag 無(`getTagState === 'none'`)、完整任務不在,且該主鍵**不在最新數據與既有數據**者,補寫 tag(`addTagRemove`,事件 `proc-retake-remove`／`add-tag`／`from: 'debounce'`),使其經防抖由補掃釋放.主鍵仍在任一數據者(例:僅完整任務紀錄被清空)不處理;`readKp`、`getTagState`、完整任務讀取之失敗皆**靜默略過**(該故障於補掃與逐項處理階段自會記 error,不重複);只有補寫 tag 本身失敗記 `proc-coreRetake` 之 `error`(續下一筆);整段外層 `try`／`catch` 另記 `proc-coreRetake`(`from: 'debounce'`,無主鍵).`no data`、取最新或既有數據失敗之取消輪不執行.
4. **任務狀態表**:上列順序與復原須對 `TAS` 八種起始狀態 × 七種情境各有去向測試(情境:刪除成功、刪除階段寫 tag 失敗、移除完整任務失敗、兩者皆失敗〔寫 tag 成功、移除失敗、回復失敗〕、新增成功、新增階段釋放 tag 失敗、補掃),每格以注入失敗(`fs` 方法暫換,見 `test/tools/tagCell.mjs`)實跑兩輪取「第一輪後狀態、收斂後狀態」,不得只列表.
5. **永遠卡死之格**(收斂後狀態仍不會自行消失、且使用端數據已無該筆者;S＝0 之格屬中途結束之殘留,補寫無從判定其去留,列為已知):新版 `010`、`011`、`100`、`110`、`111`(5 格);修前 `001`、`010`、`011`、`100`、`110`、`111`(6 格,`001`＝tag 無、完整任務無、觸發任務有,為本輪「孤兒補寫」所治).新版之卡死格集合為修前之真子集,不得增加(`test/unit-tagOrder.test.mjs` 之 G2 案釘住).
6. 與修前並存之紀錄(tag 與兩紀錄之格式、檔名皆不變)由新版續跑結果與修前相同(以修前版造出之三筆待刪 tag 與紀錄,分別以舊版、新版續跑「新鮮／已到期／再出現／變更」四情境比對,結果一致;2026-12-22 實跑).

**why**:修前先移除完整任務、後寫 tag:寫 tag 失敗(磁碟滿、占用)或其間中途結束時,完整任務已無、tag 無、觸發任務在(`001`),使用端既有數據已無該筆,下輪比對不到差異,觸發任務永遠留著,補掃只掃 tag 故永不處理(實測).

**站點全集**(盤點指令:Grep `addTagRemove\(|releaseTagRemove\(|recoverOrphanTrigger|getTagState\(|otkActualSrc\.remove\(` 於 `src/WDataScheduler.mjs`;2026-12-22 實跑)
- `addTagRemove(` 2 站(刪除階段、孤兒補寫);`releaseTagRemove(` 3 站(刪除階段回復、新增階段、補掃);`otkActualSrc.remove(` 2 站(未啟用防抖、啟用防抖之刪除階段);`recoverOrphanTrigger` 為註解標籤 1 處(主階段內聯區塊);`getTagState(` 4 站(R-09)

**判準**:`test/unit-tagOrder.test.mjs`(71 案:56 格狀態表＋順序、回復重試、兩者皆失敗重試、保留既有 tag、孤兒補寫之事件與格式、使用端數據仍在不補、新增／刪除模式、`no data`、讀取失敗靜默、關閉防抖不執行、非法主鍵名、兩主鍵互不影響、外層 `catch`〔已撤銷之 Proxy〕、補寫後補掃釋放、卡死集合)與 `test/unit-tagRecover.test.mjs`(6 案:容許時間為 1 毫秒仍補寫並收斂、完整任務仍在不補、單筆寫 tag 失敗與外層錯誤之 console 輸出〔`useShowLog` 真／假各一〕)全綠;植入「寫 tag 與移除完整任務次序互換／回復不判 `b`〔刪掉原已存在之 tag〕／回復後吞掉錯誤／孤兒補寫之 `keysData` 判定拿掉或反轉／不查完整任務／不查 tag 狀態／讀取失敗改為記 error／補寫移回補掃／`readKp` 失敗外拋」皆須轉紅.

**測試對照**:`test/unit-tagOrder.test.mjs`(以 `test/tools/tagCell.mjs` 之 `runScenario`、`failOn`、`seed`、`stateOf` 等共用);`test/unit-tagRecover.test.mjs`(孤兒補寫之邊界與診斷輸出,變異驗證所補);`test/unit-delStage.test.mjs`(3 案:未啟用防抖之刪除階段兩紀錄皆移除、移除與回復皆失敗時之 console 診斷〔`useShowLog` 真／假各一〕,變異驗證所補);`test/unit-itemFail.test.mjs`、`test/unit-releaseTag.test.mjs`、`test/unit-retakeLevel.test.mjs`(既有,涵蓋刪除與新增階段之逐項失敗與補掃釋放).

## R-12 tag 之原子寫入

**規則**
1. `addTagCore` 以 wsemi `fsWriteTextAtomic(fp, JSON.stringify({ time: now2str(), hash }), { createParent: false })` 寫入,結果以 `chkFsResult(r, 'failed to write tag file')` 檢查(固定訊息,系統錯誤碼設於 `code`);**檔名與內容與修前逐位元組相同**(`{"time":"YYYY-MM-DDTHH:mm:ss±…","hash":""}`).
2. 不另建父夾(`createParent: false`):父夾由建構期之 `prepTagFolder` 保證(R-10 5);父夾事後被移走時寫入失敗並報固定訊息,不在別處重建.
3. 寫入以同夾暫存檔 `<目標>.<pid>-<時間戳 base36>-<隨機碼 ≤4>.tmp` 再改名取代;中途結束可在 `fdTagRemove` 留下暫存檔,補掃(第 1 層列舉,R-02 4)對其:**處理失敗者**(名稱非合法主鍵或內容非 tag 格式而於逐 tag `try` 內拋錯)若檔名符合 `reTmpTagName = /\.\d+-[0-9a-z]+-[0-9a-z]{0,4}\.tmp$/` 則靜默略過、不逐輪回報(`return`,不刪除、不改寫該檔);不符者照 R-04 記 error.
4. **取捨**(已知,列 `state.md`):符合暫存檔樣式之**合法主鍵**(使用端之主鍵恰以 `.<數字>-<英數>-<≤4 英數>.tmp` 結尾)若其 tag 損毀,同樣不被回報;其 tag 正常者不受影響(判準只在失敗時生效,不跳過成功之項目).此取捨換得「中途結束之暫存檔不使補掃每輪報錯」.
5. 暫存檔不在逐項處理路徑被列舉或刪除;不新增清理暫存檔之行為(殘留由使用端或維運處理,未列入規則).

**why**:修前以 `fsWriteFile` 就地覆寫 tag:寫到一半中斷留下截斷之 tag,補掃每輪回報無法解析且永不釋放(R-04),須人工介入;原子寫入使 tag 要嘛是舊內容要嘛是完整新內容.

**站點全集**(盤點指令:Grep `fsWriteTextAtomic|fsWriteFile|reTmpTagName|chkFsResult\(` 於 `src/WDataScheduler.mjs`;2026-12-22 實跑)
- `fsWriteTextAtomic` 呼叫 1 站(`addTagCore`〔526 列〕;其餘命中為 `import` 2、JSDoc 與註解各 1);`fsWriteFile` 0 站(已不使用);`reTmpTagName` 命中 3 列＝註解 1、定義 1、補掃使用 1;`chkFsResult(` 3 站(`prepTagFolder` 建立資料夾、寫 tag、刪 tag)

**判準**:`test/unit-tagAtomic.test.mjs`(9 案)全綠;植入「改回就地寫入／`createParent: true`／內容或檔名改動／不檢查寫入結果／`reTmpTagName` 拿掉或放寬至非暫存檔名／靜默略過改為刪除該檔／釋放重試數放大(`retries: 1` 改為預設)」皆須轉紅.

**測試對照**:`test/unit-tagAtomic.test.mjs`——格式逐位元組、寫入中斷(暫換 `fs.writeFileSync` 於暫存檔寫半)不留截斷之 tag、父夾不存在不被建立、殘留暫存檔不逐輪回報且不被刪除、損毀之真 tag 仍回報、合法主鍵符合暫存檔樣式之處理、取捨之釘住案、釋放遇 `EBUSY` 重試 1 次內完成(兩次 `unlink`、< 100 毫秒)、新增階段釋放遇 `EIO` 之固定訊息.
