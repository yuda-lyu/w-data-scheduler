# 狀態(state)

> 現況:當前已開發功能之最新狀態.只記現況,不寫過程(過程見 `sgud/exp/experience.md`).藍圖見 `sgud/rule/rulebook.md`.
> 更新:2026-12-09.

## 基本資料
- 入口:`src/WDataScheduler.mjs`(`WDataScheduler(opt)`,回傳事件物件);發布檔 `dist/`、文件 `docs/` 於發布時自動產製,不手改.`dist/` 內嵌打包當時之 wsemi.
- `package.json` 版本 1.0.94(已發布);依賴 `wsemi ^1.9.110`(已裝 1.9.110).
- 測試:`npm test`(mocha,`test/*.test.mjs`);`unit-once`(1)、`unit-srLog`(16)、`unit-timer`(1)、`unit-funGetReturn`(17)、`unit-retakeLevel`(2)、`unit-itemFail`(61)、`unit-retakeBadTag`(6)、`unit-releaseTag`(9)、`unit-maskDiag`(18,含 wsemi 共用語料接線 3)、`unit-srLogFail`(21)、`unit-listenerFail`(21)、`unit-taskRecord`(14)、`unit-tagName`(13),共 200 案;輔助工具 `test/tools/`(`runScheduler.mjs`、`faultChild.mjs`、`runFaultChild.mjs`);最近一次全綠見下〈驗證〉.

## 功能現況
| 功能 | 狀態 | 規則帳本 | 測試 |
|---|---|---|---|
| 偵測數據變更並連動 `funAdd`／`funModify`／`funRemove`(含防抖、srLog、事件名自訂) | 既有,運作 | (尚未入帳本) | `unit-once`、`unit-srLog`、`unit-timer` |
| `funGetNew`／`funGetCurrent` 回傳須為陣列,非陣列取消本輪並記錄錯誤(2026-11-12) | 已做 | R-01 | `unit-funGetReturn` |
| 防抖補掃(`coreRetake`)列舉[刪除tag]資料夾只第 1 層(`{ levelLimit: 1 }`,2026-11-26) | 已做 | R-02 | `unit-retakeLevel` |
| 逐項處理單項失敗不中止本輪;結果 `{ success, failed, msgCancel }` 交 `funBeforeEnd` 與 `end`;有失敗項發 warn 事件(2026-11-28) | 已做 | R-03 | `unit-itemFail`、`unit-srLog` |
| 刪除 tag:補掃單一 tag 失敗(含時間缺漏或無效)不中止其餘、保留並記 `proc-coreRetake` error 事件;新增路徑釋放時不讀取直接刪除(2026-11-29) | 已做 | R-04 | `unit-retakeBadTag`、`unit-releaseTag` |
| `error` 事件 `msg` 與 console 之錯誤值遮憑證(wsemi `maskDiagText`／`maskDiagErr`)(2026-11-29) | 已做 | R-05 | `unit-maskDiag` |
| `srLog` 各函數同步拋錯、reject 一律接住,固定訊息 `srLog.<level> failed`(2026-11-29) | 已做 | R-06 | `unit-srLogFail` |
| `change`／`end` 以 wsemi `evEmit` 逐一派發,監聽函數同步拋錯與 reject 隔離、其後者照常呼叫,每個拋出值經 `error` 事件或 `listener-error` 紀錄通報(2026-11-29;2026-12-09 隨 wsemi 1.9.110) | 已做 | R-07 | `unit-listenerFail` |
| 紀錄資料夾不可用時建構即拒絕(固定訊息);紀錄讀寫失敗使該項列 `failed`／該 tag 記 error;補掃刪 tag 失敗還原觸發任務(2026-11-29,wsemi 1.9.86) | 已做 | R-08、R-04 | `unit-taskRecord`、`unit-itemFail` |
| 主鍵值組刪除 tag 檔名前以 `isFileName`＋`isPathInside` 判定,不合者該項列 `failed`、不寫不刪 tag 檔;刪 tag 失敗訊息固定(`chkFsResult`)(2026-11-29) | 已做 | R-09、R-04 | `unit-tagName`、`unit-releaseTag` |

## 待發布
- 監聽函數之行為改變(其後者照常呼叫、reject 攔截;README〈Breaking changes〉"Applies to the release after 1.0.94"),依賴 `wsemi` ≥ 1.9.110.已發布之 1.0.94 打包檔仍為舊行為.
- 發布由使用者／主控處理.

## 驗證
- 2026-12-09(wsemi 1.9.110):改前全套 195 passing／1 failing(舊語意之 `async` reject 案);改後全套 200 passing／0 failing(連跑 5 次,另一工作目錄再 1 次);`unit-listenerFail` 連跑 20 次皆 21 passing;`unit-listenerFail` 對已發布 1.0.94 之打包檔(舊 `evEmit`)16 passing／5 failing(斷言新行為之 5 案);`src/` 只改註解與 JSDoc;eslint 0 problems;jsdoc 實跑無 ERROR;private-guard CLEAN.
- 2026-11-29(wsemi 1.9.86):全套 196 passing／0 failing(一次);新增與受影響之 4 檔連跑 20 次皆 97 passing;對舊版(1.0.79 原始碼＋wsemi 1.9.85)4 檔 55 passing／42 failing,對舊原始碼＋新 wsemi 5 檔 77 passing／22 failing;單點變異 24 項皆轉紅;新舊對照 13 情境中未受影響之 9 情境與舊版逐位相同;eslint 0 problems;jsdoc 實跑無 ERROR;private-guard CLEAN.
- 2026-11-29(wsemi 1.9.84):全套 121 passing／0 failing,其後新增共用語料接線 3 案並單跑 `unit-maskDiag` 18 passing;三個新檔(當時 41 案)連跑 20 次皆綠;對修前版新案 40 紅、4 綠(4 案為行為保持之對照);單點變異 38 項皆轉紅;下游 `w-dwdata-builder` 複本:舊版 47 綠、新版 46 綠 1 紅(上述案);eslint 0 problems;`.jsdoc` 實跑無 ERROR;private-guard CLEAN.
- 2026-11-28(wsemi 1.9.83):全套 80 passing／0 failing;`unit-itemFail`、`unit-srLog` 對修前版 48 紅;單點變異 42 項皆轉紅.

## 已知缺口
- 掛有多個 `error` 監聽函數且不只一個失敗時,同一原錯誤依失敗者之數重複記錄(各配其自身錯誤;`reportListenerError` 逐次記 `err` 與 `err2`).
- `error` 監聽函數拋出或 reject 之值為 `undefined` 時只記原錯誤,其自身之失敗不另記(`reportListenerError` 以 `err2 !== undefined` 判有無第二個錯誤).
- 階段層級與 `coreDetect`／`coreRetake` 整體錯誤處理內之 `console.log` 未隔離:console 本身拋錯時,階段內者使該階段結束、整體者成未處理之 rejection(既有行為;逐項處理與紀錄、監聽函數之路徑已隔離).
- 啟用刪除防抖時,逐項處理階段紀錄寫入失敗可能只寫成兩紀錄之一(例如完整任務已移除而觸發任務仍在);該項列 `failed`,比對以使用端 `funGetCurrent` 為準,使用端已完成之項下輪不重做(既有行為,紀錄讀寫失敗於 wsemi 1.9.86 前靜默).
- 下游 `w-dwdata-builder` 受 R-08、R-09 行為改變之影響為讀碼推得、下游測試未實跑:建構之拒絕經其 `await WDataScheduler(...)` 外拋;啟用刪除防抖且主鍵值不合檔名規則者逐項列 `failed`.
- JSDoc 之 `opt.keyId` 寫預設 `'keyId'`,程式實際預設為 `'id'`;文件與程式不一致,未動(範圍外).
- `g_timer.mjs`、`test/unit-timer.test.mjs` 之 `funGetNew` 回傳 `itemsNow`,初值 `null`,靠 `setInterval` 1000ms 晚於設值才不踩 R-01;時序倚賴,現況穩定,未改.
