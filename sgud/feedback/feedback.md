# 回饋(feedback)

> 任務中發現之自有套件、全域技能、全域設定之調整與抽提提案.一條一列,只增不改;處置結果另記一列並寫明承接哪一列.
> 欄位:日期｜類別｜對象｜內容｜依據

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-11-12 | 全域技能 | role-handler-for-command-windows | 建議補一條:Git Bash 的 GNU tar 對 `C:/…` 形式路徑會把 `C` 當遠端主機而失敗,解壓 `.tgz` 須加 `--force-local`(或改用相對路徑);派工常要求解壓/安裝 npm 打包檔,此坑易重複. | 指令 `tar -xzf C:/…/wsemi-1.9.57.tgz` 輸出 `tar (child): Cannot connect to C: resolve failed`;加 `--force-local` 後成功 |
| 2026-11-26 | 全域技能 | update-pks | 建議於「升級自有套件後檢查使用端」補一條:使用端若含 worker 打包產物(如 `src/*.wk.umd.js`,base64 內嵌打包當時之 wsemi 程式),升 wsemi 後須依該庫之建置腳本重建產物,否則產物仍帶舊版 wsemi 之預設行為,測試全綠、下次發布重建時才現形;核對「上游預設改變」類遷移時,測試須對 `.mjs` 與產物各一案. | w-conver-hapi m667b2 輪:升至 wsemi 1.9.80 未改 src 時,`test/unit-checkTotalHashLevel.test.mjs` 之 `.mjs` 案紅、`.wk.umd.js` 案綠;重建後只有 `checkTotalHash.wk.umd.js` 變動(`git status`) |
| 2026-11-26 | 全域設定 | 派工共通守則(quiet-run) | 以 `--cwd <他庫>` 跑他庫之指令時,quiet-run 之 log 與 summary 落在呼叫者工作目錄之 `tmp/quiet-run/`,不在目標庫;一次跨五庫之派工使本庫 `tmp/` 混入四庫之 log,結案清理須由呼叫者統一處理.建議於守則註明此行為(或提供落在目標庫 `tmp/` 之選項),使派工書之「暫存放各庫 `./tmp/`」與實況一致. | 本輪 `quiet-run --cwd <他庫>` 之輸出行 `log=…` 皆指向本庫 `tmp/quiet-run/` |
| 2026-11-28 | 自有套件 | wsemi(`fsTaskCp`) | `fsTaskCp` 之任務狀態寫檔(`_writeKpOb`)與讀檔以空 `catch` 吞掉錯誤,寫不進去時 `set`／`remove` 不拋錯,呼叫端(本套件逐項處理之任務狀態更新)察覺不到,該項仍視為成功.建議寫檔失敗時拋錯或提供可觀察之回報(事件／回調),讀檔失敗與「無紀錄」分開. | `wsemi` 1.9.83 `src/fsTaskCp.mjs` `_readKpOb`／`_writeKpOb`(空 `catch`);本套件 `src/WDataScheduler.mjs` 逐項處理之 `otkActualSrc.set`／`otkSrc.remove` |
| 2026-11-29 | 自有套件 | w-dwdata-builder(測試) | `test/unit-syncCurrent.test.mjs` 之「比對未完成而 `msgCancel` 為空(紀錄與 console 皆拋錯)」案以 `srLog.info` 同步拋錯造情境;本套件下一版起紀錄函數之拋錯一律接住,該案轉紅.升級時改以 `change` 監聽函數於 `proc-compare` 拋錯造同一情境(沙箱複本實跑:新舊版排程器皆 31 passing). | 本庫 `sgud/rule/rulebook.md` R-06;以舊版排程器跑下游 47 passing、新版 46 passing／1 failing |
| 2026-11-29 | 自有套件 | w-dwdata-builder、w-dwdata-ftp(紀錄函數) | 兩者另有自己直接呼叫使用端 `srLog` 之處,回傳之 rejected Promise 未接住(async 紀錄函數失敗即成未處理之 rejection,Node 預設結束行程),與本套件本輪修正之缺陷同型;建議比照本套件 R-06 接住. | 讀碼(未實跑):`w-dwdata-builder` `src/WDwdataBuilder.mjs` `emitWarn`(只包同步 `try`);`w-dwdata-ftp` `src/WDwdataFtp.mjs` 之 `srLogInfo`／`srLogError`、`src/downloadFiles.mjs` 之同名包裝(`return srLog.*(…)`,呼叫端未處理回傳之 Promise) |
| 2026-11-29 | 自有套件 | w-dwdata-builder(測試;承接上列同日 `unit-syncCurrent` 之建議) | 前列建議之改寫法(`change` 監聽函數拋錯)因本套件本版隔離監聽函數而失效;改用「下載結果之項以拋錯之 `id` getter 使比對拋錯,並保留 console 拋錯」,已提交版與本版皆 31 passing,下游全套對本版 47 passing. | 下游沙箱複本實跑;本庫 `sgud/rule/rulebook.md` R-07 |
| 2026-11-29 | 自有套件 | wsemi(`evEmit`) | 監聽函數拋錯時,有 `error` 監聽者收到拋出之原值(未遮),`funLog` 路徑則遮憑證;跨套件之診斷遮罩規格要求對外 `'error'` 事件之外來值遮憑證.建議 `evEmit` 提供遮罩選項,或規格註明此程式化通道不在遮罩範圍. | `wsemi` 1.9.84 `src/evEmit.mjs`(檔頭〈通報之輸出〉段與 `emit('error', …)`) |
| 2026-11-29 | 全域技能 | role-coder-for-test(§10 變異) | 建議補一條:遞迴或迴圈類之變異一律寫成有界版(只多做一次),無界版會耗盡記憶體使 mocha worker 中止而非斷言轉紅,且可能影響同機其他工作. | 本庫實測:無界遞迴變異使 mocha worker 以離開碼 134 中止;有界版 8 案斷言轉紅 |
| 2026-11-29 | 自有套件 | wsemi(`fsTaskCp`) | 承接 2026-11-28 同對象之列:wsemi 1.9.86 起紀錄讀寫失敗拋出、紀錄資料夾不可用時建立即拋錯,本庫本日配合(R-08). | `wsemi` 1.9.86 `src/fsTaskCp.mjs`(檔頭 JSDoc);本庫 `test/unit-taskRecord.test.mjs` |
| 2026-11-29 | 全域技能 | role-coder-for-test(references/pre-red-baseline.md) | 建議補「相依升版」之修前基準取法:升版前先把舊版相依之原始碼(與測試工具所用之打包檔)存到鏡像根之 `node_modules`,否則修前紅與新舊對照只能重新下載舊版;只存 `src` 而測試以套件名匯入打包檔者整檔載入失敗,易誤讀為紅. | 本庫本日:鏡像根缺 `dist/wsemi.umd.js` 時 4 檔 `Uncaught error outside test suite`(0 passing);補檔後 55 passing/41 failing |
| 2026-12-09 | 自有套件 | wsemi(`evEmit` 之 JSDoc) | 建議〈通報〉段補明兩點:①多個 `error` 監聽函數失敗時,診斷出口每個失敗者各呼叫一次,且每次都帶同一原拋出值(使用端若兩者皆記,原錯誤會重複);②判斷「通報本身亦拋錯」應看細節有無 `err2` 鍵而非其值(`error` 監聽函數拋 `undefined` 時鍵在而值為 `undefined`). | wsemi 1.9.110 實跑:兩個失敗之 `error` 監聽函數得 2 次 `funLog`、`err` 皆為原錯誤;拋 `undefined` 者 `'err2' in detail` 為 `true` |
| 2026-12-09 | 全域技能 | dispatch-opencode(唯讀審查派工) | 建議唯讀審查類派工之範例預設帶 `continueLoopOnDeny: true`:模型偶爾呼叫一次無害之指令(如 `true`)即因權限被拒而整個工作階段結束、0 輸出,須整輪重派. | 本庫本日外審:首次 380 秒後 `errorType: 'denied'`、無任何回覆;帶該選項重派 791 秒完成 |
