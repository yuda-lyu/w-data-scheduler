# 規則帳本(rulebook)

> 藍圖:以規則為單位記程式碼須長成什麼樣.現況(做到哪)見 `sgud/state/state.md`.規則狀態:已做／部分／未做.
> 本帳本自 2026-11-12 起建立,先收本輪確立之規則;既有行為之規則於後續輪次補入.

## 索引

| 編號 | 規則 | 狀態 |
|---|---|---|
| R-01 | `funGetNew`、`funGetCurrent` 之回傳(`await` 後)須為陣列;非陣列取消本輪並記錄錯誤 | 已做 |
| R-02 | tag 資料夾之列舉一律經 `readTagNames`(第 1 層、跟進連結、失敗拋固定訊息);不用 wsemi 列舉函數;列舉所得之暫存檔名依 R-12 處置;一輪內共用已列舉之結果,由本輪寫入或刪除 tag 者同步更新 | 已做 |
| R-03 | 逐項處理(`funRemove`、`funAdd`、`funModify`)之單項失敗不中止本輪;失敗項記錄並下輪重試;本輪結果(含比對之筆數)交 `funBeforeEnd` 與 `end`;交給使用端函數者為原物件,主鍵只於呼叫前讀取 | 已做 |
| R-04 | 刪除 tag 之處置:刪除前以該檔之實際檔名確認,刪除當下已不存在者不算釋放;tag 以 `fsReadJson` 讀取(可帶 1 個 BOM),讀取與解析失敗為固定訊息;補掃單一 tag 失敗(含時間缺漏或無效)不中止其餘、保留並記 error 事件;釋放之事件依實際有無刪除發出,未刪除者發 warn;新增路徑釋放 tag 不以內容可讀為條件(`fsDeleteFileSafe`、`retries: 1`),他來源之 tag 不釋放(R-13 5);暫存檔名樣式之失敗 tag 不逐輪回報(R-12) | 已做 |
| R-05 | 流程中之錯誤一律經單一出口 `reportErr` 輸出:訊息與 console 之錯誤值以 wsemi 遮罩函數遮憑證,有字串代碼者另帶 `code`、有整數 HTTP 狀態碼者另帶 `httpStatus`;無法轉為 JSON 之筆以固定訊息指出來源與主鍵;事件之固定欄位不被主鍵值覆蓋;使用端函數之回傳值具 `then` 函數者一律等待 | 已做 |
| R-06 | 使用端紀錄函數(`srLog.info`／`warn`／`error`)失效(同步拋錯、reject)一律接住,不影響偵測流程 | 已做 |
| R-07 | 事件派發(`change`、`end`)以 wsemi `evEmit` 逐一呼叫並隔離監聽函數之同步拋錯與 reject,不影響偵測流程;console 輸出全數隔離 | 已做 |
| R-08 | 任務狀態紀錄之失敗回報:紀錄資料夾不可用於建構時拒絕,三個工作資料夾須互相獨立;紀錄讀寫失敗使該項列 `failed`／該 tag 記 error;補掃接在主階段之後執行,兩紀錄各只讀 1 次,以本輪起始時刻判定到期,本輪寫入之 tag 不於同輪釋放;建構期選項之檢測見 R-10 | 已做 |
| R-09 | 以主鍵值組刪除 tag 檔名前以 wsemi `isFileName`＋`isPathInside` 判定,不合者不寫不刪 tag 檔、不等待而依未啟用刪除防抖者處理並發 warn;tag 之有無以資料夾內實際檔名與主鍵逐字相等判定(不分大小寫之檔案系統上只差大小寫者非自己之 tag),刪除階段於 `funRemove` 之前先判定(含 tag 資料夾可否列舉,每輪列舉一次);該位置為他鍵或他來源之 tag 者不覆寫 | 已做 |
| R-10 | 選項以 wsemi `getOptReader` 讀取:K3 例外之鍵(`timeToleranceRemove`、`keyId`、三個資料夾、五個回呼、`funGetNew`／`funGetCurrent`)給了而無效即 reject,未給取預設;其餘鍵無效取預設;全部檢測通過後才建立資料夾;啟用刪除防抖時 `fdTagRemove` 須可作為資料夾;三個資料夾於檢測後即轉為絕對路徑 | 已做 |
| R-11 | 任務狀態之順序與復原:呼叫 `funAdd`、`funModify` 前先把完整任務寫為註記值,成功後先寫觸發任務後寫完整任務;刪除階段(啟用刪除防抖)先寫 tag 後移除完整任務,失敗只回復本次新建之 tag,前次殘留之 tag 先重寫;待刪中之項目再現於最新數據者隨即刪除其 tag;狀態與兩份數據不符者由每輪一次之收斂步驟處理(不論是否啟用刪除防抖);各狀態 × 數據情形之處置與終態、多個故障輪之收斂皆有測試 | 已做(已知限制見 R-11 7) |
| R-12 | tag 以 wsemi `fsWriteTextAtomic` 原子寫入(`createParent: false`,內容為時間、`hash` 與來源識別);補掃遇暫存檔名樣式者於讀取內容前即略過 | 已做 |
| R-13 | 同一行程內,同一組任務紀錄資料夾同時只執行一輪;後到之輪取消並說明,不呼叫任何使用端函數;三個工作資料夾每個來源各用一組,tag 記有來源識別,他來源之 tag 不刪、不寫、不釋放 | 已做 |
| R-14 | tag 檔之狀態讀不到者不得當成沒有 tag:以 `fsGetEntryKind` 取種類,讀不到即拋固定訊息,該項失敗或該主鍵本輪不處理,tag 不寫不刪,下一輪再試;名稱或路徑超過檔案系統上限(`ENAMETOOLONG`)者為例外,視為無 tag | 已做 |

## 分冊索引

2026-12-26 起依類型分冊(只搬移,條號、節號、標題與內容不變).他處所引之「rulebook.md 之某條」依下表找到所在之檔;〈索引〉所寫之「本檔」指拆分前之 `rulebook.md`,所在之檔以本表為準.新增規則時編號續用、寫入所屬分冊,並更新本表.

| 檔 | 內容 | 條號或節 |
|---|---|---|
| `rulebook.md`(本檔) | 總說明、依條之〈索引〉、回傳須為陣列、單項失敗不中止 | 〈索引〉、R-01、R-03 |
| `rulebook_tag.md` | 列舉、刪除、檔名檢查、原子寫入、狀態讀不到〔2026-12-30 續拆:本檔現留 R-02、R-04、R-09;R-12、R-14 見下列〕 | R-02、R-04、R-09 |
| `rulebook_tagFile.md` | tag 之原子寫入、狀態讀不到 | R-12、R-14 |
| `rulebook_status.md` | 失敗回報、順序與復原、同時只執行一輪〔2026-12-28 續拆:R-13 見下列;2026-12-30 續拆:本檔現留 R-11,R-08 見下列〕 | R-11 |
| `rulebook_record.md` | 任務狀態紀錄之失敗回報、補掃之時點與讀取、工作資料夾須互相獨立 | R-08 |
| `rulebook_run.md` | 同時只執行一輪、每個來源各用一組資料夾與 tag 之來源識別 | R-13 |
| `rulebook_callback.md` | 憑證遮罩、紀錄函數失效之隔離、監聽函數隔離、選項讀取 | R-05～R-07、R-10 |

## R-01 `funGetNew`／`funGetCurrent` 回傳須為陣列

**規則**
1. `src/WDataScheduler.mjs` 之主階段(`stageMain`)於呼叫 `funGetNew()`、`funGetCurrent()` 並等待其回傳值(R-05 7)後,回傳值須通過 `isarr`(`wsemi/src/isarr.mjs`)檢查,在該函數自己的 `try` 內檢查,不合即 `throw new Error('funGetNew must return an array')`／`'funGetCurrent must return an array'`,沿用該階段既有之錯誤路徑(`reportErr({ event }, err)`〔R-05:console、error 事件與 `srLog.error`,錯誤有字串代碼者另有 `code`〕＋`msgExit = 'error at <event>'`＋`cancel-stage-main`),不進入比對,`funAdd`／`funModify`／`funRemove` 皆不被呼叫.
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

## R-03 逐項處理之單項失敗不中止本輪

**規則**
1. `src/WDataScheduler.mjs` `stageMain` 之三個逐項處理迴圈(`r.del`、`r.add`、`r.diff`):任一項之使用端函數同步拋錯或其 Promise 被 reject,或其後之任務狀態更新(`otkActualSrc`、`otkSrc`、刪除 tag;紀錄讀寫失敗之回報依 R-08,tag 檔名檢查依 R-09)拋錯,只記該項失敗;不設 `msgExit`、不中止本輪,其餘項與其後階段照常處理.各項回呼不得向 `pmSeries` 拋錯(`pmSeries` 遇 reject 即停).
2. 失敗以單一出口 `failItem(mode, event, id, msg, err)` 記錄:列入結果 `failed`(`{ id, mode, event, msg }`,`msg` 固定詞彙 `funRemove failed`／`funAdd failed`／`funModify failed`／`failed to update task state`,不含原錯誤訊息)、並經 `reportErr({ event, [keyField]: id }, err)` 輸出(R-05:console、error 事件與 `srLog.error`,`msg` 為遮憑證後之原錯誤訊息,錯誤有字串代碼者另有 `code`);`failed` 各項、warn 之 `items` 與 `end` 之結果維持四鍵,不帶 `code`;呼叫後立即 `return`(不更新任務狀態、不列入 `success`).
3. 兩段皆未拋錯才列入 `success[mode]`;`id` 取自呼叫使用端函數前之 `v[keyId]`(規則 9).未給予 `funAdd` 等函數者視為成功.
4. 通道(srLog、change 監聽函數、console)同步拋錯不影響各項結果與其餘項:srLog 依 R-06(`callSrLog`)、監聽函數依 R-07(`emitEv`)於派發層隔離,故 `srLog*` 不拋錯;console 輸出以 `safeCall` 隔離.
5. 有失敗項時,三迴圈後發 1 筆 warn 事件 `fail-items-stage-main`(`numFail`、`items`〔失敗項副本〕、`msg: 'some items failed'`);全部成功時不發.
6. 本輪結果 `{ success: { add, modify, remove }, failed, msgCancel, compare }` 一律經 `getResRound()` 取副本交付:`funBeforeEnd(結果)` 與 `end` 事件各一份.`msgCancel` 於主階段每一取消站點(`cancelStageMain`)與開始前階段錯誤處設定,完成逐項處理者為 `''`.`compare` 為比對之筆數 `{ numRemove, numAdd, numModify, numSame }`,名稱與值同 `proc-compare` 之 done 事件(兩者取自同一物件);本輪未完成比對者(含重疊取消)為 `null`,不以全 0 表示.使用端以 `success` 判定已完成項.
7. 階段層級(`funAfterStart`、`funGetNew`、`funGetCurrent`、比對、`no data`、`no difference`)之取消行為與事件不變.
8. 失敗項之觸發任務不更新;新增與變更之失敗項其完整任務停在處理前所寫之註記值(R-11 1),重試由下輪比對達成,比對不出差異者由收斂步驟補齊(R-11 4);`funAdd`、`funModify`、`funRemove` 須可重複執行.JSDoc 與 README〈Breaking changes〉須載明.
9. **交給 `funAdd`、`funModify`、`funRemove` 者為 `funGetNew`／`funGetCurrent` 回傳之原物件,不是副本**;該筆之主鍵只於呼叫前讀取 1 次(各迴圈之 `id`),其後之事件、結果、兩份紀錄與 tag 一律用該值,不得再由該物件讀主鍵.新增與變更階段之 `hash` 仍由呼叫後之物件計算:函數對所收數據之其他改動屬該筆之內容(R-11 4 之「不由數據重算」以此為前提),故不改交副本.

**why**:舊行為遇錯即停(`msgExit` 一經設定,其後各項與階段全部略過),一個永遠處理失敗之壞項使其後各項每輪被略過(Gitea #216 §2).規則 9:刪除階段於呼叫後再由該物件讀主鍵者,`funRemove` 改動主鍵即移除他筆之紀錄,而真正刪除之該筆紀錄留著(實測).

**站點全集**(盤點指令:Grep `failItem\(|resRound\.success\.(add|modify|remove)\.push|cancelStageMain\(|msgCancel = |getResRound\(\)` 於 `src/`)
- `failItem` 呼叫 9 站(三迴圈 × 使用端函數段與任務狀態段 6,刪除階段於 `funRemove` 之前之 tag 狀態判定 1〔R-09〕,新增與變更階段之註記寫不出 2〔R-11 1〕),已套
- `success[mode].push` 3 站,已套
- `cancelStageMain` 呼叫 6 站(getNew、getCurrent、無數據、比對、無法計算、無差異)＋開始前階段 `msgCancel` 1 站,已套
- `getResRound()` 交付 4 站(warn 事件、`funBeforeEnd`、`end`、重疊取消之 `end`〔R-13〕),已套
- 防抖補掃(`coreRetake`)之逐 tag 處理非 add／modify／remove 之逐項處理,依 R-04
- `resRound.compare` 設值 1 站(比對完成處)、讀取 2 站(`proc-compare` 事件、`getResRound`),已套
- 由數據讀主鍵(Grep `v\[keyId\]` 於 `src/`;2026-12-28 實跑,註解不計):三迴圈起首取 `id` 3 站,皆在呼叫使用端函數之前;三迴圈內呼叫之後 0 站.其餘由數據取主鍵者為 `getKeys` 與收斂步驟(皆在 `funAdd` 等三函數之前)

**判準**:`test/unit-itemFail.test.mjs`、`test/unit-srLog.test.mjs` 全綠;單點變異(中止迴圈、漏記或誤記、固定訊息互換、缺 `return`、副本改為參照、缺傳結果、缺設 `msgCancel`、缺設或缺傳 `compare`、未完成比對者 `compare` 不為 `null`、呼叫後改由物件讀主鍵、通道不隔離)皆須轉紅(變異證據見 `sgud/exp/experience.md`).

**測試對照**:`test/unit-itemFail.test.mjs`——三階段 × 壞項在前／中／後、多個與全部失敗、同步拋錯／reject／非 Error 值／await 後拋錯、任務狀態更新失敗(三階段)、刪除防抖、紀錄與輸出通道失效、下輪重試至成功、結果之副本與 `keyId`、階段層級取消之結果、`compare` 與比對事件相同、`funRemove` 改動主鍵而兩主鍵皆有預置紀錄(啟用與未啟用刪除防抖);`test/unit-leftTag.test.mjs`、`test/unit-delStage.test.mjs`——`funRemove` 改動主鍵時,殘留之 tag 之判定與移除完整任務失敗後之回復仍以原主鍵處理;`test/unit-srLog.test.mjs`——失敗時之事件序列、warn 紀錄與 console 輸出.
