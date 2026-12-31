# 規則帳本:tag 資料夾與 tag 檔

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

## R-02 tag 資料夾之列舉

**規則**
1. `fdTagRemove` 之列舉一律經 `readTagNames(fdTag)`:`fs.readdirSync` 取第 1 層之實際檔名,跟進連結(`fdTagRemove` 可為連到資料夾之連結);失敗時以 `chkFsResult({ error }, 'failed to read tag folder')` 拋固定訊息(系統錯誤碼設於 `code`,不帶路徑).**一輪內共用已列舉之結果**:`getTagNames()` 於尚無結果時才列舉並保存於 `namesTag`(實際檔名之集合;失敗者拋固定訊息而不保存),`getTagInfo`(tag 狀態判定)與 `getTagFolder`(收斂步驟與刪除階段於 `funRemove` 之前之判定,R-09、R-11)皆取用之;補掃(`coreRetake`)開始時重新列舉 1 次並取代之.故列舉成功者一輪至多 2 次,不隨主鍵數增加.
   - 本輪自己寫入(`addTagRemove`)或刪除(`releaseTagCore`)tag 成功後同步增刪該集合,使其後之判定不把自己剛寫者當成他鍵之 tag.
   - 刪除 tag 之前另以 `getRealName(fp)`(`fs.realpathSync.native` 之末段,只查該檔)確認實際檔名,不重新列舉(R-04 9).
   - 列舉之後由他行程改變者,以判定當下路徑上有無檔案為先:檔案已消失者為 `'none'`;檔案才出現而名稱不在集合內者不當成自己之 tag(`'other'`;內容帶他來源之識別者為 `'foreign'`),該項該輪失敗,下一輪重新列舉後照常處理.
2. 不用 wsemi 之列舉函數(`fsTreeFolder`、`fsGetFilesInFolder` 等):其依設計拒收本身為連結之根資料夾.日後改用者第 2 參數須為設定物件並明寫層數意圖(未給 `levelLimit` 即窮舉全部層級).
3. 刪除 tag 皆平放於 `fdTagRemove` 下(`addTagCore` 以 `${fdTag}/${fn}` 寫入),只需第 1 層;不得改為窮舉.第 1 層之子資料夾名由 `getTagInfo` 判為無 tag 而略過.
4. tag 以 `fsWriteTextAtomic` 寫入(R-12)後,第 1 層可能出現中途結束殘留之暫存檔(`<主鍵>.<pid>-<時間戳 base36>-<隨機碼>.tmp`),列舉會帶入其檔名;其處理依 R-12.
5. 補掃時無法列舉:記一則無主鍵之 `proc-coreRetake` 之 error 事件,主階段之結果不變,照常發出 `end`;刪除階段無法列舉之處置依 R-09.

**why**:兩處各用不同之列舉函數時,連結之處置不一致——寫 tag 與 `getTagState` 跟進連結、補掃拒收,到期之 tag 永不釋放而每輪報錯(實測).系統原訊息帶完整路徑.已有 tag 之主鍵各自重新列舉者,列舉次數隨筆數增加,且第 1 次成功後任一次失敗即使該項失敗(實測).

**站點全集**(盤點指令:Grep `readTagNames\(|readdirSync|(fsTreeFolder|fsGet(Files|Folders)\w*InFolder)(WithHash)?(Core)?\s*\(` 於 `src/WDataScheduler.mjs`;2026-12-28 實跑命中 4 列)
- `readTagNames(` 呼叫 2 站(`getTagNames`、補掃),另註解 1 列(已停用之變更 tag 掃描);`fs.readdirSync` 1 處(`readTagNames` 內);wsemi 列舉函數 0 站
- `getTagNames()` 呼叫 2 站(`getTagInfo`、`getTagFolder`);`namesTag` 設值 2 站(`getTagNames`、補掃開始時)、增 1 站(`addTagRemove`)、刪 1 站(`releaseTagCore`)

**判準**:`test/unit-tagLink.test.mjs`、`test/unit-retakeLevel.test.mjs`、`test/unit-delPrecheck.test.mjs`、`test/unit-tagCase.test.mjs` 全綠;植入「補掃改回 wsemi 列舉函數／改為窮舉／失敗時拋原錯誤或不帶 `code`／失敗時回空陣列／每次判定各自列舉／寫入或刪除後不更新集合／補掃不重新列舉」皆須轉紅.

**測試對照**:`test/unit-tagLink.test.mjs`——三個資料夾各為連結之新增、刪除、到期釋放三輪、連結目標之其他內容不變、連結目標於輪內被移走;`test/unit-retakeLevel.test.mjs`——補掃期間 `readdirSync` 只讀 `fdTagRemove` 本身而不讀其子夾(行為層無法分辨第 1 層與窮舉,以呼叫路徑為可觀察量);`test/unit-delPrecheck.test.mjs`——已有 tag 之刪除項其列舉次數不隨筆數增加、本輪寫入後之判定、刪除階段之列舉後才由他處放入之到期 tag 於同一輪釋放;`test/unit-tagCase.test.mjs`——本輪刪除 tag 後,只差大小寫之他鍵於同一輪寫入者不被當成自己之 tag;`test/unit-converge.test.mjs`——待刪中之項目數增加時之列舉次數.

## R-04 刪除 tag 之處置

**規則**
1. `src/WDataScheduler.mjs` `coreRetake` 之 `pmSeries(namesRemove, …)` 回呼逐 tag `try`／`catch`,回呼不得向 `pmSeries` 拋錯(`pmSeries` 遇 reject 即停).
2. 失敗(內容不可解析、時間缺漏或無效、讀取或刪除失敗等任何拋錯):`reportErr({ event: eventNameProcCoreRetake, [keyId]: name, from: 'debounce' }, err)`(R-05),續下一個 tag.
3. 補掃時 tag 以 wsemi `fsReadJson` 讀取(檔首可有 1 個 BOM;只在狀態判定 `getTagInfo` 讀 1 次,`checkTagCore` 沿用其結果),以 `chkFsResult` 檢查:不可解析者拋固定訊息 `invalid json in tag file`,讀取失敗者拋 `failed to read tag file`(系統錯誤碼設於 `code`);皆不帶檔案內容與路徑.`time` 須通過 `istimeTZ`(`wsemi/src/istimeTZ.mjs`;`YYYY-MM-DDTHH:mm:ss` 加 `Z` 或 `±HH:mm`,即 `addTagCore` 以 `now2str` 所寫之格式),不合即拋固定訊息 `invalid time in tag file`(不帶內容),此檢查須先於 `timeTZ2ms` 換算(後者另收帶毫秒之時間,非 tag 之格式);只在比時間之路徑檢查(`checkTime`),`checkTagRemove(…, { checkTime: false })` 只看檔案存在.不得讓無法判讀之時間比成永不超時而靜默保留.
4. 補掃失敗之 tag 檔**保留原狀**:不刪除、不改寫、不隔離,不移除觸發任務(`otkSrc`);每輪重新回報(無法判讀時不執行刪除,並提示).滿足條件(規則 8)而釋放時**先移除觸發任務、後刪除 tag**(觸發任務已不在者只刪除 tag,刪除失敗時亦不寫入觸發任務):移除紀錄失敗(寫檔拋錯)時 tag 尚未動;刪除 tag 失敗時以先前讀得之值 `otkSrc.set(name, hashSrc)` 還原觸發任務再拋出(還原亦失敗者拋出還原之錯誤);成功時事件序列為 `release-tag`、`done`.
   - **釋放之事件依 `releaseTagRemove` 之回傳值發出**(`releaseTagReport`;補掃、收斂步驟、新增階段共用):有刪除 tag 者發 `release-tag`(補掃另發 `done`);判定之後該位置才被改為他鍵或他來源之 tag、或已消失者未刪除任何檔,改發 `warn` 事件(同主鍵與事件名,`msg` 為固定文字 `tag file changed or disappeared after it was checked, not released`),補掃不發 `done`.此時觸發任務不還原(該主鍵已滿容許時間而兩份數據皆無);新增與收斂之紀錄已寫妥,結果不變.取消待刪(R-11 4)與刪除階段之回復不發此 `warn`:前者只在有刪除時登記事件,後者不發釋放事件.
5. 取消待刪(待刪之項目再次出現於最新數據,於取得最新數據後隨即刪除其 tag,R-11 4;其時刪除失敗者於補齊紀錄或 `funAdd` 成功後再刪 1 次):`releaseTagCore` **不以內容可讀為條件**:狀態判定時讀取內容只為分辨來源(R-13 5),內容無法判讀或讀取失敗者視為自己之 tag,照樣直接刪除(釋放即取消待刪);刪除結果以 `chkFsResult(r, 'failed to delete tag file')` 判定(固定訊息,系統錯誤碼設於 `code`);刪除失敗依 R-03(固定訊息 `failed to update task state`、error 事件 `msg` 為 `failed to delete tag file`),tag 保留、下輪重試.
6. JSDoc(`opt.timeToleranceRemove`)與 README〈Breaking changes〉須載明處置、時間格式與復原方式(改寫為 `{"time":"2000-01-01T00:00:00Z","hash":""}` 使待刪執行;刪除檔只使等候重新起算:兩份數據皆無該筆者,下一輪由收斂步驟以現在時間另寫 tag,R-11).
7. 釋放(`releaseTagCore`)之刪檔經 wsemi `fsDeleteFileSafe(fp, { retries: 1 })`(占用類錯誤有界重試,同步阻塞合計約 50 毫秒),不再直接 `fsDeleteFile`;結果一律 `chkFsResult` 檢查.`checkTagCore`／`releaseTagCore` 僅對 `getTagState(...) === 'own'` 之 tag 動作(R-09).
8. 補掃之釋放條件為 tag 為自己者(非他來源所寫,R-13 5)∧ 非本輪寫入 ∧ tag 於本輪起始時刻已到期(R-08 2)∧ 完整任務已不存在 ∧ **主鍵不在本輪最新數據**(`keysNew`)∧(觸發任務在 ∨ 觸發任務已不在而可確知兩份數據皆無該主鍵).
   - **來源仍有之項目,不論何種原因皆不得於補掃移除其觸發任務**.`keysNew` 於 `funGetNew` 回傳陣列後、呼叫其後之使用端函數前即取得(字串形式);**未取得最新數據之輪一律不釋放**:`keysNew` 之初值為 `null`,只在 `funGetNew` 回傳非空陣列時設值;任一筆讀不到有效主鍵或主鍵重複者為 `null`(`getKeys` 以比對所用之 `ltdtDiffByKey` 檢測,與比對之判定一致),比對不接受該次數據者改回 `null`.`null` 即無從得知來源仍有哪些項目,該輪不移除任何觸發任務,亦不釋放任何待刪項目;最新數據本身可用而只是既有數據失敗或被比對拒收者,再現項目之 tag 已於取既有數據之前刪除(R-11 4).
   - 觸發任務已不在之 tag(`100`)只在比對成功之輪(`keysData` 有值)且兩份數據皆無該主鍵時刪除;檔名為原子寫入之暫存檔樣式者不刪除(R-12).
   - 補掃不補寫 tag、不補寫紀錄,該類處置在收斂步驟(R-11 3).
9. **回報已釋放者必為自己刪除該檔**(2027-01-01,so2061):`releaseTagCore` 於狀態判定(`'own'`)之後、刪除之前,以 `getRealName(fp)` 取該路徑之實際檔名,與主鍵逐字不同或取不到者不刪;`fsDeleteFileSafe` 之結果為 `absent`(刪除當下已不存在)者未刪除任何檔.三者皆回 `false`,事件依規則 4.狀態判定所用之檔名集合為本輪稍早列舉者(R-02 1),其後該檔改名為只差大小寫之他鍵時,不分大小寫之檔案系統上路徑仍存在而集合仍含舊名,只憑該判定會刪掉他鍵之 tag.
   - **已知限制**:最後一次狀態判定與刪除之間(同步執行,無等待)他行程把該檔換成他來源之 tag 而檔名不變者,無從得知而仍會刪除;寫入 tag 前之判定(`chkTagWritable`)仍只用本輪列舉之集合.檔案系統沒有「內容相符才刪除」之操作,不追求完全消除.

**why**:任一 tag 檔不可解析使補掃中止,其後之 tag 每輪都不處理(排程第 709 項,實測);壞 tag 之項目再次出現時釋放失敗而每輪列 `failed`;時間缺漏或無效之 tag(`dayjs(undefined)` 為現在、無效日期之差為 `NaN`)永不超時且無提示(皆實測).

**站點全集**(盤點指令:Grep `pmSeries\(namesRemove|JSON\.parse|fsReadJson\(|releaseTagRemove\(|checkTagRemove\(` 於 `src/`)
- `coreRetake` 之逐 tag 回呼:1 站,已套
- `fsReadJson` 僅 `getTagInfo` 1 站(狀態判定),其結果供分辨來源,並由 `checkTagCore` 之比時間路徑檢查(其後接時間格式檢查,由補掃之 `try` 接住);`JSON.parse` 0 站
- 刪除 tag 檔只有 `releaseTagCore` 內之 `fsDeleteFileSafe(` 1 站,其前為 `getTagState(`、`getRealName(`,其後檢查 `chkFsResult(`、`r.absent`,已套(規則 9;盤點指令:Grep `fsDeleteFileSafe\(|getRealName|\.absent` 於 `src/`,2027-01-01 實跑)
- `releaseTagRemove` 呼叫 3 站(取消待刪〔`releaseReturned`,R-11〕、刪除階段移除完整任務失敗時回復本次新建之 tag〔R-11〕、`releaseTagReport` 內),`releaseTagReport` 呼叫 3 站(收斂步驟補齊紀錄後〔R-11〕、新增路徑、補掃),皆不以內容可讀為條件
- `checkTagRemove` 呼叫 2 站:新增路徑以 `checkTime: false`,補掃以 `checkTime: true`;刪除階段改以 `getTagState` 判定(R-09、R-11),不再呼叫(盤點於 2026-12-30 實跑,不計註解:`pmSeries(namesRemove` 1、`JSON.parse` 0、`fsReadJson(` 1、`releaseTagRemove(` 3、`releaseTagReport(` 3、`checkTagRemove(` 2)

**判準**:`test/unit-retakeBadTag.test.mjs`、`test/unit-tagRead.test.mjs`、`test/unit-releaseTag.test.mjs` 全綠(補掃之順序與還原另見 R-08 判準;釋放之重試預算見 `test/unit-tagAtomic.test.mjs`;釋放之結果見 `test/unit-tagReplaced.test.mjs`);植入「任一釋放處不看釋放之結果／拿掉逐 tag 接住／靜默吞掉／事件名或主鍵欄位錯／刪除壞 tag／內容無法判讀者不釋放／忽略刪除錯誤／不刪／不檢查時間／只查字串或可換算為時刻／訊息帶內容或路徑／兩則讀取訊息互換／不收 BOM／檢查移到只看存在之路徑／不略過最新數據仍有之主鍵／主鍵讀不全者仍釋放／未取得最新數據、最新數據為空或比對不接受者仍釋放／主鍵不取字串形式／觸發任務已不在者不刪 tag、未確知即刪、刪除失敗時寫入觸發任務／刪除暫存檔」皆須轉紅(「不略過最新數據仍有之主鍵」起各項見 `test/unit-converge.test.mjs` 與 `test/unit-retakeOrder.test.mjs`).

**測試對照**:`test/unit-retakeBadTag.test.mjs`——壞 tag 於前中後(截斷、非 JSON、空檔)兩輪、時間缺漏或無效 11 種與 `Z` 時區、本套件所寫之 tag、自訂 `keyId` 與事件名、讀取失敗、監聽函數拋錯;`test/unit-tagRead.test.mjs`——BOM(1 個、2 個)、不可解析、讀取失敗、帶毫秒與不存在之日期、容許時間之邊界;`test/unit-releaseTag.test.mjs`——六種內容再次出現即刪除(不以內容可讀為條件)、`funAdd` 失敗者 tag 仍已刪除而觸發任務保留、刪除失敗與下輪成功;`test/unit-tagReplaced.test.mjs`——三個釋放處 × 判定後改為他來源之 tag、已消失:事件、紀錄與其後之輪,照常釋放者為對照;三個釋放處 × 最後一次狀態判定後消失、刪除當下消失、最後一次狀態判定後改名、列舉後改名(只差大小寫;後二者限不分大小寫之檔案系統);釋放 30 筆與 1 筆之列舉次數皆為 2,實際檔名每筆查 1 次.

## R-09 刪除 tag 之檔名檢查

**規則**
1. `addTagCore`、`checkTagCore`、`releaseTagCore` 一律以 `getFpTag(fdTag, fn)` 組 tag 檔路徑:`isFileName(fn, { win32Strict: true })`(wsemi,不傳 `opt.platform`,依執行平台;`win32Strict` 使 Windows 另拒保留裝置名〔含加副檔名者〕與尾端為點或空白者:wsemi 1.9.128 起不寫出此類檔名,不先擋下則刪除之 tag 每輪寫不出、該項之刪除永不釋放)且 `isPathInside(fdTag, fp)`(wsemi;2027-01-01 起 `fdTag` 已為絕對路徑〔R-10 7〕,檔名通過 `isFileName` 者必在其內,此為第二道防線而沒有已知之輸入可達,原可達者為只給磁碟代號之資料夾);不合拋固定訊息 `invalid key value for tag file`(不帶主鍵值),呼叫端不讀、不寫、不刪任何 tag 檔.逐項處理與收斂步驟先以 `isUseTag` 分流(規則 2),不走到此拋錯;走到者為補掃所列舉之不合檔名(規則 4),以及判定之後主鍵與資料夾之關係改變者.
2. `timeToleranceRemove > 0` 時,主鍵值可否作為 tag 檔名以 `isUseTag(id)`(`timeToleranceRemove > 0` 且 `isTagKey`)判定:
   - **不可作為檔名者無從等待,其任務狀態一律依未啟用刪除防抖者處理**(R-11 之未啟用表),只此類主鍵不等待,其餘照常:新增與變更階段照寫前置註記與兩紀錄,該項列 `success`,不查 tag;刪除階段不判定 tag,`funRemove` 成功後先移除觸發任務、後移除完整任務,當輪即完成,失敗之處置亦同未啟用者;收斂步驟依未啟用表處置,故較早版本或 `timeToleranceRemove` 為 0 之時期所留之紀錄,兩份數據皆無者於首輪移除.
   - 移除觸發任務而未等待者發 1 則 `warn` 事件(`warnNoWait`;刪除階段 `event` 為 `eventNameProcRemoveCallfunRemove`,收斂步驟為 `eventNameProcRetakeRemove` 而帶 `from`):`msg` 為固定文字 `key value can not be used as a tag file name, removed without waiting`.未啟用者不發;新增與變更階段不發(沒有等待可言);無觸發任務可移除之收斂不發.
   - 只差大小寫之他鍵 tag、他來源之 tag 與 tag 資料夾無法列舉者不屬此類:主鍵本身可作為檔名,依規則 8 與下點列 `failed` 而不移除.
   - 刪除階段對可作為檔名者(`isUseTag`)判定兩次.`funRemove` 之前先看 tag 資料夾可否列舉(`getTagFolder`),再以 `chkTagWritable` 判定;資料夾無法列舉或已消失者(不論該主鍵有無 tag)與為 `'other'`、`'foreign'` 者該項列 `failed`,**不呼叫 `funRemove`**;可否列舉**每輪只列舉一次**(`once`;檔名或錯誤以回傳值保存,各刪除項與收斂步驟共用),不得隨項數重複列舉.`funRemove` 之後:以 `chkTagWritable` 對同一主鍵(呼叫前之值)再判一次(其內先經 `getFpTag`;使用端函數執行期間 tag 資料夾可能改變),不合者該項列 `failed` 而不更新任務狀態.
3. 變更(modify)階段不用 tag,不檢查;`timeToleranceRemove <= 0` 不檢查.紀錄與 tag 一律以呼叫使用端函數前之主鍵讀寫,`funAdd` 等改動該筆之主鍵者不影響判定(R-03 9).
   - 主鍵過長(`ENAMETOOLONG`)不在 `isFileName` 之判定內,仍依 R-14 5.
4. 補掃遇不合之檔名:依 R-04 記 error 事件(同固定訊息)、保留該檔、續下一個.
5. 檢查之值即使用之值:core 函數對所收之 `fn` 判定並以同一值組路徑;不得改為只在迴圈開頭判定一次.
6. 本套件不自寫路徑或檔名之判定(不以字串前綴、正則判斷),一律用 wsemi 之 `isFileName`、`isPathInside`.
7. **tag 之有無以資料夾內實際檔名與主鍵逐字相等為準**(`getTagState(fdTag, fn)` → `'none'`／`'own'`／`'other'`／`'foreign'`,由 `getTagInfo` 判定):內容帶他來源之識別者先判為 `'foreign'`(R-13 5);其餘路徑上有檔案(`fsGetEntryKind` 為 `'file'`;狀態讀不到者拋錯,名稱過長者為 `'none'`,R-14)且已列舉之實際檔名(`getTagNames()`)含 `String(fn)` 逐字相同者為 `'own'`(數字主鍵取其字串形式,否則自己之 tag 被判為他鍵);路徑上有檔案而實際檔名不含 `fn`(不分大小寫之檔案系統〔Windows〕上以只差大小寫之他鍵 tag 解析到同一檔)為 `'other'`;無檔案為 `'none'`.區分大小寫之檔案系統上路徑存在即檔名逐字相同,行為不變(本機為 Windows,該側僅以推理驗證,未實跑).
8. `'other'` 與 `'foreign'` 之處置相同,只有訊息不同(`'foreign'` 為 `tag file of this key belongs to another source`;並另依 R-13 5 每輪發 1 筆 warn):`checkTagCore`／`releaseTagCore` 不動作(視同無自己之 tag,不刪、不據其內容處置);新增階段因此視為「無自己之 tag」(不刪他鍵 tag);刪除階段該項列 `failed`(`failed to update task state`),error 事件 `msg` 為固定詞彙 `tag file of another key differs only by letter case`(不帶主鍵值),**不呼叫 `funRemove`、不覆寫他鍵 tag**;收斂步驟(R-11 4)須寫 tag 者於此時不處理,該他鍵 tag 排除後才處理(不須寫 tag 者照常);補掃之列舉名稱為實際檔名,必為逐字相同,不誤刪.
9. 刪除階段之 `'other'` 須於 `funRemove` 之前判得:若使用端函數已成功而該項失敗,該筆其後自使用端數據消失而不再比對出差異,觸發任務永遠留著.先判定者使用端數據仍列該筆,每輪重試並回報,排除他鍵 tag 後即收斂.tag 資料夾無法列舉或已消失者同理:只判 `getTagState` 時,無 tag 之主鍵不經列舉即得 `'none'`,`funRemove` 成功後寫 tag 才失敗.該次判定之後才出現之他鍵 tag、才無法使用之 tag 資料夾者,`funRemove` 已成功而該項列 `failed`,其後由收斂步驟處理(R-11 4;他鍵 tag 者於排除後).使用端不宜讓兩主鍵只差大小寫(README 已載明).

**why**:主鍵值原樣組入路徑,跳出 tag 資料夾之值使寫入與刪除落在資料夾外;Windows 上含 `:` 之值寫成他檔之資料流而照列成功;其餘 Windows 不允許之字元使寫檔以系統錯誤失敗.規則 2 之不等待:列為 `failed` 而不更新紀錄者,`funRemove` 已成功,其後兩份數據皆無該筆而收斂步驟又略過此類主鍵,變更階段或 `timeToleranceRemove` 為 0 之時期所寫之紀錄永久殘留,觸發端收不到移除且無任何提示(實測).

**站點全集**(盤點指令:Grep `getFpTag\(|\$\{fdTag\}/` 於 `src/`)
- `getFpTag` 呼叫 5 站:`isTagKey` 1、`getTagInfo` 1(刪除階段之判定、`checkTagCore`／`releaseTagCore` 之守門與收斂步驟皆經它)、`addTagCore`、`checkTagCore`、`releaseTagCore` 3
- `isTagKey` 呼叫 1 站(`isUseTag` 內);`isUseTag` 呼叫 3 站(收斂步驟、刪除階段、新增階段釋放 tag 之前);`warnNoWait` 呼叫 2 站(收斂步驟、刪除階段),各緊接於未等待之 `otkSrc.remove` 之後;`timeToleranceRemove` 之其餘比較皆與單一主鍵無關(選項、資料夾、整輪之 tag 列舉、取消待刪、補掃)
- tag 狀態之判定只在 `getTagInfo` 1 處;呼叫者為 `checkTagCore` 1(另取其讀得之內容)與 `getTagState` 1.`getTagState` 呼叫 3 站:`releaseTagCore` 之守門 1、`chkTagWritable` 1、收斂步驟 1.`chkTagWritable` 呼叫 2 站:刪除階段 `funRemove` 前後各 1
- `${fdTag}/` 組路徑僅 `getFpTag` 內 1 處
- `getTagFolder` 定義 1、呼叫 2 站(收斂步驟、刪除階段 `funRemove` 之前)
- 盤點於 2026-12-30 實跑(`getFpTag\(|\$\{fdTag\}/` 於 `src/`):命中 6 列＝`getFpTag` 之組路徑 1(含 `${fdTag}/`)＋呼叫 5;另 `getTagInfo\(` 2 列、`getTagState\(` 3 列、`chkTagWritable\(` 2 列、`getTagFolder\(` 2 列,皆為呼叫(定義為 `let 名稱 = (` 不在內)

**判準**:`test/unit-noWait.test.mjs`、`test/unit-tagName.test.mjs`、`test/unit-tagCase.test.mjs`(8 案,其中 5 案以執行期探測〔`fs.existsSync` 以另一大小寫寫法能否找到剛建之檔〕限不分大小寫之檔案系統)、`test/unit-delPrecheck.test.mjs`(18 案,其中 2 案同此限制)全綠;植入「拿掉 `funRemove` 之前或之後任一次判定／拿掉可否列舉之判定／每一主鍵各列舉一次／列舉失敗者逐筆重試／可否列舉之判定亦攔不可作為檔名之主鍵／不可作為檔名之主鍵於任一階段或收斂步驟改回失敗、略過或不寫紀錄／任一站不發或未啟用時亦發不等待之 `warn`／主鍵不取字串形式／拿掉 `isFileName` 或其 `win32Strict`／平台判斷反轉或固定／任一 core 改回直接組路徑／拿掉任一事前判定／判定、紀錄或 tag 任一處改由函數執行後之物件讀主鍵／不分是否啟用防抖皆檢查／訊息帶主鍵值」皆須轉紅.

**測試對照**:`test/unit-noWait.test.mjs`——不可作為檔名之主鍵(`a/b`、`..`,Windows 另有保留名、尾端句點與冒號)與未啟用防抖者逐項相同(只多 `warn`)、三階段、較早留下之各種紀錄、容許時間 1 毫秒、`timeToleranceRemove` 由 0 改為大於 0 再改回、寫檔失敗之處置、只差大小寫者不屬此類;`test/unit-tagName.test.mjs`——注入平台(暫換 `process.platform`)之表列(各平台不合、僅 Windows 不合、合法含數字)× 刪除與新增、NTFS 資料流寫法之既有檔不刪、未啟用防抖與變更不檢查、使用端函數改主鍵(改為可用與不可用之值,仍處理呼叫前之主鍵)、主鍵值第 n 次讀取起改指資料夾外、補掃之列舉追加不合名稱、只給磁碟代號之 tag 資料夾(為該磁碟之目前資料夾,照常等待與釋放);`test/unit-releaseTag.test.mjs`——刪除失敗之固定訊息與 `code`;`test/unit-tagCase.test.mjs`——刪除階段之他鍵 tag 衝突(固定訊息不含主鍵值、他鍵 tag 不被覆寫或刪除)、新增階段視為無自己之 tag、收斂步驟與補掃之名稱判定,各以同大小寫之對照案釘住不變(4 案限不分大小寫之檔案系統);`test/unit-delPrecheck.test.mjs`——他鍵 tag、無法列舉(有 tag 與無 tag)、資料夾於建構後消失時不呼叫 `funRemove` 及其後收斂、多筆刪除之列舉次數(成功與失敗)、`funRemove` 執行中才出現之他鍵 tag、不可作為檔名之主鍵仍呼叫、未啟用防抖、數字主鍵.
