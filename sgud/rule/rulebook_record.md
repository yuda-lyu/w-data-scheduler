# 規則帳本:任務狀態紀錄之失敗回報

本檔為 `rulebook_status.md` 之分冊(2026-12-30 起,只搬移),總說明與〈分冊索引〉見 `rulebook.md`.所引之條號與節依〈分冊索引〉找到所在之檔.

## R-08 任務狀態紀錄之失敗回報

**規則**
1. 兩紀錄(`fdTaskCpActualSrc`、`fdTaskCpSrc`)之 `fsTaskCp` 於建構期以 `genTaskCp` 建立;拋錯(資料夾無法建立或使用、`fpHash.json` 已存在而非檔案)時改拋固定訊息 `invalid <opt 名>: can not be created or used as a folder`(原錯誤有 `code` 者設於 `code`;不帶路徑與原錯誤訊息),`WDataScheduler` 回傳之 Promise reject,不進行偵測.選項之檢測(含 `funGetNew`／`funGetCurrent`、路徑含 NUL〔訊息 `invalid opt.<名>: must not contain a NUL character`〕)先於此,依 R-10;啟用刪除防抖時 `fdTagRemove` 以同一格式之訊息判定(`mkFolderErr`,見 R-10).
2. `buildSrc()` 於 `coreDetect` 呼叫;不得把 `fsTaskCp` 之建立移回 `coreDetect`.**補掃接在主階段之後**(`pmDetect.then(coreRetake)`),不等待、不輪詢:主階段提早取消者補掃照常執行(未取得最新數據者不釋放任何項目,R-04 8);主階段於建立紀錄前即失敗(`otkSrc` 為 `null`)者補掃直接結束.`end` 於補掃之後發出.
   - **到期以本輪起始時刻判定**:補掃之 `timeNow` 取 `timeRound`(`coreDetect` 開始時之 `Date.now()`,主階段之前),不得於補掃開始時另取現在時間.主階段之耗時不算進容許時間:前一輪之 tag 於主階段執行期間才到期者(含 `funGetNew` 緩慢後失敗之輪)留待下一輪.
   - **本輪寫入之 tag 不於同輪釋放**:`addTagRemove` 寫入成功後把主鍵之字串形式(即 tag 之實際檔名)記入本輪之 `keysTagRound`,補掃先略過其中者.不能只憑時間比較:tag 之時間只到秒並捨去不足 1 秒者,可早於本輪起始時刻達 999 毫秒;系統時間亦可能於輪內被往回調整.
3. 逐項處理之紀錄讀取、解析、寫入失敗(`fsTaskCp` 拋固定訊息)由 R-03 之任務狀態更新段接住,該項列 `failed`,不列 `success`.不得吞掉紀錄函數之拋錯.
4. 補掃之紀錄讀寫失敗依 R-04 4(記 error、保留 tag 與觸發任務).**補掃對兩紀錄各只讀 1 次**(`getRecords`,以 `once` 於處理第 1 個 tag 時讀取全部主鍵,其後各 tag 共用;沒有 tag 之輪不讀),不得逐 tag 讀取整份紀錄:同一 tag 檔名一輪只處理 1 次,本步驟所移除者不會再被判定,故讀得之結果不須更新.讀不到時不重試,每個 tag 各記 1 筆 error(同逐 tag 讀取時).寫入(移除、還原)仍逐 tag 為之,中斷時不重做已完成者.
5. JSDoc 與 README〈Breaking changes〉須載明.
6. **三個工作資料夾須互相獨立**(`chkFolders`):`fdTaskCpActualSrc`、`fdTaskCpSrc` 與啟用刪除防抖時之 `fdTagRemove`,任兩個不得為同一處或互相包含.以 wsemi `fsIsPathOverlap` 依實際位置判定(跟進連結;尚不存在者依其既存之上層;不分大小寫之檔案系統上只差大小寫者為同一處),不自寫路徑比較.
   - 判定兩次:全部選項檢測通過後、建立任何資料夾之前一次,重疊者於此拒絕而不留下資料夾;三個資料夾皆建立之後再一次,建立後才解析至同一處者於此判得.
   - 固定訊息 `invalid working folders: they must not be the same or contain one another`;實際位置讀不到而無從判定者(`fsIsPathOverlap` 拋錯)不得當成沒有重疊,於第二次判定時拒絕,訊息 `invalid working folders: they must be paths whose real location can be read`.皆不帶路徑、不帶 `code`、不轉出原錯誤.第一次判定不出者不於該處拒絕,使資料夾本身不可用者(如懸空之連結)仍為規則 1 與 R-10 5 之訊息.
   - 未啟用刪除防抖者不使用 `fdTagRemove`,不論有無給予皆不納入(同 R-10 5).
   - 啟用刪除防抖者其後取 `fdTagRemove` 與 `fdTaskCpActualSrc` 之實際路徑計算來源識別(R-13 5);任一取不到者以同一訊息 `invalid working folders: they must be paths whose real location can be read` 拒絕,不以所給之路徑文字代替.

**why**:兩紀錄同一資料夾者,觸發端會讀到註記值,兩種紀錄互相覆寫;tag 資料夾與紀錄資料夾同一處者,補掃把紀錄檔當成 tag 而每輪報錯.使用端清空其中一夾時,落在其內之另一夾一併被刪.wsemi 1.9.86 之前紀錄讀寫失敗靜默,紀錄資料夾不可用時各項照列成功;1.9.86 起建立即拋錯、讀寫失敗拋出.若建立仍留在 `coreDetect` 內,資料夾不可用時 `end` 之結果看似「無任何項」.補掃與主階段並行而以輪詢等待 `otkSrc` 者,第一次檢查必不成立,每輪固定多約 1 秒;且主階段慢時,補掃會先於新增階段釋放再現項之 tag.補掃接在主階段之後而以當下時間判定者,主階段之耗時被算進容許時間:主階段長於容許時間時,本輪才寫入之 tag 於同輪即釋放,前一輪之 tag 亦因一次緩慢而失敗之取數據而釋放,其後該項再現即成為全新之新增(實測).

**站點全集**(盤點指令:Grep `genTaskCp\(|fsTaskCp\(|(otkActualSrc|otkSrc)\.(get|set|remove)\(` 於 `src/`)
- `genTaskCp` 呼叫 2 站、`fsTaskCp` 呼叫 1 站(在 `genTaskCp` 內),建構期
- 逐項處理段:`remove` 3 站(刪除階段:未啟用防抖時觸發任務與完整任務各 1〔依此順序〕,啟用防抖時只移除完整任務 1〔觸發任務留給補掃,R-11〕)、`set` 4 站(新增、變更階段各 2,先觸發任務後完整任務),皆在任務狀態更新段之 `try` 內
- 前置註記(R-11 1):`setPending` 內 `set` 1 站,由新增與變更階段於使用端函數之前呼叫 2 站,各在自己之 `try` 內,失敗者該項列 `failed` 而不呼叫使用端函數
- 補掃:`readKp` 2 站(兩紀錄各 1,在 `getRecords` 內,錯誤以回傳值保存而於逐 tag 之 `try` 內拋出)、`remove` 1 站、`set` 1 站(還原),皆在逐 tag 之 `try` 內
- 刪除階段之殘留 tag 判定(R-11 3):完整任務 `get` 1 站,在任務狀態更新段之 `try` 內,讀取失敗者該項列 `failed`
- 取消待刪(R-11 4):`readKp` 2 站(先觸發任務後完整任務,在同一 `try` 內:觸發任務讀不到者不處理,完整任務讀不到者視同不在),不記錄
- 收斂步驟(R-11 4):`readKp` 2 站(兩紀錄各 1),讀取失敗者整步不執行且不記錄(該輪其後之補掃或逐項處理會讀該紀錄者,由該處記 error;沒有待處理之項目,或唯一之待刪項目於該輪再現而其 tag 已先刪除者,該輪沒有任何 error,紀錄恢復可讀之次輪即收斂);`set` 3 站(完整任務不在者 1、觸發任務 1、改寫註記 1)、`remove` 3 站(啟用防抖時完整任務 1,未啟用時觸發任務與完整任務各 1),在逐主鍵之 `try` 內,失敗者記 error
- 同檔註解內之 `otkSrc.set(name, rModify.hash)`(已停用之變更 tag):不計站
- 盤點於 2026-12-30 實跑(`genTaskCp\(|fsTaskCp\(|(otkActualSrc|otkSrc)\.(get|set|remove|readKp)\(`):`genTaskCp(` 2、`fsTaskCp(` 1、`remove` 7(收斂步驟 3＋刪除階段 3＋補掃 1)、`set` 9(前置註記 1＋收斂步驟 3＋新增與變更各 2＋補掃還原 1;命中另有 1 列為行首 `//` 之註解,不計)、`get` 1(刪除階段)、`readKp` 6(取消待刪 2＋收斂步驟 2＋補掃 2)
- 工作資料夾之重疊(Grep `chkFolders\(|fsIsPathOverlap\(` 於 `src/`):`chkFolders(` 呼叫 2 站(建立資料夾之前、之後)、`fsIsPathOverlap(` 1 站(在 `chkFolders` 內;另 `import` 1、JSDoc 1);2026-12-24 實跑
- 時刻與本輪寫入者(Grep `timeRound|keysTagRound` 於 `src/`):`timeRound` 定義 1、設值 1(`coreDetect`)、讀取 1(補掃);`keysTagRound` 定義 1、登記 1(`addTagRemove`,刪除階段與收斂步驟皆經它)、讀取 1(補掃);另註解 2 列

**判準**:`test/unit-taskRecord.test.mjs`、`test/unit-itemFail.test.mjs`、`test/unit-retakeOrder.test.mjs`、`test/unit-folderSeparate.test.mjs`(17 案)全綠;植入「拿掉建立資料夾之前或之後任一次重疊判定／只比路徑文字／未啟用防抖者亦納入 `fdTagRemove`、啟用者不納入／判不出者不拒絕或於第一次即拒絕／拋出原錯誤／訊息帶路徑／補掃改與主階段並行或加等待／到期改以補掃當下之時間判定／不略過本輪寫入之 tag／登記之主鍵不取字串形式／拿掉 `otkSrc` 為 `null` 之檢查／`end` 先於補掃發出／建立移回 `coreDetect`／直接拋原錯誤／不設 `code`／吞掉建立之拋錯／補掃順序改回先刪 tag／不還原觸發任務／吞掉刪除或還原之錯誤／還原寫錯值／補掃逐 tag 讀取紀錄」皆須轉紅.

**測試對照**:`test/unit-retakeRead.test.mjs`——補掃讀取兩紀錄之次數不隨 tag 數增加、逐 tag 寫入、讀不到時各 tag 之記錄;`test/unit-taskRecord.test.mjs`——兩紀錄資料夾 × 位置為檔案、`fpHash.json` 為資料夾、上層為檔案(`code`)、含 NUL(訊息依 R-10);建構錯誤先後;補掃之讀取失敗(兩紀錄)、移除寫入失敗、刪除 tag 失敗與還原、還原亦失敗.`test/unit-itemFail.test.mjs`——三階段 × 兩紀錄 × 讀取、解析、寫入失敗(18 案).`test/unit-retakeOrder.test.mjs`——單輪耗時、主階段快慢 × 主鍵再現與否、未取得最新數據之五種情形(不釋放,其後取得數據之輪才釋放)、建立紀錄前即失敗、主階段長於容許時間(本輪不釋放,下一輪仍缺漏才釋放,再現即取消)、前一輪之 tag 遇緩慢後失敗之 `funGetNew`、於主階段執行期間才到期、容許時間 1 與 500 毫秒而本輪起始於某秒之末(刪除階段、收斂步驟、數字主鍵)、輪內系統時間被往回調整、時間欄位.`test/unit-folderSeparate.test.mjs`——三對資料夾 × 相同與兩方向之包含(尚不存在與已存在)、不同寫法、只差大小寫、目錄連結(含其下尚不存在之子夾)、建立後才為同一處、未啟用防抖、實際位置讀不到、選項無效與懸空連結之訊息先後、互相獨立者照常.
