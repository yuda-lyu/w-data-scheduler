# 狀態(state)

> 現況:當前已開發功能之最新狀態.只記現況,不寫過程(過程見 `sgud/exp/experience.md`).藍圖見 `sgud/rule/rulebook.md`.
> 更新:2027-01-02.

## 基本資料
- 入口:`src/WDataScheduler.mjs`(`WDataScheduler(opt)`,回傳事件物件);發布檔 `dist/`、文件 `docs/` 於發布時自動產製,不手改.`dist/` 內嵌打包當時之 wsemi.
- `package.json` 版本 1.0.110;依賴 `wsemi ^1.9.138`(已裝 1.9.138).下列標「晚於 <版號>」者為該版之後之行為,README〈Breaking changes〉已載.
- 測試:`npm test`(mocha,`test/*.test.mjs`);`unit-once`(1)、`unit-srLog`(16)、`unit-timer`(1)、`unit-funGetReturn`(17)、`unit-retakeLevel`(2)、`unit-itemFail`(62)、`unit-retakeBadTag`(6)、`unit-releaseTag`(9)、`unit-maskDiag`(18)、`unit-srLogFail`(21)、`unit-listenerFail`(21)、`unit-taskRecord`(14)、`unit-tagName`(14)、`unit-optRead`(175)、`unit-optDefault`(7)、`unit-tagOrder`(72)、`unit-tagRecover`(6)、`unit-delStage`(5)、`unit-tagAtomic`(9)、`unit-tagCase`(8)、`unit-retakeOrder`(22)、`unit-tagRead`(9)、`unit-tagLink`(5)、`unit-tagFolder`(7)、`unit-delPrecheck`(18)、`unit-leftTag`(12)、`unit-errCode`(52)、`unit-consoleFail`(10)、`unit-overlap`(12)、`unit-converge`(232)、`unit-pending`(38)、`unit-stateSearch`(7)、`unit-returned`(13)、`unit-folderSeparate`(17)、`unit-tagState`(33)、`unit-example`(5)、`unit-keyField`(11)、`unit-tagSource`(17)、`unit-thenable`(54)、`unit-noWait`(18)、`unit-tagReplaced`(9)、`unit-retakeRead`(5)、`unit-rowJson`(16)、`unit-absPath`(5)及其餘各檔,共 1128 案(44 檔);輔助工具 `test/tools/`(`runScheduler.mjs`、`mockEnv.mjs`〔暫換時鐘、`fs` 方法、console 與建立連結〕、`faultChild.mjs`、`runFaultChild.mjs`、`exitChild.mjs`〔於寫入兩紀錄後刪除 tag 前結束行程〕、`abortChild.mjs`〔於第 n 個寫檔點前結束行程〕、`tagCell.mjs`、`world.mjs`〔使用端數據、固定時刻之各輪、寫檔點失敗與中止〕、`memFs.mjs`〔指定資料夾之檔案操作改由記憶體承接〕、`searchStates.mjs`〔任務狀態之廣度優先搜尋〕);最近一次全綠見下〈驗證〉.
- 慢案:`unit-timer`(約 21 秒,固定時程)、`unit-listenerFail`(約 13 秒)、`unit-srLogFail`(約 11 秒);`unit-converge` 與 `unit-stateSearch`(各數千至數萬輪,多數以記憶體檔案系統執行,各約 1 至 3 分鐘,主機忙碌時更久);`unit-tagState`(約 20 秒,逐一令第 k 次取狀態失敗);其餘各檔皆數秒內.`unit-tagOrder` 之 56 格任務狀態表於補掃不再等待後,整檔由約 3.7 分鐘降為約 4 秒,不必再分段.

## 功能現況
| 功能 | 狀態 | 規則帳本 | 測試 |
|---|---|---|---|
| 偵測數據變更並連動 `funAdd`／`funModify`／`funRemove`(含防抖、srLog、事件名自訂) | 既有,運作 | (尚未入帳本) | `unit-once`、`unit-srLog`、`unit-timer` |
| `funGetNew`／`funGetCurrent` 回傳須為陣列,非陣列取消本輪並記錄錯誤(2026-11-12) | 已做 | R-01 | `unit-funGetReturn` |
| tag 資料夾之列舉一律經 `readTagNames`:第 1 層、跟進連結(`fdTagRemove` 可為連到資料夾之連結)、失敗為固定訊息(晚於 1.0.104);一輪內共用已列舉之結果,自己寫入或刪除者同步更新,列舉成功者一輪至多 2 次(晚於 1.0.107) | 已做 | R-02 | `unit-retakeLevel`、`unit-tagLink`、`unit-delPrecheck`、`unit-converge`、`unit-tagCase` |
| 逐項處理單項失敗不中止本輪;結果 `{ success, failed, msgCancel, compare }` 交 `funBeforeEnd` 與 `end`(`compare` 為比對之筆數,晚於 1.0.107);有失敗項發 warn 事件(2026-11-28) | 已做 | R-03 | `unit-itemFail`、`unit-srLog` |
| 主鍵只於呼叫使用端函數前讀取:`funAdd`、`funModify`、`funRemove` 改動所收物件之主鍵,不影響該輪處理之對象;交出者為原物件(晚於 1.0.107) | 已做 | R-03 9 | `unit-itemFail`、`unit-tagName`、`unit-pending`、`unit-leftTag`、`unit-delStage` |
| 數據依 `JSON.stringify` 之結果比對(README〈已知限制〉載明視為相同者);無法轉為 JSON 之筆使整輪取消或該項失敗,`error` 事件以固定訊息指出是哪一份數據與主鍵,不帶該筆之內容(晚於 1.0.108) | 已做 | R-05 6 | `unit-rowJson`、`unit-itemFail` |
| 使用端函數之回傳值具 `then` 函數者一律等待,其餘即時使用(晚於 1.0.107) | 已做 | R-05 7 | `unit-thenable` |
| 事件之固定欄位不被主鍵值覆蓋:`keyId` 為 `type`、`event`、`msg`、`from` 者主鍵值在 `id`(晚於 1.0.107) | 已做 | R-05 5 | `unit-keyField` |
| 刪除 tag:補掃單一 tag 失敗(含時間缺漏或無效)不中止其餘、保留並記 `proc-coreRetake` error 事件;新增路徑釋放時不以內容可讀為條件,以 `fsDeleteFileSafe(fp, { retries: 1 })` 刪除並檢查結果(晚於 1.0.103);判定後該 tag 已改變或消失而未刪除者發 `warn`,不發 `release-tag` 與 `done`(晚於 1.0.108);刪除當下已不存在者同,刪除前另以該檔之實際檔名確認(晚於 1.0.109) | 已做 | R-04 | `unit-retakeBadTag`、`unit-releaseTag`、`unit-tagAtomic`、`unit-tagReplaced` |
| tag 以 `fsReadJson` 讀取(可帶 1 個 BOM),讀取與解析失敗為固定訊息(不帶內容與路徑)(晚於 1.0.104) | 已做 | R-04 | `unit-tagRead`、`unit-retakeBadTag` |
| `error` 事件 `msg` 與 console 之錯誤值遮憑證(wsemi `maskDiagText`／`maskDiagErr`)(2026-11-29) | 已做 | R-05 | `unit-maskDiag` |
| 錯誤經單一出口 `reportErr`,事件與紀錄於錯誤帶字串代碼時另有 `code`(晚於 1.0.104),帶整數 `httpStatus` 時另有 `httpStatus`(晚於 1.0.108) | 已做 | R-05、R-07 | `unit-errCode`、`unit-keyField` |
| `srLog` 各函數同步拋錯、reject 一律接住,固定訊息 `srLog.<level> failed`(2026-11-29) | 已做 | R-06 | `unit-srLogFail` |
| `change`／`end` 以 wsemi `evEmit` 逐一派發,監聽函數同步拋錯與 reject 隔離、其後者照常呼叫(2026-12-09 隨 wsemi 1.9.110) | 已做 | R-07 | `unit-listenerFail` |
| console 輸出全數隔離:console 拋錯時各階段之結果與正常時相同(晚於 1.0.104) | 已做 | R-07 | `unit-consoleFail` |
| 紀錄資料夾不可用時建構即拒絕(固定訊息,`code` 帶系統碼、訊息不帶路徑);紀錄讀寫失敗使該項列 `failed`／該 tag 記 error;`timeToleranceRemove > 0` 時 `fdTagRemove` 建不出或非資料夾亦於建構拒絕(晚於 1.0.103) | 已做 | R-08、R-04、R-10 | `unit-taskRecord`、`unit-itemFail`、`unit-optRead`、`unit-tagFolder` |
| 補掃接在主階段之後執行,不輪詢;`end` 於補掃後發出(晚於 1.0.104) | 已做 | R-08 | `unit-retakeOrder`、`unit-timer` |
| 補掃對兩紀錄各只讀 1 次,不隨 tag 數增加;移除仍逐 tag 寫入(晚於 1.0.108) | 已做 | R-08 4 | `unit-retakeRead` |
| 補掃以本輪起始時刻判定 tag 是否到期,主階段之耗時不算進容許時間;本輪寫入之 tag 不於同輪釋放(晚於 1.0.104) | 已做 | R-08、R-04 | `unit-retakeOrder` |
| 主鍵值組刪除 tag 檔名前以 `isFileName`(`win32Strict`,晚於 1.0.105,須 wsemi 1.9.128 以上)＋`isPathInside` 判定,不合者不等待:任務狀態依未啟用刪除防抖處理,`funRemove` 成功後兩份紀錄當輪移除並發 `warn`,較早所留之紀錄由收斂步驟移除(晚於 1.0.108);tag 存在與否以資料夾內實際檔名逐字比對(不分大小寫之檔案系統上他鍵大小寫相異之 tag 不當作自己之 tag:新增階段視為無 tag、刪除階段該項列 `failed` 且不覆寫他鍵 tag)(晚於 1.0.103) | 已做 | R-09、R-04 | `unit-noWait`、`unit-tagName`、`unit-releaseTag`、`unit-tagCase` |
| 刪除階段於 `funRemove` 之前先判定 tag 狀態:他鍵 tag,或 tag 資料夾無法列舉或已消失(不論該主鍵有無 tag,每輪只列舉一次)者該項列 `failed` 而不呼叫 `funRemove`;數字主鍵以其字串形式比對 tag 檔名(晚於 1.0.104) | 已做 | R-09、R-11 | `unit-delPrecheck`、`unit-tagCase` |
| 三個工作資料夾(未啟用刪除防抖者不含 `fdTagRemove`)相同或互相包含者建構即拒絕,依實際位置判定(wsemi `fsIsPathOverlap`),實際位置讀不到者亦拒絕;固定訊息不帶路徑(晚於 1.0.104) | 已做 | R-08 6 | `unit-folderSeparate`、`unit-optDefault` |
| 選項讀取:`timeToleranceRemove`、五個回呼、`keyId` 與三個資料夾「有給而無效」建構即 reject(固定訊息、不帶輸入值),有效之數字字串接受;未給之行為不變(含三個資料夾之預設位置)(晚於 1.0.103) | 已做 | R-10 | `unit-optRead`、`unit-optDefault`、`unit-taskRecord` |
| 刪除防抖之狀態順序:先寫 tag 後移除完整任務,移除失敗只刪本次新建之 tag(晚於 1.0.103) | 已做 | R-11 | `unit-tagOrder`、`unit-delStage`、`unit-itemFail`、`unit-releaseTag` |
| 刪除階段遇自己之 tag 已存在而完整任務仍在(前次殘留)者,先以現在時間重寫該 tag 再移除完整任務;完整任務已不在(待刪中)者不重寫(晚於 1.0.104) | 已做 | R-11 | `unit-leftTag`、`unit-tagOrder` |
| 前置註記:呼叫 `funAdd`、`funModify` 前先把完整任務紀錄寫為註記值 `(pending)`,寫不出者不呼叫;成功後先寫觸發任務、後寫完整任務.一次寫檔失敗或中止不使觸發端漏收(晚於 1.0.104) | 已做 | R-11 1、2 | `unit-pending`、`unit-stateSearch`、`unit-converge`、`unit-itemFail` |
| 取消待刪:取得最新數據並經驗收後、取既有數據之前,刪除其中待刪中之主鍵之 tag;該輪既有數據失敗或被拒收、完整任務紀錄讀不到者亦已取消,其後真正缺漏時重新起算(晚於 1.0.104) | 已做(限制見〈已知缺口〉) | R-11 4 | `unit-returned`、`unit-converge`、`unit-stateSearch` |
| 收斂步驟:每輪於比對成功後、逐項處理前一次,使任務狀態與兩份數據相符,不論是否啟用刪除防抖——主鍵在兩份者補寫缺漏之紀錄(註記由既有數據重算;為註記而無觸發任務與 tag 且內容不同者不補寫,交變更階段,使啟用前之既有數據不因 `funModify` 失敗而被送成新增)後釋放 tag;皆不在者啟用防抖時先寫 tag 後移除完整任務,未啟用時先移除觸發任務後移除完整任務;不呼叫使用端函數(晚於 1.0.104) | 已做(限制見〈已知缺口〉) | R-11 4～7 | `unit-converge`、`unit-stateSearch`、`unit-pending`、`unit-tagOrder`、`unit-tagRecover`、`unit-leftTag` |
| 補掃不移除本輪最新數據仍有之項目之觸發任務;未取得最新數據(含比對不接受)之輪不釋放任何待刪項目;觸發任務已不在之 tag 到期後刪除(晚於 1.0.104) | 已做 | R-04 8 | `unit-converge`、`unit-retakeOrder` |
| 未啟用刪除防抖時,刪除階段先移除觸發任務、後移除完整任務(晚於 1.0.104) | 已做 | R-11 3 | `unit-delStage`、`unit-converge` |
| tag 以 `fsWriteTextAtomic` 原子寫入,殘留暫存檔不使補掃逐輪回報(晚於 1.0.103);檔名符合暫存檔樣式者於讀取內容前即略過,不論內容是否完整、為何來源所寫(晚於 1.0.109) | 已做 | R-12 | `unit-tagAtomic` |
| 三個工作資料夾為相對路徑者於呼叫當時定案,其後切換工作目錄不影響該輪(晚於 1.0.109) | 已做 | R-10 7 | `unit-absPath` |
| 同一行程內同一組任務紀錄資料夾同時只執行一輪,後到之輪取消並說明(晚於 1.0.104) | 已做 | R-13 | `unit-overlap` |
| 每個來源各用一個 `fdTagRemove`;tag 帶來源識別 `idSrc`,誤用同一資料夾時他來源之 tag 不刪、不改寫、不釋放,每輪發 1 筆 `foreign-tag` warn,同主鍵之刪除項於 `funRemove` 之前失敗;無識別欄位之 tag 視為自己者(晚於 1.0.107) | 已做(限制見〈已知缺口〉) | R-13 5、R-12 1 | `unit-tagSource`、`unit-tagAtomic` |
| tag 檔之狀態讀不到(無權限、被占用等)者不視為沒有 tag:該主鍵本輪失敗或不處理並記固定訊息,既有之 tag 不變、不回報已釋放,下一輪再試;主鍵過長而使 tag 檔之名稱或路徑超過檔案系統上限者為例外,視為無 tag,`funAdd`、`funRemove` 照常呼叫(晚於 1.0.105) | 已做 | R-14 | `unit-tagState`、`unit-leftTag` |
| JSDoc 與 README 之 `opt.keyId` 預設為 `'id'`(晚於 1.0.103) | 已做 | R-10 | `unit-optRead`(O6) |
| README、JSDoc 與 `g.mjs` 之範例為同一份程式,實跑之輸出與所附者相同 | 已做 | (範例,無條號) | `unit-example` |

## 已知缺口
- 待刪中之項目再現,而該輪未能刪除其 tag 者,其後若又缺漏會依舊 tag 之時間釋放,未等滿容許時間:①該輪觸發任務紀錄讀不到;②該輪 tag 資料夾無法列舉;③該輪之寫入皆失敗,或該 tag 刪除失敗(如檔案被占用,或其狀態讀不到)而該輪於處理該項目之前結束或完整任務紀錄讀不到;④行程死於該輪第 1 個寫檔之前(該輪視同未執行).四者該輪皆留不下痕跡;既有數據取得失敗或被拒收、完整任務紀錄讀不到者已不在此列.
- 兩份數據皆有且相同而無任何紀錄與 tag 者不處理,視為啟用本套件之前即有之既有數據,待內容變更或再次缺漏後才進入紀錄;本版之流程不會造成此狀態(紀錄檔被人工刪除者除外).其變更尚未成功而來源改回既有數據之內容者,觸發端多收到 1 次該內容之新增.
- 較早版本於變更階段漏寫紀錄者(兩紀錄同為舊內容而既有數據已為新內容)沒有註記,不補寫,待下次內容變更才更新.
- 補寫所得之紀錄由既有數據計算:`funAdd`、`funModify` 改動所收數據之使用端,或兩份數據同一筆之欄位順序不同者,補寫後觸發端可能多收到一次變更(接受之影響).
- 兩份數據皆無之主鍵其紀錄會被移除(不論是否啟用刪除防抖),故一組任務紀錄資料夾只能供一個數據來源使用;多個來源共用同一組不支援,不檢查亦不拒絕.
- 來源識別依 `fdTaskCpActualSrc` 相對於 `fdTagRemove` 之位置:只改變其一之相對位置,或停用曾共用同一 `fdTagRemove` 之來源者,先前所留之 tag 不會自動釋放,同主鍵之刪除項每輪失敗至該檔刪除為止,由使用端刪除(README 已載明).
- 較早版本所寫而無來源識別之 tag 視為讀取者自己之 tag:共用同一 `fdTagRemove` 而升級者,升級前已寫之 tag 仍可能被另一來源刪除,由收斂步驟以當時之時間重寫.
- tag 之內容讀取失敗(狀態可讀)時無從分辨來源,視為自己之 tag.
- 工作資料夾之實際位置取不到者(如無權限),是否互相獨立無從判定,建構即拒絕,不能略過此檢查.
- 完整任務紀錄讀不到之輪,若無待處理之項目,且無 tag 或唯一之待刪項目於該輪再現,沒有任何階段讀取它而記錄該錯誤,該輪不執行收斂步驟而無提示.
- 殘留暫存檔之取捨(R-12 4):使用端之主鍵恰以 `.<數字>-<英數>-<≤4 英數>.tmp` 結尾且其 tag 損毀時,同樣不被補掃回報;其 tag 正常而觸發任務紀錄內有該主鍵者照常處理.
- 釋放 tag 時,判定(內容與實際檔名)與刪除之間該檔換成他來源之 tag 者仍會被刪除:作業系統沒有「內容相符才刪」之操作(R-04;README 已載明須各用一個 `fdTagRemove`).
- 大小寫區分之檔案系統(Linux)上之他鍵大小寫相異 tag 之行為,於 Windows 主機只能以推論與注入替身測(`unit-tagCase` 中 4 案僅在不分大小寫之檔案系統上執行,以執行期探測決定).
- 不可作為 tag 檔名之主鍵(含分隔字元、Windows 保留名、尾端為點或空白等)無從等待:啟用刪除防抖時其移除當輪即交觸發端,以 `warn` 說明;須等待者由使用端改用可作為檔名之主鍵.
- `fdTagRemove` 所在之檔案系統會改寫檔名之 Unicode 正規化形式者(如 macOS 之 HFS+),實際檔名與主鍵逐字不同而被判為他鍵之 tag;README 載明須放在保留檔名原字元之檔案系統.本機無此類檔案系統,未實測.
- 兩資料夾不在同一磁碟機或同一網路分享之下者,來源識別含絕對路徑或分享名:搬移後舊 tag 成為他來源之 tag,由使用端刪除(README 已載明).
- 使用端紀錄檔 `fpHash.json` 開頭帶 BOM 者判為損毀(由 wsemi 之讀取函數所定,回饋 #24);README 之修復指示載明存成不帶 BOM 之 UTF-8.
- 逐項處理每筆重寫整份紀錄(新增與變更各 3 次、刪除 2 次),每筆耗時隨紀錄總筆數增加(README〈不適用〉載有實測值);為使中斷後不重做已完成者而刻意維持.
- 主鍵過長而使 tag 檔之名稱或路徑超過檔案系統上限者寫不入 tag:`funAdd`、`funRemove` 照常呼叫,但 `funRemove` 之後該項列 `failed`,兩份任務紀錄保留,觸發端收不到該筆之移除;其後每輪由收斂步驟再試並記 1 筆 error,至該主鍵再次出現於最新數據為止.
- 取不到任務紀錄資料夾之實際路徑時以字串路徑判定重疊(R-13 1):只在該次暫時取不到,且所給之路徑經連結等而與實際路徑不同時,判不出與執行中之另一輪重疊.
- `keyId` 與三個資料夾以「非空白字串」判定(`isestrNonBlank`);僅含空白之值建構即 reject.下游以 `isestr` 判斷者(`w-dwdata-builder`)曾可帶入僅含空白之值,現於此被拒(邊角行為改變).
- 掛有多個 `error` 監聽函數且不只一個失敗時,同一原錯誤依失敗者之數重複記錄(各配其自身錯誤;`reportListenerError` 逐次記 `err` 與 `err2`).
- `error` 監聽函數拋出或 reject 之值為 `undefined` 時只記原錯誤,其自身之失敗不另記(`reportListenerError` 以 `err2 !== undefined` 判有無第二個錯誤).
- **不同行程之重疊不偵測**(R-13 7):兩個行程同時使用同一組任務紀錄資料夾時,同一項仍可能重複處理並交錯改寫紀錄,須由外部排程避免;待 wsemi 提供跨行程之目錄鎖後再行支援.同一行程內載入兩份本套件(如一份內嵌於他套件之打包檔)者亦不偵測.
- `funRemove` 已成功而其後更新任務狀態失敗者(寫 tag 失敗、執行期間才出現之他鍵 tag、列舉判定之後才無法使用之 tag 資料夾等),該項於當輪列 `failed`,其後由收斂步驟處理而不再列入任何一輪之 `success.remove`.
- `g_timer.mjs`、`test/unit-timer.test.mjs` 之 `funGetNew` 回傳 `itemsNow`,初值 `null`,靠 `setInterval` 1000ms 晚於設值才不踩 R-01;現況穩定,未改(階段切換與觸發時刻重合之時序倚賴已於 2026-12-24 移除:切換錯開半個觸發間隔).

## 驗證
- 2027-01-02(晚於 1.0.110;wsemi 1.9.138;改用共用函數,外部行為不變):全套 44 檔 1128 passing／0 failing(單次);未做全套連跑 5 次與另一工作目錄.
  - 改用者:`fsGetAbsPath`(R-10 7;移除 `src/toAbsPath.mjs`)、`pm2resolve`(R-06)、`fsGetEntryKind` 之 `tooLongAsNone`(R-14 5)、`fsReadJson` 之 `state`(tag 檔內容損毀之判定).
  - 新舊對拍:入口層 129 格(路徑寫法 × 三個資料夾 × 呼叫後切換工作目錄)、讀不到工作目錄 21 格、`srLog` 27 格、tag 檔讀取 37 格、種類判定 137 格,皆無差異;另於既有之資料夾核對實際位置得 `ENAMETOOLONG` 者由視為無 tag 改為讀不到(注入故障才造得出,合於 R-14).
  - 機械變異 31 項(改動行不抽樣):30 被殺、1 等價(`callSrLog` 內之 `await`:async 函數回傳 Promise 或只有 `then` 之物件時由語言接續,14 種回傳方式之結果相同).
  - eslint 0;`eol-check` 無混用;`readme-lint` 通過;`private-guard` CLEAN.
- 2027-01-01(so2061;晚於 1.0.109;wsemi 1.9.134;釋放前確認實際檔名、刪除當下已不存在者不視為釋放、暫存檔樣式者讀取前略過、相對路徑於呼叫當時定案後,為現況):全套 1131 passing／0 failing(單次;依賴升為 wsemi 1.9.135 後主控另跑一次相同);未做全套連跑 5 次與另一工作目錄.
  - 受影響之案對改前 `src/` 19 紅,其餘為對照.機械變異(改動行不抽樣):首輪 55 項殺 42、存活 13,加選既有測試檔重跑後 11 項轉被殺、2 項等價;單點改回 6 項與 `toAbsPath` 13 項皆轉紅,逾時 0.
  - eslint 0;`eol-check` 無混用;`readme-lint` 通過;`private-guard` CLEAN.
- 2026-12-30(ds1868;wsemi 1.9.130,不可作為 tag 檔名之主鍵不等待、補掃只讀一次紀錄、依釋放結果發事件、無法轉為 JSON 之筆指出主鍵、`httpStatus` 加入後,為現況):全套 43 檔 1106 passing／0 failing(單次);未做全套連跑 5 次與另一工作目錄.
  - 受影響之 12 檔對改前 `src/` 68 紅,其餘為對照.機械變異 189 項(改動行不抽樣):首輪殺 178、存活 11,補案或加選既有測試檔重跑後皆轉被殺,逾時 0.單點改回 20 項皆轉紅.
  - 新舊對拍(上列改變之輸入除外)330 情境 1,980 輪無差異;工具先以四種植入之差異確認驗得出.
  - eslint 0;JSDoc 可解析;`eol-check` 無混用;`readme-lint` 通過;`private-guard` CLEAN.
  - 直接下游未跑:比對完整 `error` 事件而以帶 `httpStatus` 之錯誤造故障者,期望值須多出該欄(回饋 #25).
- 2026-12-28(sd1754;wsemi 1.9.129,tag 之來源識別、列舉結果共用、主鍵只於呼叫前讀取、事件固定欄位、thenable、結果之 `compare` 加入後,上一項之改動前):全套 39 檔 1034 passing／0 failing(單次);未做全套連跑 5 次與另一工作目錄.
  - 定稿之測試對改前 `src/` 142 紅,其餘為對照.機械變異 298 項(改動行不抽樣):首輪殺 285、存活 13,補案後皆轉被殺,逾時 0.單點改回 42 項皆轉紅.
  - 新舊對拍 400 情境 2,000 輪無差異(只排除新增之 `compare` 與 `idSrc`);工具先以三種植入之差異確認驗得出.
  - eslint 改動檔 0;JSDoc 可解析;`eol-check` 無混用;`readme-lint` 通過;`private-guard` CLEAN.
  - 直接下游(5 個套件 56 檔,以現行 `src/` 執行):1399 passing／418 failing／10 pending;418 紅逐案核對,實際值皆只多出結果之 `compare`,須隨本版調整期望值(回饋 #23).
- 2026-12-25(wsemi 1.9.126,tag 檔狀態讀不到之處置加入後,上一項之改動前):只跑受影響之 26 檔(逐檔),共 816 passing／0 failing;未跑者 9 檔 106 案(`unit-once`、`unit-srLog`、`unit-timer`、`unit-funGetReturn`、`unit-srLogFail`、`unit-listenerFail`、`unit-consoleFail`、`unit-optDefault`、`unit-taskRecord`),發布前須跑一次全套.狀態讀不到之案對加入前之 `src/` 27 紅,另 2 案為對照;主鍵過長之 2 案對未設例外之 `src/` 皆紅.手寫變異:狀態讀不到 15 項、主鍵過長之例外 4 項,皆轉紅.直接下游 `w-dwdata-builder` 之 4 檔(不含固定時程者)以現行 `src/` 執行:335 passing／0 failing／2 pending(待 `wsemi` 1.9.128 啟用之案).
- 2026-12-24(wsemi 1.9.125,提早取消待刪、變更未成功者不補寫、三個工作資料夾須互相獨立後,上一項之改動前):全套 34 檔 891 passing／0 failing(單次,約 3 分鐘);未做全套連跑 5 次與另一工作目錄.改寫與新增之 9 檔對改前 `src/` 47 紅,其餘為對照.手寫變異 39 項皆轉紅.狀態搜尋(至多 3 個故障輪)無提早或誤移除之觸發任務;另以真檔案系統獨立搜尋一次,提早釋放者皆出自〈已知缺口〉首條所列之情形,停住者只有維持不處理之既有數據.eslint 0;JSDoc 可解析;`eol-check` 無混用;`readme-lint` 通過;`private-guard` CLEAN.直接下游(各套件複本,5 個套件 54 檔)以現行 `src/` 執行:1634 passing／0 failing／9 pending.
- 2026-12-24(wsemi 1.9.125,前置註記加入後,上一項之改動前):逐檔執行 32 檔 850 passing／0 failing;全套 850 passing／0 failing(單次,約 4 分鐘).`unit-retakeOrder` 連跑 20 次,`unit-converge`、`unit-stateSearch`、`unit-pending`、`unit-leftTag`、`unit-releaseTag`、`unit-overlap`、`unit-delPrecheck` 各連跑 4 至 5 次皆無紅;未做全套連跑 5 次與另一工作目錄.改寫與新增之 10 檔對改前 `src/` 138 紅,其餘 322 案為對照.手寫變異 58 項皆轉紅(其中 2 項初次存活,補案後轉紅).狀態搜尋(至多 3 個故障輪)之違反為 0,自乾淨起點無永久停住之狀態.eslint 改動檔 0;JSDoc 可解析;`readme-lint` 通過;`private-guard` CLEAN.直接下游(各套件複本,5 個套件 54 檔,不限啟用刪除防抖者)以改前與現行 `src/` 各跑一次:通過數、紅案與略過名單皆相同(1593 passing／41 failing／9 pending),41 紅皆為實際值多出 `code` 一欄.
- 2026-12-24(wsemi 1.9.125,收斂步驟加入後,前置註記加入前):只跑受影響之 25 個測試檔(逐檔),共 610 passing／0 failing;未跑整套(`unit-once`、`unit-srLog`、`unit-funGetReturn`、`unit-srLogFail`、`unit-listenerFail` 共 76 案未跑),發布前須跑一次.`unit-retakeOrder` 連跑 20 次、`unit-converge` 連跑 5 次皆無紅.改寫與新增之 7 檔對改前 `src/` 125 紅,其餘為對照.手寫變異 41 項皆轉紅(其中 4 項初次存活,補斷言後轉紅).eslint 新增錯誤 0;JSDoc 可解析;`readme-lint` 通過;`private-guard` CLEAN.直接下游啟用刪除防抖之測試檔(各套件複本,5 個套件 13 檔)之通過數與紅案名單與改動前相同,無須因收斂步驟另調整期望值.
- 2026-12-24(wsemi 1.9.125,收斂步驟加入前):只跑受影響之 24 個測試檔(逐檔),共 498 passing／0 failing;未跑整套(`unit-once`、`unit-srLog`、`unit-funGetReturn`、`unit-srLogFail`、`unit-listenerFail` 未跑),發布前須跑一次.新案對改前 `src/` 20 紅,其餘為對照;手寫變異 17 項皆轉紅.重跑:`unit-leftTag`、`unit-overlap`、`unit-delPrecheck` 各 10 次全綠,`unit-retakeOrder` 50 次有 1 次 1 紅(斷言實際耗時恰為 `1s` 之案,其後已改用暫換時鐘).直接下游之受影響測試檔(各套件複本,5 個套件 15 檔)之通過數與紅案名單與改動前相同,無須因本次改動另調整期望值.下列同日之 555 案為本次改動前之結果.
- 2026-12-24(wsemi 1.9.125):全套 555 passing／0 failing(台北連跑 5 次,每次約 40 秒;`America/New_York` 1 次;另一工作目錄 1 次);`unit-overlap`、`unit-retakeOrder`、`unit-consoleFail`、`unit-timer` 各重跑 20 次無紅.新案對改前 `src/` 54 紅,其餘 42 案為對照.變異 253 項(改動行不抽樣)殺 245、存活 8(1 項補案後轉被殺、7 項等價),未處置 0.eslint 改動檔 0;JSDoc 無 ERROR;`readme-lint` 通過;`private-guard` CLEAN.下游(各套件複本):`w-dwdata-builder` 326 passing／0 failing,`w-dwdata-ftp` 與舊版相同;`w-dwdata-tweq`、`w-dwdata-tweqod`、`w-dwdata-tweqmp` 有比對完整 error 事件之案因多出 `code` 而紅(13、12、16 案),須隨本版調整期望值.
- 2026-12-22(wsemi 1.9.121):最終狀態全套 463 passing／0 failing(單次,3 分 29 秒;開發中另跑多次,未做連跑 5 次與另一工作目錄);eslint 改動檔 0;JSDoc 無 ERROR;`readme-lint` 通過;`private-guard` CLEAN;修前版對新增案紅(P1–P7 各至少 1 案,合計 147 案;P8 另 1 案)、釘住案綠;任務狀態表新舊對照、修前造出之紀錄由新版續跑之比對與變異驗證經驗見 `sgud/exp/experience.md` 之本輪條目.
- 變異驗證(改動行逐點,不抽樣):段 A 184 個、段 B 之 M001–M086、B2 之 M001–M028 由實作輪跑,存活 30 個皆已處置(20 個補案後重跑全殺、10 個附可重跑證據之等價);其餘第 1170–1500 行 19 個由主控於 2026-12-22 補跑(`--at src/WDataScheduler.mjs:1170-1500`,排除狀態表案):17 被殺、2 存活(刪除階段移除與回復皆失敗時之原錯誤紀錄,刪事件名、刪主鍵欄位),含狀態表案重跑仍存活,於 `unit-delStage` D2 補「原錯誤另記 1 筆 error 紀錄,帶事件名與主鍵」之斷言後皆轉被殺.全部改動行之變異皆已跑完.
- 2026-12-09(wsemi 1.9.110):改前全套 195 passing／1 failing(舊語意之 `async` reject 案);改後全套 200 passing／0 failing(連跑 5 次,另一工作目錄再 1 次).
- 2026-11-29(wsemi 1.9.86):全套 196 passing／0 failing;單點變異 24 項皆轉紅.
- 2026-11-28(wsemi 1.9.83):全套 80 passing／0 failing;`unit-itemFail`、`unit-srLog` 對修前版 48 紅;單點變異 42 項皆轉紅.
