# 規則帳本:輪次與數據來源

本檔為 `rulebook_status.md` 之分冊(2026-12-28 起,只搬移),總說明與〈分冊索引〉見 `rulebook.md`.所引之條號與節依〈分冊索引〉找到所在之檔.

## R-13 同一組任務紀錄資料夾同時只執行一輪

**規則**
1. 模組層級之 `keysRunning`(`Set`)記錄本行程執行中各輪所用之兩個紀錄資料夾(`fdTaskCpActualSrc`、`fdTaskCpSrc`),鍵為實際路徑(wsemi `fsRealPath`;取不到時用 `path.resolve`),使相對與絕對、尾端分隔、連結、大小寫等不同寫法視為同一處.取不到時退回字串路徑而不拒絕,**刻意維持**:建構時已以同一組資料夾判定實際位置,讀不到者於該處即拒絕(R-08 6),走到此處才取不到者只有兩種——①資料夾此後持續讀不到:該輪之任務紀錄同樣讀不到,各項列 `failed`,`funAdd`、`funModify` 不被呼叫(`funRemove` 仍會被呼叫),該輪本身即失敗(實測);②只有該次取不到:該輪照常執行,所失者只有重疊判定——所給之路徑經連結等而與實際路徑不同時,判不出與執行中之另一輪重疊;所給者即為實際路徑時仍判得出.
2. 判定與登記於兩紀錄建立之後、`coreDetect()` 之前同步完成,其間不得有 `await`.任一鍵已登記即為重疊(只共用其一,或一方之完整任務紀錄為另一方之觸發任務紀錄者亦然).
3. 重疊者本輪取消:不登記、**不移除他輪之登記**、不呼叫任何使用端函數(含 `funAfterStart`、`funBeforeEnd`);`delay(1)` 後(使呼叫端已掛上監聽)發 1 筆 warn `{ event: 'cancel-stage-main', msg: 'another round is running with the same task record folders' }`(change 事件與 `srLog.warn`;`useShowLog` 時 console 另輸出同文字加 `, task canceled`),再發 `end`(`success` 各陣列與 `failed` 為空,`msgCancel` 為同一文字).回傳之 Promise 照常 resolve,與 `no data`、`no difference` 之取消同一類.
4. 登記於補掃結束後、**發出 `end` 之前**移除,放在 `finally`,任何錯誤路徑皆會移除;`end` 監聽函數內可立即起下一輪.
5. **`fdTagRemove` 每個來源各用一個**(同兩個紀錄資料夾;README 與 JSDoc 須載明),但不列入上列判定:只共用 tag 資料夾者不會改寫同一份紀錄,不取消其輪.誤用時以 tag 所記之來源識別避免互相處置:
   - 所寫之 tag 帶 `idSrc`:`fdTaskCpActualSrc` 相對於 `fdTagRemove` 之實際路徑(`fsRealPath`,分隔字元一律 `/`)之 SHA-256 雜湊,不含路徑原文;建構時算 1 次.兩資料夾在同一磁碟機或同一網路分享之下者,整個專案搬移後不變(磁碟機不同者相對路徑即絕對路徑,分享不同者含分享名,搬移後成另一來源,由使用端刪除舊 tag;README 與 JSDoc 載明,不另處理);只改變其一之相對位置者即成另一來源.計算方式不得改動:一改,使用端既有之 tag 全部成為他來源而不釋放(值由測試釘住).
   - 讀到之 tag 其 `idSrc` 為非空字串且與自己相異者為他來源之 tag(`'foreign'`);無此欄位、非字串、空字串、內容無法判讀或讀取失敗者**視為自己之 tag**(較早版本所寫者沒有此欄位,處置同以往).
   - 他來源之 tag 不刪除、不改寫、不釋放,亦不因之移除自己之觸發任務;刪除項之主鍵已有他來源之 tag 者於 `funRemove` 之前即失敗;收斂步驟須寫 tag 者略過.處置同 `'other'`(R-09 8).
   - 一輪內首次讀到他來源之 tag 時發 1 筆 warn `{ event: 'foreign-tag', msg: 'fdTagRemove has tag files of another source, use one folder for each source' }`(`change` 事件與 `srLog.warn`),其後不再發;固定文字,不列主鍵.
   - 已停用之來源或改變相對位置前所留之 tag 不會自動釋放,由使用端刪除該檔(列 `state.md` 已知缺口).
6. **不逾時、不自動釋放**:使用端函數仍在執行時釋放登記,等於允許兩輪同時改寫同一份紀錄.使用端函數永不完成者該輪不發 `end`,其後同一行程內使用同一組資料夾之各輪皆取消,每輪一則 warn 可見;使用端函數須自帶時限,README 與 JSDoc 須載明.
7. 只及同一行程之同一份模組實例:不同行程,或同一行程內載入兩份本套件(如一份內嵌於他套件之打包檔)者不偵測(列 `state.md` 已知缺口),須由外部排程避免.

**why**:兩輪同時執行時,兩者比對出相同之差異而各呼叫一次使用端函數(同一筆 `funAdd` 執行兩次,實測),並交錯改寫同一份紀錄.規則 5:共用 tag 資料夾而不分來源者,另一來源之同主鍵項目仍在時即刪除該 tag,被移除項目之觸發任務延後釋放或永不釋放(實測).

**站點全集**(盤點指令:Grep `keysRunning|keysRun\b` 於 `src/WDataScheduler.mjs`;2026-12-28 實跑命中 9 列)
- 定義 1(另註解 1)、判定 1(`keysRunning.has`)、登記 1(`keysRunning.add`)、移除 1(`keysRunning.delete`,於 `pmRetake.finally`);`keysRun` 之組成 1(另註解 1)與兩處迴圈
- 來源識別(Grep `idSrc\b|'foreign'|warnForeignTag|msgTagForeign` 於 `src/WDataScheduler.mjs`):計算 1 站(建構期)、寫入 1 站(`addTagCore`)、判定 1 站(`getTagInfo`);`'foreign'` 之處置 2 站(`chkTagWritable`、收斂步驟),其餘以 `'own'` 之否定處置(`checkTagCore`、`releaseTagCore`)

**判準**:`test/unit-overlap.test.mjs`、`test/unit-tagSource.test.mjs`(17 案)全綠;植入「不判定／只比對其一／以原字串比對／重疊時亦登記或移除他輪之登記／重疊時呼叫 `funBeforeEnd`／拿掉 `delay(1)`／登記不移除或移到 `end` 之後／`fdTagRemove` 列入判定／warn 改為 info／`end` 先於 warn 發出／取不到實際路徑時用原字串／tag 不帶或不判來源識別／以絕對路徑或所給之文字計算／無此欄位者視為他來源／他來源之 tag 照樣刪除、改寫或釋放／於 `funRemove` 之後才判／每筆各發 1 筆 warn 或列出主鍵」皆須轉紅.

**測試對照**:`test/unit-overlap.test.mjs`——同時起兩輪(防抖開與關;取消之 warn 先於 `end`)、console 輸出與其拋錯、七種寫法與只共用其一、先到者以連結給予、資料夾不同與只共用 `fdTagRemove`、取不到實際路徑、三輪、`end` 監聽函數內起下一輪、補掃期間起之輪、前一輪各種失敗之後、使用端函數永不完成;`test/unit-tagSource.test.mjs`——共用 tag 資料夾之兩來源(他方主鍵仍在、新增、缺漏)、他來源之 tag 已到期、同主鍵再次出現、刪除項與收斂步驟遇他來源之 tag 及其消失後補做、`funRemove` 執行期間才出現、每輪只發 1 筆 warn、識別不隨專案搬移與路徑寫法改變、無識別欄位之 tag、實際位置讀不到.
