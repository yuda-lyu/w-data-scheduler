# 狀態(state)

> 現況:當前已開發功能之最新狀態.只記現況,不寫過程(過程見 `sgud/exp/experience.md`).藍圖見 `sgud/rule/rulebook.md`.
> 更新:2026-12-22.

## 基本資料
- 入口:`src/WDataScheduler.mjs`(`WDataScheduler(opt)`,回傳事件物件);發布檔 `dist/`、文件 `docs/` 於發布時自動產製,不手改.`dist/` 內嵌打包當時之 wsemi.
- `package.json` 版本 1.0.103;依賴 `wsemi ^1.9.121`(已裝 1.9.121).下列標「晚於 1.0.103」者為 1.0.103 之後之行為,README〈Breaking changes〉已載.
- 測試:`npm test`(mocha,`test/*.test.mjs`);`unit-once`(1)、`unit-srLog`(16)、`unit-timer`(1)、`unit-funGetReturn`(17)、`unit-retakeLevel`(2)、`unit-itemFail`(61)、`unit-retakeBadTag`(6)、`unit-releaseTag`(9)、`unit-maskDiag`(18)、`unit-srLogFail`(21)、`unit-listenerFail`(21)、`unit-taskRecord`(14)、`unit-tagName`(13)、`unit-optRead`(163)、`unit-optDefault`(4)、`unit-tagOrder`(71)、`unit-tagRecover`(6)、`unit-delStage`(3)、`unit-tagAtomic`(9)、`unit-tagCase`(7),共 463 案;輔助工具 `test/tools/`(`runScheduler.mjs`、`faultChild.mjs`、`runFaultChild.mjs`、`tagCell.mjs`);最近一次全綠見下〈驗證〉.
- 慢案:`unit-tagOrder` 之 56 格任務狀態表(每格實跑兩輪,每輪至少約 1 秒)與 `unit-optRead` 末段之三個逐輪迴圈為全套最慢者,變異驗證時以 `--grep 任務狀態表 --invert` 分段.

## 功能現況
| 功能 | 狀態 | 規則帳本 | 測試 |
|---|---|---|---|
| 偵測數據變更並連動 `funAdd`／`funModify`／`funRemove`(含防抖、srLog、事件名自訂) | 既有,運作 | (尚未入帳本) | `unit-once`、`unit-srLog`、`unit-timer` |
| `funGetNew`／`funGetCurrent` 回傳須為陣列,非陣列取消本輪並記錄錯誤(2026-11-12) | 已做 | R-01 | `unit-funGetReturn` |
| 防抖補掃(`coreRetake`)列舉[刪除tag]資料夾只第 1 層(`{ levelLimit: 1 }`,2026-11-26) | 已做 | R-02 | `unit-retakeLevel` |
| 逐項處理單項失敗不中止本輪;結果 `{ success, failed, msgCancel }` 交 `funBeforeEnd` 與 `end`;有失敗項發 warn 事件(2026-11-28) | 已做 | R-03 | `unit-itemFail`、`unit-srLog` |
| 刪除 tag:補掃單一 tag 失敗(含時間缺漏或無效)不中止其餘、保留並記 `proc-coreRetake` error 事件;新增路徑釋放時不讀取直接刪除,以 `fsDeleteFileSafe(fp, { retries: 1 })` 刪除並檢查結果(晚於 1.0.103) | 已做 | R-04 | `unit-retakeBadTag`、`unit-releaseTag`、`unit-tagAtomic` |
| `error` 事件 `msg` 與 console 之錯誤值遮憑證(wsemi `maskDiagText`／`maskDiagErr`)(2026-11-29) | 已做 | R-05 | `unit-maskDiag` |
| `srLog` 各函數同步拋錯、reject 一律接住,固定訊息 `srLog.<level> failed`(2026-11-29) | 已做 | R-06 | `unit-srLogFail` |
| `change`／`end` 以 wsemi `evEmit` 逐一派發,監聽函數同步拋錯與 reject 隔離、其後者照常呼叫(2026-12-09 隨 wsemi 1.9.110) | 已做 | R-07 | `unit-listenerFail` |
| 紀錄資料夾不可用時建構即拒絕(固定訊息,`code` 帶系統碼、訊息不帶路徑);紀錄讀寫失敗使該項列 `failed`／該 tag 記 error;`timeToleranceRemove > 0` 時 `fdTagRemove` 建不出或非資料夾亦於建構拒絕(晚於 1.0.103) | 已做 | R-08、R-04、R-10 | `unit-taskRecord`、`unit-itemFail`、`unit-optRead` |
| 主鍵值組刪除 tag 檔名前以 `isFileName`＋`isPathInside` 判定,不合者該項列 `failed`;tag 存在與否以資料夾內實際檔名逐字比對(不分大小寫之檔案系統上他鍵大小寫相異之 tag 不當作自己之 tag:新增階段視為無 tag、刪除階段該項列 `failed` 且不覆寫他鍵 tag)(晚於 1.0.103) | 已做 | R-09、R-04 | `unit-tagName`、`unit-releaseTag`、`unit-tagCase` |
| 選項讀取:`timeToleranceRemove`、五個回呼、`keyId` 與三個資料夾「有給而無效」建構即 reject(固定訊息、不帶輸入值),有效之數字字串接受;未給之行為不變(含三個資料夾之預設位置)(晚於 1.0.103) | 已做 | R-10 | `unit-optRead`、`unit-optDefault`、`unit-taskRecord` |
| 刪除防抖之狀態順序:先寫 tag 後移除完整任務,移除失敗只刪本次新建之 tag;觸發任務在、完整任務與 tag 皆無且使用端數據已無該筆之孤兒由主階段補寫 tag(晚於 1.0.103) | 已做 | R-11 | `unit-tagOrder`、`unit-tagRecover`、`unit-delStage`、`unit-itemFail`、`unit-releaseTag` |
| tag 以 `fsWriteTextAtomic` 原子寫入(檔名與內容不變),殘留暫存檔不使補掃逐輪回報(晚於 1.0.103) | 已做 | R-12 | `unit-tagAtomic` |
| JSDoc 與 README 之 `opt.keyId` 預設為 `'id'`(晚於 1.0.103) | 已做 | R-10 | `unit-optRead`(O6) |

## 已知缺口
- **永遠卡死之狀態格**(R-11 5;`TAS`＝tag、完整任務、觸發任務;使用端數據已無該筆者):`010`、`011`、`100`、`110`、`111` 共 5 格,為修前 6 格之真子集.`100`、`110`、`111`(tag 在、觸發任務無)新增一條到達路徑:寫 tag 成功、移除完整任務失敗、回復刪 tag 亦失敗之雙重失敗(`delBothFail`),修前該路徑停在 `000`、`001`、`010`、`011`;仍屬已存在之卡死格,未增格數.
- 刪除階段遇「他鍵大小寫相異之 tag」之判定在 `funRemove` 之後:使用端之刪除已執行、完整任務尚在而該項列 `failed`,下輪使用端數據已無該筆,狀態停在 `011`(卡死格).待辦:把 tag 狀態判定前移到 `funRemove` 之前(僅不分大小寫之檔案系統上之極端情形).
- 殘留暫存檔之取捨(R-12 4):使用端之主鍵恰以 `.<數字>-<英數>-<≤4 英數>.tmp` 結尾且其 tag 損毀時,同樣不被補掃回報;其 tag 正常者不受影響.
- 補掃之反應下限約 1 秒:偵測以每秒輪詢等待最新數據,故防抖到期後至多再一輪才釋放;測試斷言 tag 存在須用 ≥ 60000 毫秒之容許時間.
- 大小寫區分之檔案系統(Linux)上之他鍵大小寫相異 tag 之行為,於 Windows 主機只能以推論與注入替身測(`unit-tagCase` 中 4 案僅在不分大小寫之檔案系統上執行,以執行期探測決定).
- 含冒號之主鍵(如 `a:b`)在 NTFS 上已不能寫為 tag(原子寫入之暫存名遇 NTFS 資料流語法而失敗,該項列 `failed`);修前就地寫入會寫成資料流而非 tag 檔.
- `keyId` 與三個資料夾以「非空白字串」判定(`isestrNonBlank`);僅含空白之值建構即 reject.下游以 `isestr` 判斷者(`w-dwdata-builder`)曾可帶入僅含空白之值,現於此被拒(邊角行為改變).
- 掛有多個 `error` 監聽函數且不只一個失敗時,同一原錯誤依失敗者之數重複記錄(各配其自身錯誤;`reportListenerError` 逐次記 `err` 與 `err2`).
- `error` 監聽函數拋出或 reject 之值為 `undefined` 時只記原錯誤,其自身之失敗不另記(`reportListenerError` 以 `err2 !== undefined` 判有無第二個錯誤).
- 階段層級與 `coreDetect`／`coreRetake` 整體錯誤處理內之 `console.log` 未隔離:console 本身拋錯時,階段內者使該階段結束、整體者成未處理之 rejection(既有行為;逐項處理與紀錄、監聽函數之路徑已隔離).
- 逐項處理階段紀錄寫入失敗(未啟用防抖時)可能只寫成兩紀錄之一;該項列 `failed`,比對以使用端 `funGetCurrent` 為準(既有行為).
- `g_timer.mjs`、`test/unit-timer.test.mjs` 之 `funGetNew` 回傳 `itemsNow`,初值 `null`,靠 `setInterval` 1000ms 晚於設值才不踩 R-01;時序倚賴,現況穩定,未改.
- 下游自有套件(builder、ftp、tweq 系)之影響為讀碼推得、下游測試未實跑:其傳入之選項型別皆符合新驗證;唯 builder 以 `isestr` 判斷(空白字串可通過)之路徑見上.

## 驗證
- 2026-12-22(wsemi 1.9.121):最終狀態全套 463 passing／0 failing(單次,3 分 29 秒;開發中另跑多次,未做連跑 5 次與另一工作目錄);eslint 改動檔 0;JSDoc 無 ERROR;`readme-lint` 通過;`private-guard` CLEAN;修前版對新增案紅(P1–P7 各至少 1 案,合計 147 案;P8 另 1 案)、釘住案綠;任務狀態表新舊對照、修前造出之紀錄由新版續跑之比對與變異驗證經驗見 `sgud/exp/experience.md` 之本輪條目.
- 變異驗證(改動行逐點,不抽樣):段 A 184 個、段 B 之 M001–M086、B2 之 M001–M028 由實作輪跑,存活 30 個皆已處置(20 個補案後重跑全殺、10 個附可重跑證據之等價);其餘第 1170–1500 行 19 個由主控於 2026-12-22 補跑(`--at src/WDataScheduler.mjs:1170-1500`,排除狀態表案):17 被殺、2 存活(刪除階段移除與回復皆失敗時之原錯誤紀錄,刪事件名、刪主鍵欄位),含狀態表案重跑仍存活,於 `unit-delStage` D2 補「原錯誤另記 1 筆 error 紀錄,帶事件名與主鍵」之斷言後皆轉被殺.全部改動行之變異皆已跑完.
- 2026-12-09(wsemi 1.9.110):改前全套 195 passing／1 failing(舊語意之 `async` reject 案);改後全套 200 passing／0 failing(連跑 5 次,另一工作目錄再 1 次).
- 2026-11-29(wsemi 1.9.86):全套 196 passing／0 failing;單點變異 24 項皆轉紅.
- 2026-11-28(wsemi 1.9.83):全套 80 passing／0 failing;`unit-itemFail`、`unit-srLog` 對修前版 48 紅;單點變異 42 項皆轉紅.
