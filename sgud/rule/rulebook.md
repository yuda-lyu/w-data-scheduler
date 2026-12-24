# 規則帳本(rulebook)

> 藍圖:以規則為單位記程式碼須長成什麼樣.現況(做到哪)見 `sgud/state/state.md`.規則狀態:已做／部分／未做.
> 本帳本自 2026-11-12 起建立,先收本輪確立之規則;既有行為之規則於後續輪次補入.

## 索引

| 編號 | 規則 | 狀態 |
|---|---|---|
| R-01 | `funGetNew`、`funGetCurrent` 之回傳(`await` 後)須為陣列;非陣列取消本輪並記錄錯誤 | 已做 |
| R-02 | tag 資料夾之列舉一律經 `readTagNames`(第 1 層、跟進連結、失敗拋固定訊息);不用 wsemi 列舉函數;列舉所得之暫存檔名依 R-12 處置 | 已做 |
| R-03 | 逐項處理(`funRemove`、`funAdd`、`funModify`)之單項失敗不中止本輪;失敗項記錄並下輪重試;本輪結果交 `funBeforeEnd` 與 `end` | 已做 |
| R-04 | 刪除 tag 之處置:tag 以 `fsReadJson` 讀取(可帶 1 個 BOM),讀取與解析失敗為固定訊息;補掃單一 tag 失敗(含時間缺漏或無效)不中止其餘、保留並記 error 事件;新增路徑釋放 tag 不讀取內容直接刪除(`fsDeleteFileSafe`、`retries: 1`);暫存檔名樣式之失敗 tag 不逐輪回報(R-12) | 已做 |
| R-05 | 流程中之錯誤一律經單一出口 `reportErr` 輸出:訊息與 console 之錯誤值以 wsemi 遮罩函數遮憑證,有字串代碼者另帶 `code` | 已做 |
| R-06 | 使用端紀錄函數(`srLog.info`／`warn`／`error`)失效(同步拋錯、reject)一律接住,不影響偵測流程 | 已做 |
| R-07 | 事件派發(`change`、`end`)以 wsemi `evEmit` 逐一呼叫並隔離監聽函數之同步拋錯與 reject,不影響偵測流程;console 輸出全數隔離 | 已做 |
| R-08 | 任務狀態紀錄之失敗回報:紀錄資料夾不可用於建構時拒絕,三個工作資料夾須互相獨立;紀錄讀寫失敗使該項列 `failed`／該 tag 記 error;補掃接在主階段之後執行,以本輪起始時刻判定到期,本輪寫入之 tag 不於同輪釋放;建構期選項之檢測見 R-10 | 已做 |
| R-09 | 以主鍵值組刪除 tag 檔名前以 wsemi `isFileName`＋`isPathInside` 判定,不合者不寫不刪 tag 檔、該項列 `failed`;tag 之有無以資料夾內實際檔名與主鍵逐字相等判定(不分大小寫之檔案系統上只差大小寫者非自己之 tag),刪除階段於 `funRemove` 之前先判定(含 tag 資料夾可否列舉,每輪列舉一次) | 已做 |
| R-10 | 選項以 wsemi `getOptReader` 讀取:K3 例外之鍵(`timeToleranceRemove`、`keyId`、三個資料夾、五個回呼、`funGetNew`／`funGetCurrent`)給了而無效即 reject,未給取預設;其餘鍵無效取預設;全部檢測通過後才建立資料夾;啟用刪除防抖時 `fdTagRemove` 須可作為資料夾 | 已做 |
| R-11 | 任務狀態之順序與復原:呼叫 `funAdd`、`funModify` 前先把完整任務寫為註記值,成功後先寫觸發任務後寫完整任務;刪除階段(啟用刪除防抖)先寫 tag 後移除完整任務,失敗只回復本次新建之 tag,前次殘留之 tag 先重寫;待刪中之項目再現於最新數據者隨即刪除其 tag;狀態與兩份數據不符者由每輪一次之收斂步驟處理(不論是否啟用刪除防抖);各狀態 × 數據情形之處置與終態、多個故障輪之收斂皆有測試 | 已做(已知限制見 R-11 7) |
| R-12 | tag 以 wsemi `fsWriteTextAtomic` 原子寫入(`createParent: false`,內容與檔名不變);補掃遇暫存檔名樣式之失敗項不逐輪回報 | 已做 |
| R-13 | 同一行程內,同一組任務紀錄資料夾同時只執行一輪;後到之輪取消並說明,不呼叫任何使用端函數 | 已做 |

## R-01 `funGetNew`／`funGetCurrent` 回傳須為陣列

**規則**
1. `src/WDataScheduler.mjs` 之主階段(`stageMain`)於呼叫 `funGetNew()`、`funGetCurrent()` 並 `await` 後,回傳值須通過 `isarr`(`wsemi/src/isarr.mjs`)檢查,在該函數自己的 `try` 內檢查,不合即 `throw new Error('funGetNew must return an array')`／`'funGetCurrent must return an array'`,沿用該階段既有之錯誤路徑(`reportErr({ event }, err)`〔R-05:console、error 事件與 `srLog.error`,錯誤有字串代碼者另有 `code`〕＋`msgExit = 'error at <event>'`＋`cancel-stage-main`),不進入比對,`funAdd`／`funModify`／`funRemove` 皆不被呼叫.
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

## R-02 tag 資料夾之列舉

**規則**
1. `fdTagRemove` 之列舉一律經 `readTagNames(fdTag)`:`fs.readdirSync` 取第 1 層之實際檔名,跟進連結(`fdTagRemove` 可為連到資料夾之連結);失敗時以 `chkFsResult({ error }, 'failed to read tag folder')` 拋固定訊息(系統錯誤碼設於 `code`,不帶路徑).`getTagState`(tag 狀態判定)、`getTagFolder`(每輪一次之列舉,供收斂步驟與刪除階段於 `funRemove` 之前之判定共用,R-09、R-11)與補掃(`coreRetake`)同用此函數,不得各寫一份.
2. 不用 wsemi 之列舉函數(`fsTreeFolder`、`fsGetFilesInFolder` 等):其依設計拒收本身為連結之根資料夾.日後改用者第 2 參數須為設定物件並明寫層數意圖(未給 `levelLimit` 即窮舉全部層級).
3. 刪除 tag 皆平放於 `fdTagRemove` 下(`addTagCore` 以 `${fdTag}/${fn}` 寫入),只需第 1 層;不得改為窮舉.第 1 層之子資料夾名由 `getTagState` 判為無 tag 而略過.
4. tag 以 `fsWriteTextAtomic` 寫入(R-12)後,第 1 層可能出現中途結束殘留之暫存檔(`<主鍵>.<pid>-<時間戳 base36>-<隨機碼>.tmp`),列舉會帶入其檔名;其處理依 R-12.
5. 補掃時無法列舉:記一則無主鍵之 `proc-coreRetake` 之 error 事件,主階段之結果不變,照常發出 `end`;刪除階段無法列舉之處置依 R-09.

**why**:兩處各用不同之列舉函數時,連結之處置不一致——寫 tag 與 `getTagState` 跟進連結、補掃拒收,到期之 tag 永不釋放而每輪報錯(實測).系統原訊息帶完整路徑.

**站點全集**(盤點指令:Grep `readTagNames\(|readdirSync|(fsTreeFolder|fsGet(Files|Folders)\w*InFolder)(WithHash)?(Core)?\s*\(` 於 `src/WDataScheduler.mjs`;2026-12-24 實跑命中 5 列)
- `readTagNames(` 呼叫 3 站(`getTagState`〔未給已列舉之檔名者〕、`getTagFolder`、補掃),另註解 1 列(已停用之變更 tag 掃描);`fs.readdirSync` 1 處(`readTagNames` 內);wsemi 列舉函數 0 站

**判準**:`test/unit-tagLink.test.mjs`、`test/unit-retakeLevel.test.mjs`、`test/unit-delPrecheck.test.mjs` 全綠;植入「補掃改回 wsemi 列舉函數／改為窮舉／失敗時拋原錯誤或不帶 `code`／失敗時回空陣列」皆須轉紅.

**測試對照**:`test/unit-tagLink.test.mjs`——三個資料夾各為連結之新增、刪除、到期釋放三輪、連結目標之其他內容不變、連結目標於輪內被移走;`test/unit-retakeLevel.test.mjs`——補掃期間 `readdirSync` 只讀 `fdTagRemove` 本身而不讀其子夾(行為層無法分辨第 1 層與窮舉,以呼叫路徑為可觀察量).

## R-03 逐項處理之單項失敗不中止本輪

**規則**
1. `src/WDataScheduler.mjs` `stageMain` 之三個逐項處理迴圈(`r.del`、`r.add`、`r.diff`):任一項之使用端函數同步拋錯或其 Promise 被 reject,或其後之任務狀態更新(`otkActualSrc`、`otkSrc`、刪除 tag;紀錄讀寫失敗之回報依 R-08,tag 檔名檢查依 R-09)拋錯,只記該項失敗;不設 `msgExit`、不中止本輪,其餘項與其後階段照常處理.各項回呼不得向 `pmSeries` 拋錯(`pmSeries` 遇 reject 即停).
2. 失敗以單一出口 `failItem(mode, event, id, msg, err)` 記錄:列入結果 `failed`(`{ id, mode, event, msg }`,`msg` 固定詞彙 `funRemove failed`／`funAdd failed`／`funModify failed`／`failed to update task state`,不含原錯誤訊息)、並經 `reportErr({ event, [keyId]: id }, err)` 輸出(R-05:console、error 事件與 `srLog.error`,`msg` 為遮憑證後之原錯誤訊息,錯誤有字串代碼者另有 `code`);`failed` 各項、warn 之 `items` 與 `end` 之結果維持四鍵,不帶 `code`;呼叫後立即 `return`(不更新任務狀態、不列入 `success`).
3. 兩段皆未拋錯才列入 `success[mode]`;`id` 取自呼叫使用端函數前之 `v[keyId]`.未給予 `funAdd` 等函數者視為成功.
4. 通道(srLog、change 監聽函數、console)同步拋錯不影響各項結果與其餘項:srLog 依 R-06(`callSrLog`)、監聽函數依 R-07(`emitEv`)於派發層隔離,故 `srLog*` 不拋錯;console 輸出以 `safeCall` 隔離.
5. 有失敗項時,三迴圈後發 1 筆 warn 事件 `fail-items-stage-main`(`numFail`、`items`〔失敗項副本〕、`msg: 'some items failed'`);全部成功時不發.
6. 本輪結果 `{ success: { add, modify, remove }, failed, msgCancel }` 一律經 `getResRound()` 取副本交付:`funBeforeEnd(結果)` 與 `end` 事件各一份.`msgCancel` 於主階段每一取消站點(`cancelStageMain`)與開始前階段錯誤處設定,完成逐項處理者為 `''`.使用端以 `success` 判定已完成項.
7. 階段層級(`funAfterStart`、`funGetNew`、`funGetCurrent`、比對、`no data`、`no difference`)之取消行為與事件不變.
8. 失敗項之觸發任務不更新;新增與變更之失敗項其完整任務停在處理前所寫之註記值(R-11 1),重試由下輪比對達成,比對不出差異者由收斂步驟補齊(R-11 4);`funAdd`、`funModify`、`funRemove` 須可重複執行.JSDoc 與 README〈Breaking changes〉須載明.

**why**:舊行為遇錯即停(`msgExit` 一經設定,其後各項與階段全部略過),一個永遠處理失敗之壞項使其後各項每輪被略過(Gitea #216 §2).

**站點全集**(盤點指令:Grep `failItem\(|resRound\.success\.(add|modify|remove)\.push|cancelStageMain\(|msgCancel = |getResRound\(\)` 於 `src/`)
- `failItem` 呼叫 9 站(三迴圈 × 使用端函數段與任務狀態段 6,刪除階段於 `funRemove` 之前之 tag 狀態判定 1〔R-09〕,新增與變更階段之註記寫不出 2〔R-11 1〕),已套
- `success[mode].push` 3 站,已套
- `cancelStageMain` 呼叫 6 站(getNew、getCurrent、無數據、比對、無法計算、無差異)＋開始前階段 `msgCancel` 1 站,已套
- `getResRound()` 交付 4 站(warn 事件、`funBeforeEnd`、`end`、重疊取消之 `end`〔R-13〕),已套
- 防抖補掃(`coreRetake`)之逐 tag 處理非 add／modify／remove 之逐項處理,依 R-04

**判準**:`test/unit-itemFail.test.mjs`、`test/unit-srLog.test.mjs` 全綠;單點變異(中止迴圈、漏記或誤記、固定訊息互換、缺 `return`、副本改為參照、缺傳結果、缺設 `msgCancel`、通道不隔離)皆須轉紅(變異證據見 `sgud/exp/experience.md`).

**測試對照**:`test/unit-itemFail.test.mjs`——三階段 × 壞項在前／中／後、多個與全部失敗、同步拋錯／reject／非 Error 值／await 後拋錯、任務狀態更新失敗(三階段)、刪除防抖、紀錄與輸出通道失效、下輪重試至成功、結果之副本與 `keyId`、階段層級取消之結果;`test/unit-srLog.test.mjs`——失敗時之事件序列、warn 紀錄與 console 輸出.

## R-04 刪除 tag 之處置

**規則**
1. `src/WDataScheduler.mjs` `coreRetake` 之 `pmSeries(namesRemove, …)` 回呼逐 tag `try`／`catch`,回呼不得向 `pmSeries` 拋錯(`pmSeries` 遇 reject 即停).
2. 失敗(內容不可解析、時間缺漏或無效、讀取或刪除失敗等任何拋錯):`reportErr({ event: eventNameProcCoreRetake, [keyId]: name, from: 'debounce' }, err)`(R-05),續下一個 tag.
3. 補掃時 tag 以 wsemi `fsReadJson` 讀取(檔首可有 1 個 BOM),結果以 `chkFsResult` 檢查:不可解析者拋固定訊息 `invalid json in tag file`,讀取失敗者拋 `failed to read tag file`(系統錯誤碼設於 `code`);皆不帶檔案內容與路徑.`time` 須通過 `istimeTZ`(`wsemi/src/istimeTZ.mjs`;`YYYY-MM-DDTHH:mm:ss` 加 `Z` 或 `±HH:mm`,即 `addTagCore` 以 `now2str` 所寫之格式),不合即拋固定訊息 `invalid time in tag file`(不帶內容),此檢查須先於 `timeTZ2ms` 換算(後者另收帶毫秒之時間,非 tag 之格式);只在比時間之路徑檢查(`checkTime`),`checkTagRemove(…, { checkTime: false })` 只看檔案存在.不得讓無法判讀之時間比成永不超時而靜默保留.
4. 補掃失敗之 tag 檔**保留原狀**:不刪除、不改寫、不隔離,不移除觸發任務(`otkSrc`);每輪重新回報(無法判讀時不執行刪除,並提示).滿足條件(規則 8)而釋放時**先移除觸發任務、後刪除 tag**(觸發任務已不在者只刪除 tag,刪除失敗時亦不寫入觸發任務):移除紀錄失敗(寫檔拋錯)時 tag 尚未動;刪除 tag 失敗時以先前讀得之值 `otkSrc.set(name, hashSrc)` 還原觸發任務再拋出(還原亦失敗者拋出還原之錯誤);成功時事件序列仍為 `release-tag`、`done`.
5. 取消待刪(待刪之項目再次出現於最新數據,於取得最新數據後隨即刪除其 tag,R-11 4;其時刪除失敗者於補齊紀錄或 `funAdd` 成功後再刪 1 次):`releaseTagCore` **不讀取、不解析**內容,直接刪除(釋放即取消待刪);刪除結果以 `chkFsResult(r, 'failed to delete tag file')` 判定(固定訊息,系統錯誤碼設於 `code`);刪除失敗依 R-03(固定訊息 `failed to update task state`、error 事件 `msg` 為 `failed to delete tag file`),tag 保留、下輪重試.
6. JSDoc(`opt.timeToleranceRemove`)與 README〈Breaking changes〉須載明處置、時間格式與復原方式(改寫為 `{"time":"2000-01-01T00:00:00Z","hash":""}` 使待刪執行;刪除檔只使等候重新起算:兩份數據皆無該筆者,下一輪由收斂步驟以現在時間另寫 tag,R-11).
7. 釋放(`releaseTagCore`)之刪檔經 wsemi `fsDeleteFileSafe(fp, { retries: 1 })`(占用類錯誤有界重試,同步阻塞合計約 50 毫秒),不再直接 `fsDeleteFile`;結果一律 `chkFsResult` 檢查.`checkTagCore`／`releaseTagCore` 僅對 `getTagState(...) === 'own'` 之 tag 動作(R-09).
8. 補掃之釋放條件為 tag 非本輪寫入 ∧ tag 於本輪起始時刻已到期(R-08 2)∧ 完整任務已不存在 ∧ **主鍵不在本輪最新數據**(`keysNew`)∧(觸發任務在 ∨ 觸發任務已不在而可確知兩份數據皆無該主鍵).
   - **來源仍有之項目,不論何種原因皆不得於補掃移除其觸發任務**.`keysNew` 於 `funGetNew` 回傳陣列後、呼叫其後之使用端函數前即取得(字串形式);**未取得最新數據之輪一律不釋放**:`keysNew` 之初值為 `null`,只在 `funGetNew` 回傳非空陣列時設值;任一筆讀不到有效主鍵或主鍵重複者為 `null`(`getKeys` 以比對所用之 `ltdtDiffByKey` 檢測,與比對之判定一致),比對不接受該次數據者改回 `null`.`null` 即無從得知來源仍有哪些項目,該輪不移除任何觸發任務,亦不釋放任何待刪項目;最新數據本身可用而只是既有數據失敗或被比對拒收者,再現項目之 tag 已於取既有數據之前刪除(R-11 4).
   - 觸發任務已不在之 tag(`100`)只在比對成功之輪(`keysData` 有值)且兩份數據皆無該主鍵時刪除;檔名為原子寫入之暫存檔樣式者不刪除(R-12).
   - 補掃不補寫 tag、不補寫紀錄,該類處置在收斂步驟(R-11 3).

**why**:任一 tag 檔不可解析使補掃中止,其後之 tag 每輪都不處理(排程第 709 項,實測);壞 tag 之項目再次出現時釋放失敗而每輪列 `failed`;時間缺漏或無效之 tag(`dayjs(undefined)` 為現在、無效日期之差為 `NaN`)永不超時且無提示(皆實測).

**站點全集**(盤點指令:Grep `pmSeries\(namesRemove|JSON\.parse|fsReadJson\(|releaseTagRemove\(|checkTagRemove\(` 於 `src/`)
- `coreRetake` 之逐 tag 回呼:1 站,已套
- `fsReadJson` 僅 `checkTagCore` 之比時間路徑 1 站(其後接時間格式檢查),由補掃之 `try` 接住;`JSON.parse` 0 站
- `releaseTagRemove` 呼叫 5 站(取消待刪〔`releaseReturned`,R-11〕、收斂步驟補齊紀錄後〔R-11〕、刪除階段移除完整任務失敗時回復本次新建之 tag〔R-11〕、新增路徑、補掃),皆不解析
- `checkTagRemove` 呼叫 2 站:新增路徑以 `checkTime: false`,補掃以 `checkTime: true`;刪除階段改以 `getTagState` 判定(R-09、R-11),不再呼叫(盤點於 2026-12-24 實跑:`pmSeries(namesRemove` 1、`JSON.parse` 0、`fsReadJson(` 1、`releaseTagRemove(` 5、`checkTagRemove(` 2)

**判準**:`test/unit-retakeBadTag.test.mjs`、`test/unit-tagRead.test.mjs`、`test/unit-releaseTag.test.mjs` 全綠(補掃之順序與還原另見 R-08 判準;釋放之重試預算見 `test/unit-tagAtomic.test.mjs`);植入「拿掉逐 tag 接住／靜默吞掉／事件名或主鍵欄位錯／刪除壞 tag／釋放時讀取或解析／忽略刪除錯誤／不刪／不檢查時間／只查字串或可換算為時刻／訊息帶內容或路徑／兩則讀取訊息互換／不收 BOM／檢查移到只看存在之路徑／不略過最新數據仍有之主鍵／主鍵讀不全者仍釋放／未取得最新數據、最新數據為空或比對不接受者仍釋放／主鍵不取字串形式／觸發任務已不在者不刪 tag、未確知即刪、刪除失敗時寫入觸發任務／刪除暫存檔」皆須轉紅(「不略過最新數據仍有之主鍵」起各項見 `test/unit-converge.test.mjs` 與 `test/unit-retakeOrder.test.mjs`).

**測試對照**:`test/unit-retakeBadTag.test.mjs`——壞 tag 於前中後(截斷、非 JSON、空檔)兩輪、時間缺漏或無效 11 種與 `Z` 時區、本套件所寫之 tag、自訂 `keyId` 與事件名、讀取失敗、監聽函數拋錯;`test/unit-tagRead.test.mjs`——BOM(1 個、2 個)、不可解析、讀取失敗、帶毫秒與不存在之日期、容許時間之邊界;`test/unit-releaseTag.test.mjs`——六種內容再次出現即刪除、不讀取、`funAdd` 失敗者 tag 仍已刪除而觸發任務保留、刪除失敗與下輪成功.

## R-05 對外錯誤訊息與 console 錯誤值之憑證遮罩

依跨套件規格〈診斷輸出與遮罩〉D1、D3(只遮憑證).

**規則**
1. 流程中之錯誤一律經單一出口 `reportErr(o, err)`(`o` 為事件之欄位):console(`useShowLog`,以 `safeCall` 隔離)、`error` 事件與 `srLog.error`,兩者內容相同;各 catch 不自行組事件或輸出 console.`msg` 一律 `maskDiagText(getErrorMessage(err))`.
2. 輸出至 console 之錯誤值一律 `console.log(maskDiagErr(err))`:無應處理者原物件輸出,有者(含憑證,或含無法檢查之內容)輸出保型副本.**不得**以 `maskDiagText(err)` 處理物件(非字串原樣回傳,等於未遮).
3. 本套件自組之固定訊息(結果 `failed[].msg`、取消訊息、`srLog.<level> failed`)不經遮罩,亦不內插外來值.
4. 事件名與欄位不因遮罩改變;不另寫遮罩實作,不加本套件秘密清單(本套件無帳密類選項).
5. **`code`**(`getCodeField(err)`):錯誤自己之 `code` 為非空字串者,事件與紀錄另帶 `code`(經 `maskDiagText`);數字、空字串、未給、讀取拋錯者無此鍵,事件照常發出.不自 `cause` 取、不轉換數字代碼.事件之欄位已有 `code` 者(`opt.keyId` 為 `'code'`)保留主鍵值.`failed` 各項、warn 之 `items` 與 `end` 之結果不帶 `code`.
6. 保留原錯誤類別只及使用端函數所拋之錯誤;檔案操作之失敗由 `chkFsResult` 另造固定訊息之一般 `Error`(只留 `code`),原錯誤與其訊息不輸出.

**why**:使用端函數拋出之錯誤常帶連線字串或標頭(排程第 710 項,實測原文外洩).

**站點全集**(盤點指令:Grep `reportErr\(|getCodeField\(|getErrorMessage\(|catch \(|\.catch\(|console\.log\(` 於 `src/`;2026-12-24 實跑)
- `reportErr(` 呼叫 12 站:`failItem`(7 個逐項 catch 共用)、刪除階段移除完整任務與回復皆失敗時之原錯誤、`funAfterStart`、`funGetNew`、`funGetCurrent`、比對、收斂步驟逐筆、收斂步驟整體、`funBeforeEnd`、`coreDetect`、補掃逐 tag、補掃整體;`srLogError(` 只在 `reportErr` 內 1 處
- `getCodeField(` 2 站、`getErrorMessage(` 2 站:`reportErr` 與 `logListenerError` 各 1
- 不輸出之 catch(不需遮):`safeCall`、`getCodeField` 之讀取保護、`isTagKey`、`warnSrLogFail` 與 `logListenerError` 內之 console 保護、`getTagFolder`(錯誤以回傳值交呼叫端)、`getKeys`、收斂步驟讀取兩紀錄與判定 tag 狀態(同一故障由補掃與逐項處理階段記錄)、三個階段之 `.catch(() => {})`;只轉拋之 catch:`genTaskCp`、`prepTagFolder`、`readTagNames`(改拋固定訊息)、補掃之刪 tag 失敗還原(R-04 4);`callSrLog` 之接住只輸出固定訊息
- 監聽函數之錯誤(R-07)由 wsemi `evEmit` 交給 `funLog` 之細節已遮憑證,`logListenerError` 直接使用,不重遮

**判準**:`test/unit-maskDiag.test.mjs`、`test/unit-errCode.test.mjs` 全綠;拿掉 `reportErr` 之 console 或 msg 之遮罩、console 改為遮罩字串、改為 `maskDiagText(err)`、任一站不經 `reportErr`、不帶或不遮 `code`、數字代碼亦帶、覆寫主鍵值皆須轉紅.

**測試對照**:`test/unit-errCode.test.mjs`——12 個錯誤出口與 `listener-error` 各至少一案帶 `code`、代碼之各種值、主鍵欄位名為 `code`、結果維持四鍵;`test/unit-maskDiag.test.mjs`——使用端函數與整體之錯誤出口各一案(逐項三模式)、tag 檔讀取、解析與列舉失敗為固定訊息、無憑證時原物件輸出、附加屬性之憑證、非 Error 值;共用語料(`wsemi/src/_diagCases.mjs`,規格 D5)之 wire 案 T07、K09、R01 經逐項呼叫點重跑(R07 固定詞彙原樣由 `unit-itemFail` 之固定訊息斷言覆蓋;其餘 wire 案以已登錄秘密為前提或測本套件未用之函數,不適用).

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
3. 使用端監聽回傳物件之 `error` 事件者,由 `evEmit` 交其 `{ fun: 'listener', name, msg, args }`(`msg` 為原值,屬程式化通道);否則 `logListenerError` 記 `srLog.error({ event: 'listener-error', name, msg })`(錯誤有字串代碼者另有 `code`,同 R-05 5;未提供 `error` 函數者略過),`useShowLog` 時 console 輸出 `<name> listener failed` 與錯誤;`error` 監聽函數本身拋錯或 reject 時,每個失敗之 `error` 監聽函數使原錯誤與其錯誤各記一筆(後者 `name: 'error'`;其值為 `undefined` 者只記原錯誤).末句為現況描述而非目標:不只一個失敗時原錯誤重複記錄、`undefined` 值不記,皆列 `state.md` 之已知缺口.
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

## R-08 任務狀態紀錄之失敗回報

**規則**
1. 兩紀錄(`fdTaskCpActualSrc`、`fdTaskCpSrc`)之 `fsTaskCp` 於建構期以 `genTaskCp` 建立;拋錯(資料夾無法建立或使用、`fpHash.json` 已存在而非檔案)時改拋固定訊息 `invalid <opt 名>: can not be created or used as a folder`(原錯誤有 `code` 者設於 `code`;不帶路徑與原錯誤訊息),`WDataScheduler` 回傳之 Promise reject,不進行偵測.選項之檢測(含 `funGetNew`／`funGetCurrent`、路徑含 NUL〔訊息 `invalid opt.<名>: must not contain a NUL character`〕)先於此,依 R-10;啟用刪除防抖時 `fdTagRemove` 以同一格式之訊息判定(`mkFolderErr`,見 R-10).
2. `buildSrc()` 於 `coreDetect` 呼叫;不得把 `fsTaskCp` 之建立移回 `coreDetect`.**補掃接在主階段之後**(`pmDetect.then(coreRetake)`),不等待、不輪詢:主階段提早取消者補掃照常執行(未取得最新數據者不釋放任何項目,R-04 8);主階段於建立紀錄前即失敗(`otkSrc` 為 `null`)者補掃直接結束.`end` 於補掃之後發出.
   - **到期以本輪起始時刻判定**:補掃之 `timeNow` 取 `timeRound`(`coreDetect` 開始時之 `Date.now()`,主階段之前),不得於補掃開始時另取現在時間.主階段之耗時不算進容許時間:前一輪之 tag 於主階段執行期間才到期者(含 `funGetNew` 緩慢後失敗之輪)留待下一輪.
   - **本輪寫入之 tag 不於同輪釋放**:`addTagRemove` 寫入成功後把主鍵之字串形式(即 tag 之實際檔名)記入本輪之 `keysTagRound`,補掃先略過其中者.不能只憑時間比較:tag 之時間只到秒並捨去不足 1 秒者,可早於本輪起始時刻達 999 毫秒;系統時間亦可能於輪內被往回調整.
3. 逐項處理之紀錄讀取、解析、寫入失敗(`fsTaskCp` 拋固定訊息)由 R-03 之任務狀態更新段接住,該項列 `failed`,不列 `success`.不得吞掉紀錄函數之拋錯.
4. 補掃之紀錄讀寫失敗依 R-04 4(記 error、保留 tag 與觸發任務).
5. JSDoc 與 README〈Breaking changes〉須載明.
6. **三個工作資料夾須互相獨立**(`chkFolders`):`fdTaskCpActualSrc`、`fdTaskCpSrc` 與啟用刪除防抖時之 `fdTagRemove`,任兩個不得為同一處或互相包含.以 wsemi `fsIsPathOverlap` 依實際位置判定(跟進連結;尚不存在者依其既存之上層;不分大小寫之檔案系統上只差大小寫者為同一處),不自寫路徑比較.
   - 判定兩次:全部選項檢測通過後、建立任何資料夾之前一次,重疊者於此拒絕而不留下資料夾;三個資料夾皆建立之後再一次,建立後才解析至同一處者於此判得.
   - 固定訊息 `invalid working folders: they must not be the same or contain one another`;實際位置讀不到而無從判定者(`fsIsPathOverlap` 拋錯)不得當成沒有重疊,於第二次判定時拒絕,訊息 `invalid working folders: they must be paths whose real location can be read`.皆不帶路徑、不帶 `code`、不轉出原錯誤.第一次判定不出者不於該處拒絕,使資料夾本身不可用者(如懸空之連結)仍為規則 1 與 R-10 5 之訊息.
   - 未啟用刪除防抖者不使用 `fdTagRemove`,不論有無給予皆不納入(同 R-10 5).

**why**:兩紀錄同一資料夾者,觸發端會讀到註記值,兩種紀錄互相覆寫;tag 資料夾與紀錄資料夾同一處者,補掃把紀錄檔當成 tag 而每輪報錯.使用端清空其中一夾時,落在其內之另一夾一併被刪.wsemi 1.9.86 之前紀錄讀寫失敗靜默,紀錄資料夾不可用時各項照列成功;1.9.86 起建立即拋錯、讀寫失敗拋出.若建立仍留在 `coreDetect` 內,資料夾不可用時 `end` 之結果看似「無任何項」.補掃與主階段並行而以輪詢等待 `otkSrc` 者,第一次檢查必不成立,每輪固定多約 1 秒;且主階段慢時,補掃會先於新增階段釋放再現項之 tag.補掃接在主階段之後而以當下時間判定者,主階段之耗時被算進容許時間:主階段長於容許時間時,本輪才寫入之 tag 於同輪即釋放,前一輪之 tag 亦因一次緩慢而失敗之取數據而釋放,其後該項再現即成為全新之新增(實測).

**站點全集**(盤點指令:Grep `genTaskCp\(|fsTaskCp\(|(otkActualSrc|otkSrc)\.(get|set|remove)\(` 於 `src/`)
- `genTaskCp` 呼叫 2 站、`fsTaskCp` 呼叫 1 站(在 `genTaskCp` 內),建構期
- 逐項處理段:`remove` 3 站(刪除階段:未啟用防抖時觸發任務與完整任務各 1〔依此順序〕,啟用防抖時只移除完整任務 1〔觸發任務留給補掃,R-11〕)、`set` 4 站(新增、變更階段各 2,先觸發任務後完整任務),皆在任務狀態更新段之 `try` 內
- 前置註記(R-11 1):`setPending` 內 `set` 1 站,由新增與變更階段於使用端函數之前呼叫 2 站,各在自己之 `try` 內,失敗者該項列 `failed` 而不呼叫使用端函數
- 補掃:`get` 2 站、`remove` 1 站、`set` 1 站(還原),皆在逐 tag 之 `try` 內
- 刪除階段之殘留 tag 判定(R-11 3):完整任務 `get` 1 站,在任務狀態更新段之 `try` 內,讀取失敗者該項列 `failed`
- 取消待刪(R-11 4):`readKp` 2 站(先觸發任務後完整任務,在同一 `try` 內:觸發任務讀不到者不處理,完整任務讀不到者視同不在),不記錄
- 收斂步驟(R-11 4):`readKp` 2 站(兩紀錄各 1),讀取失敗者整步不執行且不記錄(該輪其後之補掃或逐項處理會讀該紀錄者,由該處記 error;沒有待處理之項目,或唯一之待刪項目於該輪再現而其 tag 已先刪除者,該輪沒有任何 error,紀錄恢復可讀之次輪即收斂);`set` 3 站(完整任務不在者 1、觸發任務 1、改寫註記 1)、`remove` 3 站(啟用防抖時完整任務 1,未啟用時觸發任務與完整任務各 1),在逐主鍵之 `try` 內,失敗者記 error
- 同檔註解內之 `otkSrc.set(name, rModify.hash)`(已停用之變更 tag):不計站
- 盤點於 2026-12-24 實跑(`genTaskCp\(|fsTaskCp\(|(otkActualSrc|otkSrc)\.(get|set|remove|readKp)\(`):`genTaskCp(` 2、`fsTaskCp(` 1、`remove` 7(收斂步驟 3＋刪除階段 3＋補掃 1)、`set` 9(前置註記 1＋收斂步驟 3＋新增與變更各 2＋補掃還原 1;命中另有 1 列為行首 `//` 之註解,不計)、`get` 3(補掃 2＋刪除階段 1)、`readKp` 4(取消待刪 2＋收斂步驟 2)
- 工作資料夾之重疊(Grep `chkFolders\(|fsIsPathOverlap\(` 於 `src/`):`chkFolders(` 呼叫 2 站(建立資料夾之前、之後)、`fsIsPathOverlap(` 1 站(在 `chkFolders` 內;另 `import` 1、JSDoc 1);2026-12-24 實跑
- 時刻與本輪寫入者(Grep `timeRound|keysTagRound` 於 `src/`):`timeRound` 定義 1、設值 1(`coreDetect`)、讀取 1(補掃);`keysTagRound` 定義 1、登記 1(`addTagRemove`,刪除階段與收斂步驟皆經它)、讀取 1(補掃);另註解 2 列

**判準**:`test/unit-taskRecord.test.mjs`、`test/unit-itemFail.test.mjs`、`test/unit-retakeOrder.test.mjs`、`test/unit-folderSeparate.test.mjs`(17 案)全綠;植入「拿掉建立資料夾之前或之後任一次重疊判定／只比路徑文字／未啟用防抖者亦納入 `fdTagRemove`、啟用者不納入／判不出者不拒絕或於第一次即拒絕／拋出原錯誤／訊息帶路徑／補掃改與主階段並行或加等待／到期改以補掃當下之時間判定／不略過本輪寫入之 tag／登記之主鍵不取字串形式／拿掉 `otkSrc` 為 `null` 之檢查／`end` 先於補掃發出／建立移回 `coreDetect`／直接拋原錯誤／不設 `code`／吞掉建立之拋錯／補掃順序改回先刪 tag／不還原觸發任務／吞掉刪除或還原之錯誤／還原寫錯值」皆須轉紅.

**測試對照**:`test/unit-taskRecord.test.mjs`——兩紀錄資料夾 × 位置為檔案、`fpHash.json` 為資料夾、上層為檔案(`code`)、含 NUL(訊息依 R-10);建構錯誤先後;補掃之讀取失敗(兩紀錄)、移除寫入失敗、刪除 tag 失敗與還原、還原亦失敗.`test/unit-itemFail.test.mjs`——三階段 × 兩紀錄 × 讀取、解析、寫入失敗(18 案).`test/unit-retakeOrder.test.mjs`——單輪耗時、主階段快慢 × 主鍵再現與否、未取得最新數據之五種情形(不釋放,其後取得數據之輪才釋放)、建立紀錄前即失敗、主階段長於容許時間(本輪不釋放,下一輪仍缺漏才釋放,再現即取消)、前一輪之 tag 遇緩慢後失敗之 `funGetNew`、於主階段執行期間才到期、容許時間 1 與 500 毫秒而本輪起始於某秒之末(刪除階段、收斂步驟、數字主鍵)、輪內系統時間被往回調整、時間欄位.`test/unit-folderSeparate.test.mjs`——三對資料夾 × 相同與兩方向之包含(尚不存在與已存在)、不同寫法、只差大小寫、目錄連結(含其下尚不存在之子夾)、建立後才為同一處、未啟用防抖、實際位置讀不到、選項無效與懸空連結之訊息先後、互相獨立者照常.

## R-09 刪除 tag 之檔名檢查

**規則**
1. `addTagCore`、`checkTagCore`、`releaseTagCore` 一律以 `getFpTag(fdTag, fn)` 組 tag 檔路徑:`isFileName(fn)`(wsemi,不傳 `opt.platform`,依執行平台)且 `isPathInside(fdTag, fp)`(wsemi);不合拋固定訊息 `invalid key value for tag file`(不帶主鍵值),呼叫端不讀、不寫、不刪任何 tag 檔.
2. `timeToleranceRemove > 0` 時之判定時點:
   - 新增階段:於 `funAdd` 之後、更新任務狀態之前以 `getFpTag` 判定呼叫前之主鍵與 `funAdd` 執行後該筆之主鍵,任一不合者該項列 `failed`(R-03),**不更新任務狀態**;`funAdd` 照常呼叫.呼叫前之主鍵不合者(`isTagKey` 為否)亦不寫前置註記(R-11 1).紀錄與 tag 一律以呼叫前之主鍵讀寫.
   - 刪除階段判定兩次.`funRemove` 之前:主鍵值可組得 tag 檔路徑(`isTagKey`)者先看 tag 資料夾可否列舉(`getTagFolder`),再以 `getTagState` 判定;資料夾無法列舉或已消失者(不論該主鍵有無 tag)與為 `'other'` 者該項列 `failed`,**不呼叫 `funRemove`**;可否列舉**每輪只列舉一次**(`once`;檔名或錯誤以回傳值保存,各刪除項與收斂步驟共用),不得隨項數重複列舉;主鍵值不可作為 tag 檔名者從未寫入紀錄,不會因此留下狀態,`funRemove` 照常呼叫.`funRemove` 之後:以 `getTagState` 再判一次(其內先經 `getFpTag`;使用端函數執行期間 tag 資料夾可能改變),不合者該項列 `failed` 而不更新任務狀態.
3. 變更(modify)階段不用 tag,不檢查;`timeToleranceRemove <= 0` 不檢查.
4. 補掃遇不合之檔名:依 R-04 記 error 事件(同固定訊息)、保留該檔、續下一個.
5. 檢查之值即使用之值:core 函數對所收之 `fn` 判定並以同一值組路徑;不得改為只在迴圈開頭判定一次.
6. 本套件不自寫路徑或檔名之判定(不以字串前綴、正則判斷),一律用 wsemi 之 `isFileName`、`isPathInside`.
7. **tag 之有無以資料夾內實際檔名與主鍵逐字相等為準**(`getTagState(fdTag, fn)` → `'none'`／`'own'`／`'other'`):路徑上有檔案(`fsIsFile`)且 `readTagNames(fdTag)` 含 `String(fn)` 逐字相同者為 `'own'`(數字主鍵取其字串形式,否則自己之 tag 被判為他鍵);路徑上有檔案而實際檔名不含 `fn`(不分大小寫之檔案系統〔Windows〕上以只差大小寫之他鍵 tag 解析到同一檔)為 `'other'`;無檔案為 `'none'`.區分大小寫之檔案系統上路徑存在即檔名逐字相同,行為不變(本機為 Windows,該側僅以推理驗證,未實跑).
8. `'other'` 之處置:`checkTagCore`／`releaseTagCore` 不動作(視同無自己之 tag,不讀、不刪);新增階段因此視為「無自己之 tag」(不刪他鍵 tag);刪除階段該項列 `failed`(`failed to update task state`),error 事件 `msg` 為固定詞彙 `tag file of another key differs only by letter case`(不帶主鍵值),**不呼叫 `funRemove`、不覆寫他鍵 tag**;收斂步驟(R-11 4)須寫 tag 者於此時不處理,該他鍵 tag 排除後才處理(不須寫 tag 者照常);補掃之列舉名稱為實際檔名,必為逐字相同,不誤刪.
9. 刪除階段之 `'other'` 須於 `funRemove` 之前判得:若使用端函數已成功而該項失敗,該筆其後自使用端數據消失而不再比對出差異,觸發任務永遠留著.先判定者使用端數據仍列該筆,每輪重試並回報,排除他鍵 tag 後即收斂.tag 資料夾無法列舉或已消失者同理:只判 `getTagState` 時,無 tag 之主鍵不經列舉即得 `'none'`,`funRemove` 成功後寫 tag 才失敗.該次判定之後才出現之他鍵 tag、才無法使用之 tag 資料夾者,`funRemove` 已成功而該項列 `failed`,其後由收斂步驟處理(R-11 4;他鍵 tag 者於排除後).使用端不宜讓兩主鍵只差大小寫(README 已載明).

**why**:主鍵值原樣組入路徑,跳出 tag 資料夾之值使寫入與刪除落在資料夾外;Windows 上含 `:` 之值寫成他檔之資料流而照列成功;其餘 Windows 不允許之字元使寫檔以系統錯誤失敗.

**站點全集**(盤點指令:Grep `getFpTag\(|\$\{fdTag\}/` 於 `src/`)
- `getFpTag` 呼叫 7 站:`isTagKey` 1(刪除階段 `funRemove` 之前與新增階段前置註記之判定用,呼叫 2 站)、`getTagState` 1(刪除階段之判定、`checkTagCore`／`releaseTagCore` 之守門與收斂步驟皆經它)、`addTagCore`、`checkTagCore`、`releaseTagCore` 3,新增階段之判定 2
- `getTagState` 呼叫 5 站:`checkTagCore`、`releaseTagCore` 之守門 2,刪除階段 2(`funRemove` 前後各 1),收斂步驟 1(給已列舉之檔名,不逐一重複列舉)
- `${fdTag}/` 組路徑僅 `getFpTag` 內 1 處
- `getTagFolder` 定義 1、呼叫 2 站(收斂步驟、刪除階段 `funRemove` 之前)
- 盤點於 2026-12-24 實跑(`getFpTag\(|\$\{fdTag\}/` 於 `src/`):命中 8 列＝`getFpTag` 之組路徑 1(含 `${fdTag}/`)＋呼叫 7(`isTagKey`、`getTagState`、`addTagCore`、`checkTagCore`、`releaseTagCore`、新增階段之判定 2);另 `getTagState\(` 命中 5 列＝呼叫 5(定義為 `let getTagState = (` 不在內)

**判準**:`test/unit-tagName.test.mjs`、`test/unit-tagCase.test.mjs`(7 案,其中 4 案以執行期探測〔`fs.existsSync` 以另一大小寫寫法能否找到剛建之檔〕限不分大小寫之檔案系統)、`test/unit-delPrecheck.test.mjs`(13 案,其中 2 案同此限制)全綠;植入「拿掉 `funRemove` 之前或之後任一次判定／拿掉可否列舉之判定／每一主鍵各列舉一次／列舉失敗者逐筆重試／可否列舉之判定亦攔不可作為檔名之主鍵／前次判定亦攔不可作為檔名之主鍵／主鍵不取字串形式／拿掉 `isFileName` 或 `isPathInside`／平台判斷反轉或固定／任一 core 改回直接組路徑／拿掉任一事前判定／事前判定改用呼叫前之 `id`／不分是否啟用防抖皆檢查／訊息帶主鍵值」皆須轉紅.

**測試對照**:`test/unit-tagName.test.mjs`——注入平台(暫換 `process.platform`)之表列(各平台不合、僅 Windows 不合、合法含數字)× 刪除與新增、NTFS 資料流寫法之既有檔不刪、未啟用防抖與變更不檢查、使用端函數改主鍵、主鍵值第 n 次讀取起改指資料夾外、補掃之列舉追加不合名稱、磁碟機相對路徑之 tag 資料夾(只有 `isPathInside` 抓得到);`test/unit-releaseTag.test.mjs`——刪除失敗之固定訊息與 `code`;`test/unit-tagCase.test.mjs`——刪除階段之他鍵 tag 衝突(固定訊息不含主鍵值、他鍵 tag 不被覆寫或刪除)、新增階段視為無自己之 tag、收斂步驟與補掃之名稱判定,各以同大小寫之對照案釘住不變(4 案限不分大小寫之檔案系統);`test/unit-delPrecheck.test.mjs`——他鍵 tag、無法列舉(有 tag 與無 tag)、資料夾於建構後消失時不呼叫 `funRemove` 及其後收斂、多筆刪除之列舉次數(成功與失敗)、`funRemove` 執行中才出現之他鍵 tag、不可作為檔名之主鍵仍呼叫、未啟用防抖、數字主鍵.

## R-10 選項之讀取與檢測

**規則**
1. 建構時選項一律經 wsemi `getOptReader('w-data-scheduler WDataScheduler', opt)` 讀取(只讀 `opt` 之自有屬性,每鍵只讀一次;`opt` 未給或為 `null` 時各鍵取預設;給了而非一般物件〔陣列、函數、類別實例等〕或不可讀〔已撤銷之 Proxy〕時,讀第一個嚴格鍵即以固定訊息 `invalid opt: must be a readable object` 拒絕,不建立任何資料夾);`src/WDataScheduler.mjs` 之建構段不另以 `get(opt, …)` 讀選項.
2. **嚴格鍵**(K3 例外:影響刪除時機、資料口徑、寫入目標或呼叫之函數者):給了(非 `undefined`、非 `null`)而無效即 `throw`,`WDataScheduler` 回傳之 Promise reject,訊息固定且不帶輸入值——`timeToleranceRemove`(`rd.strictInt`、`{ min: 0 }`,非負整數,數字字串照收;`'1h'`、小數、負數、`Infinity`、`'0x10'` 皆拒,不得靜默變 0 或超大值)、`keyId`(非空白字串,預設 `'id'`)、`fdTagRemove`／`fdTaskCpActualSrc`／`fdTaskCpSrc`(`rd.strictPath`、`{ nonBlank: true }`,非空白路徑字串且不含 NUL)、`funAdd`／`funModify`／`funRemove`／`funAfterStart`／`funBeforeEnd`(函數;給了而非函數**不得視為未給**)、`funGetNew`／`funGetCurrent`(必須為函數,訊息 `invalid opt.<名>: must be a function`).
3. **寬鬆鍵**:十一個事件名稱(`eventName*`,須非空字串)與 `useShowLog`(布林)無效取預設,不拋錯;僅 `opt.debug === true` 時經 `opt.funLog` 通報 `[<tag>] invalid opt.<鍵>: must be <說明>, using default <預設描述>`(每進程每 tag 每鍵一次,不含輸入值);`srLog` 以 `rd.read` 取原值,其函數之檢查維持逐呼叫(R-06).
4. 全部選項檢測通過後才建立任何資料夾:無效即 reject 時不得留下 `fdTagRemove`／`fdTaskCpActualSrc`／`fdTaskCpSrc`.
5. 啟用刪除防抖(`timeToleranceRemove > 0`)時 `fdTagRemove` 於建構期以 `prepTagFolder` 建立,以 `fsCreateFolder(fd, { followLink: true })` 為單一判定(既有資料夾與連到資料夾之連結視為可用,位置為檔案、懸空之連結與無法建立者不可用),不另行預判或複驗;不可用即 reject 固定訊息 `invalid fdTagRemove: can not be created or used as a folder`(取得系統錯誤碼時設於 `code`〔既有資料夾而無法判定其種類者取不到,無 `code`〕,不帶路徑與原錯誤訊息;與 `genTaskCp` 同格式,共用 `mkFolderErr`);未啟用時不使用、不檢查、不建立該資料夾.與兩個紀錄資料夾是否互相獨立另依 R-08 6.
6. 未給選項(`undefined`、`null`)時之行為與修前相同;JSDoc 與 README〈Breaking changes〉須載明各鍵之有效值、拒絕訊息與預設(`opt.keyId` 預設 `'id'`).

**why**:修前以 `isp0int`／`isestr`／`isfun` 逐鍵判定而一律靜默改取預設:`timeToleranceRemove: '1h'` 使刪除防抖靜默關閉(刪除即時生效、使用端以為有延後確認),`keyId` 打錯字改用 `'id'` 使比對之主鍵口徑錯誤,資料夾給壞值改寫到預設位置,把整個模組物件而非其函數傳給回呼使該回呼靜默不被呼叫、各項照列成功.

**站點全集**(盤點指令:Grep `\brd(\.strict|\.strictInt|\.strictPath|\.read)?\(` 於 `src/WDataScheduler.mjs`,輸出各列;2026-12-22 實跑命中 25 列)
- `rd.strictInt` 1(`timeToleranceRemove`)、`rd.strict` 8(`keyId`、`funGetNew`、`funGetCurrent`、五個回呼)、`rd.strictPath` 3
- `rd(` 12(十一個事件名稱＋`useShowLog`,皆寬鬆)、`rd.read` 1(`srLog`)
- 合計 25 鍵＝嚴格 12＋寬鬆 12＋原值 1;`get(opt, …)` 僅餘 `checkTagCore` 之內部參數 2 處(`checkTime`、`timeNow`,非建構選項)與註解 2 處
- 錯誤出口:`prepTagFolder`／`genTaskCp` 經 `mkFolderErr` 1 處、`funGetNew`／`funGetCurrent` 之 throw 2 處(V19 訊息,於 `rd.strict` 回 `null` 後)

**判準**:`test/unit-optRead.test.mjs`(163 案)、`test/unit-optDefault.test.mjs`(5 案)、`test/unit-tagFolder.test.mjs`(7 案)與 `test/unit-taskRecord.test.mjs` 全綠;植入「嚴格鍵改回 `rd`〔寬鬆〕／`rd.strictInt` 拿掉 `min`／`timeToleranceRemove` 改回 `isp0int`／回呼無效視為未給／`keyId` 空白改取預設／訊息帶輸入值／資料夾建立移到選項檢測之前／`prepTagFolder` 只在 `timeToleranceRemove > 0` 以外執行或不判斷可作為資料夾／三個資料夾之預設路徑被拿掉或改動／`prepTagFolder` 之建立或判定錯誤被吞掉而不帶系統錯誤碼」皆須轉紅(變異證據見 `sgud/exp/experience.md`);預設值變異中**無可觀察差異者屬等價**:五個回呼之預設 `null`／`undefined`(使用處皆經 `isfun` 守門)、`timeToleranceRemove` 預設 0／-1(使用處皆為對 0 之比較)、`srLog` 之 `undefined` 不正規化為 `null`(取用皆經 `get`).

**測試對照**:`test/unit-optRead.test.mjs`——O1 `timeToleranceRemove` 無效 19 種(`'1h'`、`3600000.5`、`-1`、`±Infinity`、`NaN`、`'0x10'`、`'-1'`、`'1.5'`、空字串、空白、`'abc'`、布林、陣列、物件、`1e21`、`2 ** 70` 等)reject 且不建資料夾、有效值(小值 4 種只斷言接受與刪除成功;大值 4 種斷言寫 tag)、未給／`0`／`'0'` 不啟用防抖;五個回呼 × 十種非函數;`keyId` 與三個資料夾之無效值;O2 兩個必須函數;O3 全部通過才建資料夾;O4 非一般物件之 `opt`(陣列、類別實例、已撤銷之 Proxy)、getter 只讀一次、事件名稱與 `useShowLog` 預設、`opt.debug` 警告之逐字訊息;O5 tag 資料夾(防抖啟用時位置為檔案等,`code`、不帶路徑;未啟用時不檢查);O6 JSDoc 之 `opt.keyId` 預設為 `'id'`.`test/unit-optDefault.test.mjs`——三個資料夾未給時之預設位置(以專用資料夾為 cwd 執行,測完還原)、啟用防抖而 `fdTagRemove` 未給時 tag 寫於預設資料夾、tag 資料夾之建立(`mkdirSync`)與既有資料夾之判定(`statSync`)遇系統錯誤(暫換 `fs` 方法注入),由本次新建而狀態讀不到者依 R-08 6 拒絕.`test/unit-tagFolder.test.mjs`——不存在、巢狀、既有、連結、檔案、懸空之連結、上層為檔案、不合法字元、未啟用防抖.`test/unit-taskRecord.test.mjs`——NUL 與兩個必須函數之訊息.

## R-11 任務狀態之順序與復原

**用語**:tag(`fdTagRemove/<主鍵>`)＝T,完整任務紀錄(`fdTaskCpActualSrc`)＝A,觸發任務紀錄(`fdTaskCpSrc`)＝S;狀態以 `TAS` 三碼記(1 有、0 無;A 另有 `p`,為註記值),例 `101`＝有 tag、無完整任務、有觸發任務.未啟用刪除防抖(`timeToleranceRemove` 為 0)者 T 恆為 0.

**規則**
1. **前置註記**:呼叫 `funAdd`、`funModify` 之前先把該項之 A 寫為固定註記值(`hashPending`,模組層常數,值為 `(pending)`),不論是否啟用刪除防抖.
   - 使用端既有數據之改變先於紀錄之更新,其間任一次寫檔失敗或行程中止,其後各輪比對不出差異;註記即據以分辨「尚未完成」與「啟用本套件之前即有之既有數據」之痕跡.
   - 註記值須含不屬於 base64 之字元,不可能與任一筆之 hash(`str2b64`)相同;只寫於 A,**不得出現於 S**(觸發端監看 S).
   - 寫不出(讀取、解析、寫入失敗)者該項列 `failed`(`failed to update task state`),**不呼叫使用端函數**;下輪仍比對出差異而重試.
   - 啟用刪除防抖而主鍵不可作為 tag 檔名者,新增階段不寫註記(該項不更新任務狀態,R-09).
   - 註記之寫入與改寫不另發事件.
2. **新增與變更階段順序**:使用端函數成功後**先寫 S、後寫 A**(改寫註記),其後才釋放所餘之 tag;主鍵取呼叫使用端函數之前之值.其間失敗或中止者註記仍在,由收斂步驟補齊.使用端函數失敗者不更新任何紀錄(A 為註記值).
3. **刪除階段順序**:
   - 啟用刪除防抖:`funRemove` 之前與成功後各判一次 tag 狀態(`getTagState`,R-09;`'other'` 即該項失敗,前次判得者不呼叫 `funRemove`)、**先寫 tag 後移除 A**(`addTagRemove` 再 `otkActualSrc.remove`),不得顛倒:顛倒時寫 tag 失敗而 A 已移除,使用端既有數據已無該筆、下輪不再比對出差異.S 不在刪除階段移除,留給補掃依 R-04 8 之條件釋放.
   - **殘留之 tag 先重寫**:自己之 tag 已存在(`tagState === 'own'`)而 A 仍在(`bLeft`)者,該 tag 屬前次殘留,其時間不是本次缺漏之起算時間:先以現在時間重寫(同新建者發 `add-tag` 事件),成功後才移除 A;重寫失敗時 A 未動,該項列 `failed`,下輪重試.A 已不在者為待刪中之 tag,**不重寫**(使用端既有數據仍列該筆者每輪刷新起算時間即永不到期).
   - **失敗之回復**:移除 A 失敗時只刪除**本次呼叫新建**之 tag(原已存在之 tag 不刪,含本次重寫者),該項列 `failed`;回復刪 tag 亦失敗時原錯誤另記一筆 `error` 事件(事件名同刪除階段),該項以刪 tag 失敗為原因,tag 保留,其後由收斂步驟處理.
   - 未啟用刪除防抖:**先移除 S、後移除 A**:任一失敗時仍有紀錄可供收斂步驟再試.
4. **取消待刪與收斂步驟**.
   - **取消待刪**(`releaseReturned`,啟用刪除防抖者):取得最新數據並經驗收(陣列、非空、比對所接受,即 `keysNew` 有值)後、呼叫 `funGetCurrent` 之前執行 1 次:主鍵在最新數據、S 可讀且在、A 不在或讀不到(`101`)者刪除其 tag,不等既有數據與比對.若留著該 tag,其後真正缺漏時會依舊 tag 之時間釋放,未等滿容許時間;既有數據取得失敗或被拒收、A 讀不到,都不得使其提早釋放.S 不在者(`100`)不在此刪除,A 在者(`11x`、`1px`)其 tag 屬殘留,真正缺漏時會先重寫.
     - A 讀不到者視同不在:來源仍有該項目,其 tag 不論為待刪中或殘留皆不再需要.S 讀不到者無從判定,不刪.
     - 刪除失敗者不記錄亦不登記:其後補齊紀錄或 `funAdd` 成功時再刪 1 次,仍失敗時由該處記錄.
     - 最新數據未取得或被拒收之輪(含主鍵重複)不刪除任何 tag.
     - 事件 `release-tag` 每次只發 1 則(`keysReleased`,發出即移除):兩份皆有者於收斂步驟處理該主鍵時發出,只在最新者於新增階段之 `start...` 之後以其事件名發出(皆在該項之 `funAdd` 之前);該輪未處理到者(既有數據失敗或被拒收、紀錄或 tag 資料夾讀不到)於補掃開始時、補掃之其他事件之前以 `eventNameProcRetakeRemove` 發出.
   - **收斂步驟**(`convergeState`,其下各點皆屬之):每輪於主階段取得兩份數據且**比對成功後**、判定有無差異與逐項處理之前執行 1 次,不論本輪有無差異、是否啟用刪除防抖.不呼叫使用端函數,不改變本輪結果(`success`、`failed`、`msgCancel`).處置與終態依規則 5 之兩表.
   - **主鍵同時在兩份數據**:補寫缺漏之紀錄,成功後才釋放所餘之 tag.A 為 hash 者以其值為準(S 不同者改為 A 之值),不由數據重算(使用端函數可能改動該筆,重算之值會不同而使觸發端誤判為變更);A 為註記者由**既有數據**(使用端函數實際做到之結果)計算,先 S 後 A;A 不在者由該筆計算(兩份內容不同者取既有數據),**先 A 後 S**,使任一失敗皆不致由 `100` 變成待刪中.其後仍有差異者照變更階段處理.
     - **A 為註記、無 S、無 tag 而兩份內容不同者不補寫**,交同輪之變更階段,`funModify` 成功後才寫 S:可能為啟用之前即有之既有數據而 `funModify` 未成功(未改動或只改了一半),補寫會使觸發端收到舊內容之新增.內容相同者照上述重算.
   - **主鍵不在兩份數據**:註記視同 A 仍在.啟用刪除防抖:S 在者先寫 tag(A 仍在者其 tag 為前次殘留,以現在時間重寫),成功後才移除 A;A 已不在而 tag 在者為待刪中,不重寫;S 不在者只移除 A.未啟用:先移除 S、後移除 A.因此一組紀錄資料夾只能供一個數據來源使用(JSDoc 與 README 須載明);三個工作資料夾須互相獨立(R-08 6).
   - **主鍵只在其一**:略過,由新增、刪除階段處理.
   - **不執行之輪**:取最新或既有數據失敗、回傳非陣列、比對拋錯(列無主鍵、主鍵重複等)、`no data`、任一紀錄讀不到,或啟用刪除防抖而 tag 資料夾無法列舉.後兩者於此不記錄(同一故障由補掃與逐項處理階段記錄).取消待刪不受此限,只依其自身之條件.
   - 啟用刪除防抖時,主鍵不可作為 tag 檔名者略過,惟 A 為註記而主鍵同時在兩份數據者(變更階段所留)照常補齊;須寫 tag 而同位置為只差大小寫之他鍵 tag 者略過(R-09 8).
   - 事件為 `{ event: eventNameProcRetakeRemove, <主鍵>, from: 'debounce', msg }`(未啟用刪除防抖者相同),`msg` 為 `restore-record`(只改寫註記而 S 未變者不發)、`release-tag`(其後無 `done`,與補掃之釋放可分辨)、`add-tag`、`remove-record`(移除紀錄而未寫 tag).單一主鍵失敗記 `proc-coreRetake` 之 `error`(含主鍵),續下一個,下輪再試;步驟本身之非預期錯誤記同事件而無主鍵.
   - 成本:兩紀錄各讀 1 次(啟用刪除防抖者另由取消待刪各讀 1 次)、tag 資料夾列舉 1 次(與刪除階段共用;未啟用刪除防抖者不讀取 tag 資料夾),不隨項目數增加;已相符之主鍵不查檔案、不寫檔.
5. **狀態與處置表**(格內為第 1 輪之處置與其後之狀態;「重算」為由既有數據計算後先寫 S 後寫 A).

啟用刪除防抖(12 種狀態 × 5 種數據情形＝60 格):

| `TAS` | 兩份皆無(終態 `000`) | 兩份皆有而相同(終態 `011`) | 兩份皆有而內容不同(終態 `011`) | 只在最新(終態 `011`) | 只在既有(終態 `000`) |
|---|---|---|---|---|---|
| `000` | 不處理 | **不處理,停在 `000`**(規則 7) | `funModify` | `funAdd` | `funRemove`,寫 tag → `100` |
| `001` | 寫 tag → `101` | 補 A | 補 A,`funModify` | `funAdd` | `funRemove`,寫 tag → `101` |
| `010` | 移除 A → `000` | 補 S | 補 S,`funModify` | `funAdd` | `funRemove`,寫 tag、移除 A → `100` |
| `011` | 寫 tag、移除 A → `101` | 兩值相同者不處理,不同者 S 改為 A 之值 | 同左,`funModify` | `funAdd` | `funRemove`,寫 tag、移除 A → `101` |
| `0p0` | 移除 A → `000` | 重算 | **不補寫**,`funModify` | `funAdd` | `funRemove`,寫 tag、移除 A → `100` |
| `0p1` | 寫 tag、移除 A → `101` | 重算 | 重算,`funModify` | `funAdd` | `funRemove`,寫 tag、移除 A → `101` |
| `100` | 到期前不動;到期刪 tag → `000` | 補 A、S,釋放 tag | 同左,`funModify` | `funAdd`,釋放 tag | `funRemove` → `100` |
| `101` | 到期前不動;到期移除 S、刪 tag → `000` | 先刪 tag,補 A(S 不同者一併) | 同左,`funModify` | 先刪 tag,`funAdd` | `funRemove` → `101`(已到期者同輪釋放 → `000`) |
| `110` | 移除 A → `100`(已到期者同輪刪除 → `000`) | 補 S,釋放 tag | 同左,`funModify` | `funAdd`,釋放 tag | `funRemove`,重寫 tag、移除 A → `100` |
| `111` | 重寫 tag、移除 A → `101` | 釋放 tag | 釋放 tag,`funModify` | `funAdd`,釋放 tag | `funRemove`,重寫 tag、移除 A → `101` |
| `1p0` | 移除 A → `100`(已到期者同輪刪除 → `000`) | 重算,釋放 tag | 同左,`funModify` | `funAdd`,釋放 tag | `funRemove`,重寫 tag、移除 A → `100` |
| `1p1` | 重寫 tag、移除 A → `101` | 重算,釋放 tag | 同左,`funModify` | `funAdd`,釋放 tag | `funRemove`,重寫 tag、移除 A → `101` |

未啟用刪除防抖(6 種狀態 × 5 種數據情形＝30 格;無容許時間,皆於第 1 輪到達終態):

| `AS` | 兩份皆無 → `00` | 兩份皆有而相同 → `11` | 兩份皆有而內容不同 → `11` | 只在最新 → `11` | 只在既有 → `00` |
|---|---|---|---|---|---|
| `00` | 不處理 | **不處理,停在 `00`**(規則 7) | `funModify` | `funAdd` | `funRemove` |
| `01` | 移除 S | 補 A | 補 A,`funModify` | `funAdd` | `funRemove`,移除 S |
| `10` | 移除 A | 補 S | 補 S,`funModify` | `funAdd` | `funRemove`,移除 A |
| `11` | 移除 S、A | 兩值相同者不處理,不同者 S 改為 A 之值 | 同左,`funModify` | `funAdd` | `funRemove`,移除 S、A |
| `p0` | 移除 A | 重算 | **不補寫**,`funModify` | `funAdd` | `funRemove`,移除 A |
| `p1` | 移除 S、A | 重算 | 重算,`funModify` | `funAdd` | `funRemove`,移除 S、A |

   - 未標狀態之格第 1 輪後即為 `011`.`funAdd`、`funModify`、`funRemove` 只於所標之格各呼叫 1 次,「兩份皆無」與「兩份皆有而相同」皆不呼叫;`funAdd`、`funModify` 皆依規則 1、2 寫註記、S、A.第 1 輪後為 `100`、`101` 者,滿容許時間後為 `000`.
6. **不變式**:自尚無任何數據,或自啟用前之既有數據(兩份皆有且相同而無任何紀錄)起,至多 3 個故障輪(任一寫檔點失敗 1 次、行程於任一寫檔點之前中止、取最新數據失敗或為空或被拒收、取既有數據失敗或被拒收、A 讀不到、使用端函數於改動既有數據之前、之後或只改動一部分後拋錯),其後各輪正常時:①必到達與兩份數據相符之終態(啟用前之既有數據維持不處理者除外);②來源仍有之項目不失去 S;③真正缺漏者自首次取得之最新數據已無該項目起滿容許時間才移除 S;④未取得最新數據之輪,tag 與兩紀錄不變;⑤A 為註記而無 S 與 tag、兩份內容不同者,S 不寫入舊內容.行程死於某輪第 1 個寫檔之前者,該輪視同未執行.
7. **已知限制**(列 `state.md`):
   - 兩份皆有且相同而三者皆無者不處理:與「啟用本套件之前即有之既有數據」「紀錄資料夾被清空」相同,補寫會使觸發端把全部既有數據視為新增;該筆內容變更或再次缺漏後才進入紀錄.本版之流程到不了此格.
   - 該類項目之變更尚未成功(`0p0`)而來源改回既有數據之內容者,照「兩份皆有而相同」重算,觸發端多收到 1 次該內容之新增:與「`funModify` 拋錯而既有數據實際已改動」無從分辨,後者須補送.
   - 待刪中之項目再現而該輪未能刪除其 tag,其後又缺漏者,會依舊 tag 之時間釋放:①該輪 S 讀不到(無從得知是否為待刪中);②該輪 tag 資料夾無法列舉;③該輪之寫入皆失敗,或只是該 tag 刪除失敗(如檔案被占用)而該輪於處理該項目之前結束或完整任務紀錄讀不到(不再試,亦不記 error);④行程死於該輪第 1 個寫檔之前(該次再現未留下任何紀錄).四者該輪皆留不下痕跡.
   - 多個數據來源共用同一組紀錄資料夾不支援:各來源之紀錄會互相移除(規則 4 之「主鍵不在兩份數據」),不檢查亦不拒絕,由 README 與 JSDoc 載明.
8. **失敗情境之狀態表**:`TAS` 八種起始狀態(A 為有、無)× 七種情境(刪除成功、刪除階段寫 tag 失敗、移除完整任務失敗、兩者皆失敗〔寫 tag 成功、移除失敗、回復失敗〕、新增成功、新增階段釋放 tag 失敗、補掃)各以注入失敗(`fs` 方法暫換,見 `test/tools/tagCell.mjs`)實跑兩輪,取「第一輪後狀態、收斂後狀態」;收斂後非 `000` 之格須為空集合(該測試之各情境,其後兩份數據皆無該筆).
9. tag 與兩紀錄之格式、檔名與較早版本相同(A 另可為註記值),可直接續跑;較早版本留下之不符狀態於首輪依表處理.較早版本於變更階段漏寫而兩紀錄同為舊內容者沒有註記,至下次內容變更才更新.

**why**:只憑數據比對與兩紀錄之有無,「使用端函數已成功而第 1 個紀錄未寫入」與「啟用之前即有之既有數據」無從分辨,觸發端永遠收不到該筆;未啟用刪除防抖而無收斂步驟者,新增、變更、刪除各於一次寫檔失敗後永久遺漏(實測).修前先移除完整任務、後寫 tag:寫 tag 失敗(磁碟滿、占用)或其間中途結束時為 `001`,使用端既有數據已無該筆,下輪比對不到差異,補掃只掃 tag 故永不處理(實測).沿用殘留之 tag(`111`)者,其時間早已超過容許時間,該項真正缺漏之當輪或下一輪即釋放,防抖形同未啟用(實測).待刪中之項目再現而先補寫後刪 tag 者,補寫失敗之次輪該項真正缺漏時,依舊 tag 之時間當輪即釋放(實測).刪除 tag 若等到比對成功之後,既有數據取得失敗或被拒收之輪仍留著舊 tag,次輪真正缺漏即當輪釋放(實測).啟用前之既有數據其變更未成功而照補者,觸發端收到舊內容之新增,`funModify` 恢復後又收到一次變更(實測).

**站點全集**(盤點指令:Grep `addTagRemove\(|releaseTagRemove\(|releaseReturned|convergeState|getTagState\(|otkActualSrc\.remove\(|keysNew|keysData|keysReleased|setPending\(|hashPending` 於 `src/WDataScheduler.mjs`;2026-12-24 實跑)
- `hashPending` 定義 1、寫入 1(`setPending`)、判定 1(收斂步驟);`setPending(` 呼叫 2 站(新增、變更階段)
- `addTagRemove(` 2 站(收斂步驟、刪除階段〔新建與殘留之重寫共用〕);`releaseTagRemove(` 5 站(取消待刪、收斂步驟補齊紀錄後、刪除階段回復、新增階段、補掃);`otkActualSrc.remove(` 4 站(收斂步驟之啟用與未啟用防抖各 1、刪除階段之啟用與未啟用防抖各 1);`releaseReturned` 定義 1、呼叫 1(主階段,`funGetNew` 階段無誤之後、`funGetCurrent` 之前);`convergeState` 定義 1、呼叫 1(主階段,比對成功之後);`getTagState(` 5 站(R-09)
- `keysNew` 定義 1(初值 `null`)、設值 1(`funGetNew` 之後)、改回 `null` 1(比對拋錯)、讀取 2(取消待刪、補掃);`keysData` 定義 1、設值 1、收斂步驟內讀取 1、補掃讀取 1;`keysReleased` 定義 1、登記 1(取消待刪)、取出 3(收斂步驟、新增階段、補掃開始時)

**判準**:`test/unit-converge.test.mjs`(234 案)、`test/unit-stateSearch.test.mjs`(7 案)、`test/unit-pending.test.mjs`(38 案)、`test/unit-returned.test.mjs`(13 案)、`test/unit-tagOrder.test.mjs`(72 案)、`test/unit-leftTag.test.mjs`(11 案)、`test/unit-tagRecover.test.mjs`(6 案)全綠;植入「新增或變更階段不寫註記／註記寫不出仍呼叫使用端函數／成功後先寫 A 後寫 S／以函數改動後之主鍵寫紀錄／註記視同 hash、由最新數據重算、先改寫 A 後寫 S、不改寫、視同無 A／A 不在者先寫 S／只改寫註記亦發事件／收斂步驟只於啟用防抖時執行／未啟用防抖者先移除 A 後移除 S、仍列舉 tag 資料夾／待刪中再現不刪 tag、等到比對成功後才刪、A 讀不到即不刪、不查 S 或 A 之有無、主鍵重複者仍刪、刪除失敗即不續行或不再試、刪除後不發或重複發事件／註記而無 S 與 tag 且內容不同者照補、內容相同者亦不補、有 S 或 tag 者亦不補／未取得最新數據者仍釋放／寫 tag 與移除完整任務次序互換(刪除階段、收斂步驟)／殘留之 tag 不重寫／待刪中者亦重寫／重寫晚於移除完整任務／吞掉重寫之失敗或完整任務之讀取失敗／重寫時不發 `add-tag`／回復不判 `b`／回復後吞掉錯誤／收斂步驟不補任一紀錄、不釋放 tag、由數據重算、取錯數據、不處理兩值不同者／兩紀錄與 tag 皆無者亦補寫／只在其一者亦處理／只在無差異時執行／移到比對之前／觸發任務不在者亦寫 tag／覆寫他鍵 tag／單筆失敗即中止其餘或不記錄／紀錄讀不到時重複記錄／每一主鍵各列舉一次／穩態逐一查檔案」皆須轉紅.

**測試對照**:`test/unit-converge.test.mjs`(以 `test/tools/world.mjs` 之使用端數據與寫檔點攔截)——規則 5 兩表各格(啟用者另分 tag 未到期與已到期)之處置、終態、事件與使用端函數呼叫次數,每一寫檔點之單次失敗與中止(含其後來源再翻轉,釋放時距首次確知缺漏須滿容許時間),以 `test/tools/abortChild.mjs` 之子行程實際中止核對,來源仍有之項目不失去觸發任務,不執行之輪,補寫之內容與寫入順序,隔離與讀取次數,觸發任務已不在之 tag;`test/unit-stateSearch.test.mjs`(以 `test/tools/searchStates.mjs` 之廣度優先搜尋,`test/tools/memFs.mjs` 之記憶體檔案系統)——規則 6 之不變式,至多 3 個故障輪,自無數據與自啟用前之既有數據起,啟用與未啟用各一,另自全部起點各至多 1 個故障輪;`test/unit-returned.test.mjs`——取消待刪之時點與條件(各狀態)、最新數據未取得或被拒收、既有數據失敗或被拒收與 A 讀不到之輪及其後真正缺漏之起算、事件之時點與次數、刪除失敗、S 或 tag 資料夾讀不到、數字主鍵、他鍵 tag、未啟用防抖;`test/unit-pending.test.mjs`——註記之時點、寫不出、使用端函數拋錯(既有數據未改動、已改動、改了一半)後之各輪、不另發事件、改動主鍵、啟用前之既有數據其變更持續失敗與恢復時觸發端所收內容;`test/unit-tagOrder.test.mjs`(以 `test/tools/tagCell.mjs` 之 `runScenario`、`failOn`、`seed`、`stateOf` 等共用)——失敗情境之狀態表、順序、回復重試、兩者皆失敗重試、保留既有 tag、讀取失敗靜默、非法主鍵名;`test/unit-leftTag.test.mjs`(殘留之 tag:三條留下路徑〔釋放被拒、讀取狀態被拒、子行程於寫入紀錄後刪 tag 前結束,`test/tools/exitChild.mjs`〕其後真正缺漏時須等滿容許時間,來源未變者次輪釋放、重寫之順序與失敗、讀取完整任務失敗、待刪中者不重寫、數字主鍵);`test/unit-tagRecover.test.mjs`(邊界與診斷輸出);`test/unit-delStage.test.mjs`(4 案:未啟用防抖之刪除階段兩紀錄皆移除與移除完整任務失敗、移除與回復皆失敗時之 console 診斷);`test/unit-itemFail.test.mjs`、`test/unit-releaseTag.test.mjs`、`test/unit-retakeLevel.test.mjs`(刪除與新增階段之逐項失敗與補掃釋放).

## R-12 tag 之原子寫入

**規則**
1. `addTagCore` 以 wsemi `fsWriteTextAtomic(fp, JSON.stringify({ time: now2str(), hash }), { createParent: false })` 寫入,結果以 `chkFsResult(r, 'failed to write tag file')` 檢查(固定訊息,系統錯誤碼設於 `code`);**檔名與內容與修前逐位元組相同**(`{"time":"YYYY-MM-DDTHH:mm:ss±…","hash":""}`).
2. 不另建父夾(`createParent: false`):父夾由建構期之 `prepTagFolder` 保證(R-10 5);父夾事後被移走時寫入失敗並報固定訊息,不在別處重建.
3. 寫入以同夾暫存檔 `<目標>.<pid>-<時間戳 base36>-<隨機碼 ≤4>.tmp` 再改名取代;中途結束可在 `fdTagRemove` 留下暫存檔,補掃(第 1 層列舉,R-02 4)對其:**處理失敗者**(名稱非合法主鍵或內容非 tag 格式而於逐 tag `try` 內拋錯)若檔名符合 `reTmpTagName = /\.\d+-[0-9a-z]+-[0-9a-z]{0,4}\.tmp$/` 則靜默略過、不逐輪回報(`return`,不刪除、不改寫該檔);不符者照 R-04 記 error.
4. **取捨**(已知,列 `state.md`):符合暫存檔樣式之**合法主鍵**(使用端之主鍵恰以 `.<數字>-<英數>-<≤4 英數>.tmp` 結尾)若其 tag 損毀,同樣不被回報;其 tag 正常者不受影響(判準只在失敗時生效,不跳過成功之項目).此取捨換得「中途結束之暫存檔不使補掃每輪報錯」.
5. 暫存檔不在逐項處理路徑被列舉或刪除;內容已寫完整而未改名之暫存檔,補掃亦不因其「觸發任務已不在」而刪除(R-04 8;代價:主鍵恰符合此樣式者,其觸發任務已不在之 tag 不會被刪除);不新增清理暫存檔之行為(殘留由使用端或維運處理,未列入規則).

**why**:修前以 `fsWriteFile` 就地覆寫 tag:寫到一半中斷留下截斷之 tag,補掃每輪回報無法解析且永不釋放(R-04),須人工介入;原子寫入使 tag 要嘛是舊內容要嘛是完整新內容.

**站點全集**(盤點指令:Grep `fsWriteTextAtomic|fsWriteFile|reTmpTagName|chkFsResult\(` 於 `src/WDataScheduler.mjs`;2026-12-24 實跑)
- `fsWriteTextAtomic` 呼叫 1 站(`addTagCore`;其餘命中為 `import` 1、JSDoc 1、註解 2);`fsWriteFile` 0 站(已不使用);`reTmpTagName` 命中 4 列＝註解 1、定義 1、補掃使用 2(釋放條件、失敗之略過);`chkFsResult(` 5 站(`prepTagFolder` 建立資料夾、列舉 tag 資料夾、讀 tag、寫 tag、刪 tag)

**判準**:`test/unit-tagAtomic.test.mjs`(9 案)全綠;植入「改回就地寫入／`createParent: true`／內容或檔名改動／不檢查寫入結果／`reTmpTagName` 拿掉或放寬至非暫存檔名／靜默略過改為刪除該檔／釋放重試數放大(`retries: 1` 改為預設)」皆須轉紅.

**測試對照**:`test/unit-tagAtomic.test.mjs`——格式逐位元組、寫入中斷(暫換 `fs.writeFileSync` 於暫存檔寫半)不留截斷之 tag、父夾不存在不被建立、殘留暫存檔不逐輪回報且不被刪除、損毀之真 tag 仍回報、合法主鍵符合暫存檔樣式之處理、取捨之釘住案、釋放遇 `EBUSY` 重試 1 次內完成(兩次 `unlink`、< 100 毫秒)、新增階段釋放遇 `EIO` 之固定訊息.

## R-13 同一組任務紀錄資料夾同時只執行一輪

**規則**
1. 模組層級之 `keysRunning`(`Set`)記錄本行程執行中各輪所用之兩個紀錄資料夾(`fdTaskCpActualSrc`、`fdTaskCpSrc`),鍵為實際路徑(wsemi `fsRealPath`;取不到時用 `path.resolve`),使相對與絕對、尾端分隔、連結、大小寫等不同寫法視為同一處.
2. 判定與登記於兩紀錄建立之後、`coreDetect()` 之前同步完成,其間不得有 `await`.任一鍵已登記即為重疊(只共用其一,或一方之完整任務紀錄為另一方之觸發任務紀錄者亦然).
3. 重疊者本輪取消:不登記、**不移除他輪之登記**、不呼叫任何使用端函數(含 `funAfterStart`、`funBeforeEnd`);`delay(1)` 後(使呼叫端已掛上監聽)發 1 筆 warn `{ event: 'cancel-stage-main', msg: 'another round is running with the same task record folders' }`(change 事件與 `srLog.warn`;`useShowLog` 時 console 另輸出同文字加 `, task canceled`),再發 `end`(`success` 各陣列與 `failed` 為空,`msgCancel` 為同一文字).回傳之 Promise 照常 resolve,與 `no data`、`no difference` 之取消同一類.
4. 登記於補掃結束後、**發出 `end` 之前**移除,放在 `finally`,任何錯誤路徑皆會移除;`end` 監聽函數內可立即起下一輪.
5. `fdTagRemove` **不列入**判定:只共用 tag 資料夾而紀錄資料夾各自獨立者不會改寫同一份紀錄,可同時執行.
6. **不逾時、不自動釋放**:使用端函數仍在執行時釋放登記,等於允許兩輪同時改寫同一份紀錄.使用端函數永不完成者該輪不發 `end`,其後同一行程內使用同一組資料夾之各輪皆取消,每輪一則 warn 可見;使用端函數須自帶時限,README 與 JSDoc 須載明.
7. 只及同一行程之同一份模組實例:不同行程,或同一行程內載入兩份本套件(如一份內嵌於他套件之打包檔)者不偵測(列 `state.md` 已知缺口),須由外部排程避免.

**why**:兩輪同時執行時,兩者比對出相同之差異而各呼叫一次使用端函數(同一筆 `funAdd` 執行兩次,實測),並交錯改寫同一份紀錄.

**站點全集**(盤點指令:Grep `keysRunning|keysRun\b` 於 `src/WDataScheduler.mjs`;2026-12-24 實跑命中 9 列)
- 定義 1(另註解 1)、判定 1(`keysRunning.has`)、登記 1(`keysRunning.add`)、移除 1(`keysRunning.delete`,於 `pmRetake.finally`);`keysRun` 之組成 1(另註解 1)與兩處迴圈

**判準**:`test/unit-overlap.test.mjs` 全綠;植入「不判定／只比對其一／以原字串比對／重疊時亦登記或移除他輪之登記／重疊時呼叫 `funBeforeEnd`／拿掉 `delay(1)`／登記不移除或移到 `end` 之後／`fdTagRemove` 列入判定／warn 改為 info／`end` 先於 warn 發出／取不到實際路徑時用原字串」皆須轉紅.

**測試對照**:`test/unit-overlap.test.mjs`——同時起兩輪(防抖開與關;取消之 warn 先於 `end`)、console 輸出與其拋錯、七種寫法與只共用其一、先到者以連結給予、資料夾不同與只共用 `fdTagRemove`、取不到實際路徑、三輪、`end` 監聽函數內起下一輪、補掃期間起之輪、前一輪各種失敗之後、使用端函數永不完成.
