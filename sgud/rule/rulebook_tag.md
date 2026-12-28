# 規則帳本:tag 資料夾與 tag 檔

本檔為 `rulebook.md` 之分冊(2026-12-26 起,只搬移),總說明與〈分冊索引〉見該檔.內文之「本檔」「上節」「下表」等為拆分前之說法,所引之條號與節依〈分冊索引〉找到所在之檔.

## R-02 tag 資料夾之列舉

**規則**
1. `fdTagRemove` 之列舉一律經 `readTagNames(fdTag)`:`fs.readdirSync` 取第 1 層之實際檔名,跟進連結(`fdTagRemove` 可為連到資料夾之連結);失敗時以 `chkFsResult({ error }, 'failed to read tag folder')` 拋固定訊息(系統錯誤碼設於 `code`,不帶路徑).**一輪內共用已列舉之結果**:`getTagNames()` 於尚無結果時才列舉並保存於 `namesTag`(實際檔名之集合;失敗者拋固定訊息而不保存),`getTagInfo`(tag 狀態判定)與 `getTagFolder`(收斂步驟與刪除階段於 `funRemove` 之前之判定,R-09、R-11)皆取用之;補掃(`coreRetake`)開始時重新列舉 1 次並取代之.故列舉成功者一輪至多 2 次,不隨主鍵數增加.
   - 本輪自己寫入(`addTagRemove`)或刪除(`releaseTagCore`)tag 成功後同步增刪該集合,使其後之判定不把自己剛寫者當成他鍵之 tag.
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
4. 補掃失敗之 tag 檔**保留原狀**:不刪除、不改寫、不隔離,不移除觸發任務(`otkSrc`);每輪重新回報(無法判讀時不執行刪除,並提示).滿足條件(規則 8)而釋放時**先移除觸發任務、後刪除 tag**(觸發任務已不在者只刪除 tag,刪除失敗時亦不寫入觸發任務):移除紀錄失敗(寫檔拋錯)時 tag 尚未動;刪除 tag 失敗時以先前讀得之值 `otkSrc.set(name, hashSrc)` 還原觸發任務再拋出(還原亦失敗者拋出還原之錯誤);成功時事件序列仍為 `release-tag`、`done`.
5. 取消待刪(待刪之項目再次出現於最新數據,於取得最新數據後隨即刪除其 tag,R-11 4;其時刪除失敗者於補齊紀錄或 `funAdd` 成功後再刪 1 次):`releaseTagCore` **不以內容可讀為條件**:狀態判定時讀取內容只為分辨來源(R-13 5),內容無法判讀或讀取失敗者視為自己之 tag,照樣直接刪除(釋放即取消待刪);刪除結果以 `chkFsResult(r, 'failed to delete tag file')` 判定(固定訊息,系統錯誤碼設於 `code`);刪除失敗依 R-03(固定訊息 `failed to update task state`、error 事件 `msg` 為 `failed to delete tag file`),tag 保留、下輪重試.
6. JSDoc(`opt.timeToleranceRemove`)與 README〈Breaking changes〉須載明處置、時間格式與復原方式(改寫為 `{"time":"2000-01-01T00:00:00Z","hash":""}` 使待刪執行;刪除檔只使等候重新起算:兩份數據皆無該筆者,下一輪由收斂步驟以現在時間另寫 tag,R-11).
7. 釋放(`releaseTagCore`)之刪檔經 wsemi `fsDeleteFileSafe(fp, { retries: 1 })`(占用類錯誤有界重試,同步阻塞合計約 50 毫秒),不再直接 `fsDeleteFile`;結果一律 `chkFsResult` 檢查.`checkTagCore`／`releaseTagCore` 僅對 `getTagState(...) === 'own'` 之 tag 動作(R-09).
8. 補掃之釋放條件為 tag 為自己者(非他來源所寫,R-13 5)∧ 非本輪寫入 ∧ tag 於本輪起始時刻已到期(R-08 2)∧ 完整任務已不存在 ∧ **主鍵不在本輪最新數據**(`keysNew`)∧(觸發任務在 ∨ 觸發任務已不在而可確知兩份數據皆無該主鍵).
   - **來源仍有之項目,不論何種原因皆不得於補掃移除其觸發任務**.`keysNew` 於 `funGetNew` 回傳陣列後、呼叫其後之使用端函數前即取得(字串形式);**未取得最新數據之輪一律不釋放**:`keysNew` 之初值為 `null`,只在 `funGetNew` 回傳非空陣列時設值;任一筆讀不到有效主鍵或主鍵重複者為 `null`(`getKeys` 以比對所用之 `ltdtDiffByKey` 檢測,與比對之判定一致),比對不接受該次數據者改回 `null`.`null` 即無從得知來源仍有哪些項目,該輪不移除任何觸發任務,亦不釋放任何待刪項目;最新數據本身可用而只是既有數據失敗或被比對拒收者,再現項目之 tag 已於取既有數據之前刪除(R-11 4).
   - 觸發任務已不在之 tag(`100`)只在比對成功之輪(`keysData` 有值)且兩份數據皆無該主鍵時刪除;檔名為原子寫入之暫存檔樣式者不刪除(R-12).
   - 補掃不補寫 tag、不補寫紀錄,該類處置在收斂步驟(R-11 3).

**why**:任一 tag 檔不可解析使補掃中止,其後之 tag 每輪都不處理(排程第 709 項,實測);壞 tag 之項目再次出現時釋放失敗而每輪列 `failed`;時間缺漏或無效之 tag(`dayjs(undefined)` 為現在、無效日期之差為 `NaN`)永不超時且無提示(皆實測).

**站點全集**(盤點指令:Grep `pmSeries\(namesRemove|JSON\.parse|fsReadJson\(|releaseTagRemove\(|checkTagRemove\(` 於 `src/`)
- `coreRetake` 之逐 tag 回呼:1 站,已套
- `fsReadJson` 僅 `getTagInfo` 1 站(狀態判定),其結果供分辨來源,並由 `checkTagCore` 之比時間路徑檢查(其後接時間格式檢查,由補掃之 `try` 接住);`JSON.parse` 0 站
- `releaseTagRemove` 呼叫 5 站(取消待刪〔`releaseReturned`,R-11〕、收斂步驟補齊紀錄後〔R-11〕、刪除階段移除完整任務失敗時回復本次新建之 tag〔R-11〕、新增路徑、補掃),皆不以內容可讀為條件
- `checkTagRemove` 呼叫 2 站:新增路徑以 `checkTime: false`,補掃以 `checkTime: true`;刪除階段改以 `getTagState` 判定(R-09、R-11),不再呼叫(盤點於 2026-12-28 實跑:`pmSeries(namesRemove` 1、`JSON.parse` 0、`fsReadJson(` 1、`releaseTagRemove(` 5、`checkTagRemove(` 2)

**判準**:`test/unit-retakeBadTag.test.mjs`、`test/unit-tagRead.test.mjs`、`test/unit-releaseTag.test.mjs` 全綠(補掃之順序與還原另見 R-08 判準;釋放之重試預算見 `test/unit-tagAtomic.test.mjs`);植入「拿掉逐 tag 接住／靜默吞掉／事件名或主鍵欄位錯／刪除壞 tag／內容無法判讀者不釋放／忽略刪除錯誤／不刪／不檢查時間／只查字串或可換算為時刻／訊息帶內容或路徑／兩則讀取訊息互換／不收 BOM／檢查移到只看存在之路徑／不略過最新數據仍有之主鍵／主鍵讀不全者仍釋放／未取得最新數據、最新數據為空或比對不接受者仍釋放／主鍵不取字串形式／觸發任務已不在者不刪 tag、未確知即刪、刪除失敗時寫入觸發任務／刪除暫存檔」皆須轉紅(「不略過最新數據仍有之主鍵」起各項見 `test/unit-converge.test.mjs` 與 `test/unit-retakeOrder.test.mjs`).

**測試對照**:`test/unit-retakeBadTag.test.mjs`——壞 tag 於前中後(截斷、非 JSON、空檔)兩輪、時間缺漏或無效 11 種與 `Z` 時區、本套件所寫之 tag、自訂 `keyId` 與事件名、讀取失敗、監聽函數拋錯;`test/unit-tagRead.test.mjs`——BOM(1 個、2 個)、不可解析、讀取失敗、帶毫秒與不存在之日期、容許時間之邊界;`test/unit-releaseTag.test.mjs`——六種內容再次出現即刪除(不以內容可讀為條件)、`funAdd` 失敗者 tag 仍已刪除而觸發任務保留、刪除失敗與下輪成功.

## R-09 刪除 tag 之檔名檢查

**規則**
1. `addTagCore`、`checkTagCore`、`releaseTagCore` 一律以 `getFpTag(fdTag, fn)` 組 tag 檔路徑:`isFileName(fn, { win32Strict: true })`(wsemi,不傳 `opt.platform`,依執行平台;`win32Strict` 使 Windows 另拒保留裝置名〔含加副檔名者〕與尾端為點或空白者:wsemi 1.9.128 起不寫出此類檔名,不先擋下則刪除之 tag 每輪寫不出、該項之刪除永不釋放)且 `isPathInside(fdTag, fp)`(wsemi);不合拋固定訊息 `invalid key value for tag file`(不帶主鍵值),呼叫端不讀、不寫、不刪任何 tag 檔.
2. `timeToleranceRemove > 0` 時之判定時點:
   - 新增階段:於 `funAdd` 之後、更新任務狀態之前以 `getFpTag` 判定呼叫前之主鍵,不合者該項列 `failed`(R-03),**不更新任務狀態**;`funAdd` 改動該筆之主鍵者不影響判定(R-03 9);`funAdd` 照常呼叫.呼叫前之主鍵不合者(`isTagKey` 為否)亦不寫前置註記(R-11 1).紀錄與 tag 一律以呼叫前之主鍵讀寫.
   - 刪除階段判定兩次.`funRemove` 之前:主鍵值可組得 tag 檔路徑(`isTagKey`)者先看 tag 資料夾可否列舉(`getTagFolder`),再以 `chkTagWritable` 判定;資料夾無法列舉或已消失者(不論該主鍵有無 tag)與為 `'other'`、`'foreign'` 者該項列 `failed`,**不呼叫 `funRemove`**;可否列舉**每輪只列舉一次**(`once`;檔名或錯誤以回傳值保存,各刪除項與收斂步驟共用),不得隨項數重複列舉;主鍵值不可作為 tag 檔名者從未寫入紀錄,不會因此留下狀態,`funRemove` 照常呼叫.`funRemove` 之後:以 `chkTagWritable` 對同一主鍵(呼叫前之值)再判一次(其內先經 `getFpTag`;使用端函數執行期間 tag 資料夾可能改變),不合者該項列 `failed` 而不更新任務狀態.
3. 變更(modify)階段不用 tag,不檢查;`timeToleranceRemove <= 0` 不檢查.
4. 補掃遇不合之檔名:依 R-04 記 error 事件(同固定訊息)、保留該檔、續下一個.
5. 檢查之值即使用之值:core 函數對所收之 `fn` 判定並以同一值組路徑;不得改為只在迴圈開頭判定一次.
6. 本套件不自寫路徑或檔名之判定(不以字串前綴、正則判斷),一律用 wsemi 之 `isFileName`、`isPathInside`.
7. **tag 之有無以資料夾內實際檔名與主鍵逐字相等為準**(`getTagState(fdTag, fn)` → `'none'`／`'own'`／`'other'`／`'foreign'`,由 `getTagInfo` 判定):內容帶他來源之識別者先判為 `'foreign'`(R-13 5);其餘路徑上有檔案(`fsGetEntryKind` 為 `'file'`;狀態讀不到者拋錯,名稱過長者為 `'none'`,R-14)且已列舉之實際檔名(`getTagNames()`)含 `String(fn)` 逐字相同者為 `'own'`(數字主鍵取其字串形式,否則自己之 tag 被判為他鍵);路徑上有檔案而實際檔名不含 `fn`(不分大小寫之檔案系統〔Windows〕上以只差大小寫之他鍵 tag 解析到同一檔)為 `'other'`;無檔案為 `'none'`.區分大小寫之檔案系統上路徑存在即檔名逐字相同,行為不變(本機為 Windows,該側僅以推理驗證,未實跑).
8. `'other'` 與 `'foreign'` 之處置相同,只有訊息不同(`'foreign'` 為 `tag file of this key belongs to another source`;並另依 R-13 5 每輪發 1 筆 warn):`checkTagCore`／`releaseTagCore` 不動作(視同無自己之 tag,不刪、不據其內容處置);新增階段因此視為「無自己之 tag」(不刪他鍵 tag);刪除階段該項列 `failed`(`failed to update task state`),error 事件 `msg` 為固定詞彙 `tag file of another key differs only by letter case`(不帶主鍵值),**不呼叫 `funRemove`、不覆寫他鍵 tag**;收斂步驟(R-11 4)須寫 tag 者於此時不處理,該他鍵 tag 排除後才處理(不須寫 tag 者照常);補掃之列舉名稱為實際檔名,必為逐字相同,不誤刪.
9. 刪除階段之 `'other'` 須於 `funRemove` 之前判得:若使用端函數已成功而該項失敗,該筆其後自使用端數據消失而不再比對出差異,觸發任務永遠留著.先判定者使用端數據仍列該筆,每輪重試並回報,排除他鍵 tag 後即收斂.tag 資料夾無法列舉或已消失者同理:只判 `getTagState` 時,無 tag 之主鍵不經列舉即得 `'none'`,`funRemove` 成功後寫 tag 才失敗.該次判定之後才出現之他鍵 tag、才無法使用之 tag 資料夾者,`funRemove` 已成功而該項列 `failed`,其後由收斂步驟處理(R-11 4;他鍵 tag 者於排除後).使用端不宜讓兩主鍵只差大小寫(README 已載明).

**why**:主鍵值原樣組入路徑,跳出 tag 資料夾之值使寫入與刪除落在資料夾外;Windows 上含 `:` 之值寫成他檔之資料流而照列成功;其餘 Windows 不允許之字元使寫檔以系統錯誤失敗.

**站點全集**(盤點指令:Grep `getFpTag\(|\$\{fdTag\}/` 於 `src/`)
- `getFpTag` 呼叫 6 站:`isTagKey` 1(刪除階段 `funRemove` 之前、新增階段前置註記與收斂步驟之判定用,呼叫 3 站)、`getTagInfo` 1(刪除階段之判定、`checkTagCore`／`releaseTagCore` 之守門與收斂步驟皆經它)、`addTagCore`、`checkTagCore`、`releaseTagCore` 3,新增階段之判定 1
- tag 狀態之判定只在 `getTagInfo` 1 處;呼叫者為 `checkTagCore` 1(另取其讀得之內容)與 `getTagState` 1.`getTagState` 呼叫 3 站:`releaseTagCore` 之守門 1、`chkTagWritable` 1、收斂步驟 1.`chkTagWritable` 呼叫 2 站:刪除階段 `funRemove` 前後各 1
- `${fdTag}/` 組路徑僅 `getFpTag` 內 1 處
- `getTagFolder` 定義 1、呼叫 2 站(收斂步驟、刪除階段 `funRemove` 之前)
- 盤點於 2026-12-28 實跑(`getFpTag\(|\$\{fdTag\}/` 於 `src/`):命中 7 列＝`getFpTag` 之組路徑 1(含 `${fdTag}/`)＋呼叫 6;另 `getTagInfo\(` 2 列、`getTagState\(` 3 列、`chkTagWritable\(` 2 列、`getTagFolder\(` 2 列,皆為呼叫(定義為 `let 名稱 = (` 不在內)

**判準**:`test/unit-tagName.test.mjs`、`test/unit-tagCase.test.mjs`(8 案,其中 5 案以執行期探測〔`fs.existsSync` 以另一大小寫寫法能否找到剛建之檔〕限不分大小寫之檔案系統)、`test/unit-delPrecheck.test.mjs`(18 案,其中 2 案同此限制)全綠;植入「拿掉 `funRemove` 之前或之後任一次判定／拿掉可否列舉之判定／每一主鍵各列舉一次／列舉失敗者逐筆重試／可否列舉之判定亦攔不可作為檔名之主鍵／前次判定亦攔不可作為檔名之主鍵／主鍵不取字串形式／拿掉 `isFileName`、其 `win32Strict` 或 `isPathInside`／平台判斷反轉或固定／任一 core 改回直接組路徑／拿掉任一事前判定／判定、紀錄或 tag 任一處改由函數執行後之物件讀主鍵／不分是否啟用防抖皆檢查／訊息帶主鍵值」皆須轉紅.

**測試對照**:`test/unit-tagName.test.mjs`——注入平台(暫換 `process.platform`)之表列(各平台不合、僅 Windows 不合、合法含數字)× 刪除與新增、NTFS 資料流寫法之既有檔不刪、未啟用防抖與變更不檢查、使用端函數改主鍵(改為可用與不可用之值,仍處理呼叫前之主鍵)、主鍵值第 n 次讀取起改指資料夾外、補掃之列舉追加不合名稱、磁碟機相對路徑之 tag 資料夾(只有 `isPathInside` 抓得到);`test/unit-releaseTag.test.mjs`——刪除失敗之固定訊息與 `code`;`test/unit-tagCase.test.mjs`——刪除階段之他鍵 tag 衝突(固定訊息不含主鍵值、他鍵 tag 不被覆寫或刪除)、新增階段視為無自己之 tag、收斂步驟與補掃之名稱判定,各以同大小寫之對照案釘住不變(4 案限不分大小寫之檔案系統);`test/unit-delPrecheck.test.mjs`——他鍵 tag、無法列舉(有 tag 與無 tag)、資料夾於建構後消失時不呼叫 `funRemove` 及其後收斂、多筆刪除之列舉次數(成功與失敗)、`funRemove` 執行中才出現之他鍵 tag、不可作為檔名之主鍵仍呼叫、未啟用防抖、數字主鍵.

## R-12 tag 之原子寫入

**規則**
1. `addTagCore` 以 wsemi `fsWriteTextAtomic(fp, JSON.stringify({ time: now2str(), hash, idSrc }), { createParent: false })` 寫入,結果以 `chkFsResult(r, 'failed to write tag file')` 檢查(固定訊息,系統錯誤碼設於 `code`);檔名為主鍵,內容為 `{"time":"YYYY-MM-DDTHH:mm:ss±…","hash":"","idSrc":"<64 碼十六進位>"}`(三欄依此順序,無其他空白;`idSrc` 為來源識別,見 R-13 5,1.0.107 以前所寫者無此欄位).
2. 不另建父夾(`createParent: false`):父夾由建構期之 `prepTagFolder` 保證(R-10 5);父夾事後被移走時寫入失敗並報固定訊息,不在別處重建.
3. 寫入以同夾暫存檔 `<目標>.<pid>-<時間戳 base36>-<隨機碼 ≤4>.tmp` 再改名取代;中途結束可在 `fdTagRemove` 留下暫存檔,補掃(第 1 層列舉,R-02 4)對其:**處理失敗者**(名稱非合法主鍵或內容非 tag 格式而於逐 tag `try` 內拋錯)若檔名符合 `reTmpTagName = /\.\d+-[0-9a-z]+-[0-9a-z]{0,4}\.tmp$/` 則靜默略過、不逐輪回報(`return`,不刪除、不改寫該檔);不符者照 R-04 記 error.
4. **取捨**(已知,列 `state.md`):符合暫存檔樣式之**合法主鍵**(使用端之主鍵恰以 `.<數字>-<英數>-<≤4 英數>.tmp` 結尾)若其 tag 損毀,同樣不被回報;其 tag 正常者不受影響(判準只在失敗時生效,不跳過成功之項目).此取捨換得「中途結束之暫存檔不使補掃每輪報錯」.
5. 暫存檔不在逐項處理路徑被列舉或刪除;內容已寫完整而未改名之暫存檔,補掃亦不因其「觸發任務已不在」而刪除(R-04 8;代價:主鍵恰符合此樣式者,其觸發任務已不在之 tag 不會被刪除);不新增清理暫存檔之行為(殘留由使用端或維運處理,未列入規則).

**why**:修前以 `fsWriteFile` 就地覆寫 tag:寫到一半中斷留下截斷之 tag,補掃每輪回報無法解析且永不釋放(R-04),須人工介入;原子寫入使 tag 要嘛是舊內容要嘛是完整新內容.

**站點全集**(盤點指令:Grep `fsWriteTextAtomic|fsWriteFile|reTmpTagName|chkFsResult\(` 於 `src/WDataScheduler.mjs`;2026-12-28 實跑)
- `fsWriteTextAtomic` 呼叫 1 站(`addTagCore`;其餘命中為 `import` 1、JSDoc 1、註解 2);`fsWriteFile` 0 站(已不使用);`reTmpTagName` 命中 4 列＝註解 1、定義 1、補掃使用 2(釋放條件、失敗之略過);`chkFsResult(` 6 站(`prepTagFolder` 建立資料夾、列舉 tag 資料夾、取 tag 之狀態〔R-14〕、讀 tag、寫 tag、刪 tag)

**判準**:`test/unit-tagAtomic.test.mjs`(9 案)全綠;植入「改回就地寫入／`createParent: true`／內容或檔名改動／不檢查寫入結果／`reTmpTagName` 拿掉或放寬至非暫存檔名／靜默略過改為刪除該檔／釋放重試數放大(`retries: 1` 改為預設)」皆須轉紅.

**測試對照**:`test/unit-tagAtomic.test.mjs`——格式逐位元組、寫入中斷(暫換 `fs.writeFileSync` 於暫存檔寫半)不留截斷之 tag、父夾不存在不被建立、殘留暫存檔不逐輪回報且不被刪除、損毀之真 tag 仍回報、合法主鍵符合暫存檔樣式之處理、取捨之釘住案、釋放遇 `EBUSY` 重試 1 次內完成(兩次 `unlink`、< 100 毫秒)、新增階段釋放遇 `EIO` 之固定訊息.

## R-14 tag 檔之狀態讀不到者不得當成沒有 tag

**規則**
1. tag 之有無只由 `getTagInfo` 判定(`getTagState`、`chkTagWritable`、`checkTagCore` 皆經它),其以 wsemi `fsGetEntryKind(fp)` 取種類並以 `chkFsResult(r, 'failed to read the state of a tag file')` 檢查:`'file'` 者續判來源與檔名(R-13 5、R-09 7);`'none'`(不存在)、`'folder'`、`'link'`、`'other'` 為 `'none'`;讀不到狀態(權限、占用、開檔數過多等)者拋固定訊息(系統錯誤碼設於 `code`,不帶主鍵值與路徑).不得以 `fsIsFile`、`fsIsFolder`、`fs.existsSync` 判定:三者讀不到時與不存在同為 `false`.
2. 各呼叫處之處置(該輪不寫入、不刪除、不覆寫該位置之 tag;不另加重試,下一輪再試):

   | 呼叫處 | 讀不到時 |
   |---|---|
   | 刪除階段,`funRemove` 之前 | 該項列 `failed`(`failed to update task state`),不呼叫 `funRemove` |
   | 刪除階段,`funRemove` 之後 | 該項列 `failed`,不寫 tag、不移除完整任務;其後由收斂步驟處理 |
   | `checkTagCore`(新增階段、補掃) | 新增階段該項列 `failed`;補掃記 `proc-coreRetake` 之 error,保留 tag 與觸發任務 |
   | `releaseTagCore`(取消待刪、收斂步驟、刪除階段之回復、新增階段、補掃) | 不得回報 `release-tag`.取消待刪不記錄(R-11 4);收斂步驟記 error;回復者該項列 `failed`,原錯誤另記;新增階段該項列 `failed`;補掃還原觸發任務後記 error |
   | 收斂步驟 | 記 `proc-coreRetake` 之 error(含主鍵),該主鍵本輪不處理,兩紀錄不變 |
3. 收斂步驟之「主鍵不可作為 tag 檔名」以 `isTagKey` 先行判定,不得以接住 tag 狀態判定之拋錯代之,否則讀不到狀態者亦被當成該類而靜默略過.
4. 真的不存在(`ENOENT`、`ENOTDIR`)之行為不變.
5. **例外**:錯誤碼為 `ENAMETOOLONG`(tag 檔之名稱或路徑超過檔案系統上限)者為 `'none'`,先於規則 1 之轉錯判定,以錯誤碼為準而不自行計算長度(上限依平台與檔案系統而異,且計位元組或字元不一).這樣的 tag 不可能存在,重試亦不會改變;主鍵值來自使用端數據,當成讀不到會使該主鍵之 `funRemove` 永不被呼叫.其餘處置與無 tag 者同:`funRemove` 之後寫不入 tag,該項列 `failed`(`failed to update task state`),error 事件之訊息為 `failed to write tag file`,紀錄保留,其後每輪由收斂步驟再試並記 error(`state.md` 已知缺口).

**why**:讀不到狀態者當成沒有 tag 時(實測):待刪中之 tag 被以現在時間重寫,到期後仍不釋放;只差大小寫之他鍵 tag 被覆寫;該類他鍵 tag 存在時仍呼叫 `funRemove`;補掃先移除觸發任務而 tag 未刪,仍發出 `release-tag` 與 `done`.

**站點全集**(盤點指令:Grep `fsIsFile|fsIsFolder|fsGetEntryKind|existsSync|statSync` 於 `src/`;2026-12-28 實跑)
- `fsGetEntryKind(` 1 站(`getTagInfo`),已套;其呼叫者見 R-09
- `fsIsFile`、`fsIsFolder` 各 0 站(只餘已停用之註解各 1 列);`existsSync`、`statSync` 0 站
- 資料夾之可用性由 `fsCreateFolder` 之結果物件判定(R-10 5),列舉與讀取之失敗由 `readTagNames`、`fsReadJson` 回報(R-02、R-04),不在本規則

**判準**:`test/unit-tagState.test.mjs` 全綠;植入「改回 `fsIsFile`／讀不到者回 `'none'` 或 `'other'`／訊息帶路徑或不帶 `code`／收斂步驟接住後略過或以 `'none'` 續行／拿掉過長之例外／過長者回 `'other'`／例外改以主鍵之字元數判定」皆須轉紅.

**測試對照**:`test/unit-tagState.test.mjs`——五個呼叫處(`releaseTagCore` 分收斂、回復、新增、補掃)各以替身令該次 `fs.lstatSync` 拋 `EPERM`、`EBUSY`:固定訊息與 `code`、tag 內容不變、不回報已釋放、下一輪自行補做;只差大小寫之他鍵 tag 不被覆寫(限不分大小寫之檔案系統);其餘主鍵照常;取消待刪不記錄;只有 tag 者只記 1 次;八種起點狀態 × 四種數據情形逐一令第 k 次與每次失敗,其後各輪與未曾失敗者相同;真的不存在之對照;主鍵過長(真檔案系統之路徑上限、以替身模擬單一名稱上限)者 `funAdd` 成功列入成功、`funRemove` 被呼叫、其餘主鍵照常、再次出現時照常新增.`test/unit-leftTag.test.mjs`——再現時讀不到狀態者該項列 `failed`,其後真正缺漏時須等滿容許時間.
