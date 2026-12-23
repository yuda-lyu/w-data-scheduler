# 經驗(experience)

> 執行時之累積經驗,留給後續嘗試、執行、判斷.最新在前.

## 2026-12-22 sd1001 輪:選項嚴格讀取、刪除防抖之任務狀態順序、tag 原子寫入、大小寫(R-10～R-12、R-09 7～9)

- **先列狀態表再改程式**:刪除防抖涉及 tag(T)、完整任務(A)、觸發任務(S)三處儲存,「改順序」之正確與否只有逐格(8 種 `TAS` 起始狀態 × 7 種情境)實跑才知.做法:`tmp` 內寫傾印腳本,對修前與修後各跑一遍存成 JSON,逐格比對「第一輪後／收斂後」狀態;**不得增加卡死格**才是驗收準則(修前 6 格、修後 5 格).寫法已固化為 `test/tools/tagCell.mjs`(`runScenario`、`failOn`、`seed`、`stateOf`、`ageTag`),`test/unit-tagOrder.test.mjs` 之 56 格表即其輸出之斷言.
- **「卡死」要定義清楚**:`funRemove` 成功後使用端 `funGetCurrent` 已不再列出該筆,比對不出差異,只有補掃與復原路徑能使狀態收斂;不要把「使用端數據仍列著、重跑即收斂」算成卡死(兩者在表上以「重試」案另釘).
- **補掃與偵測並行**(補掃以 `waitFun` 每 1000ms 輪詢 `otkSrc`):每個啟用防抖之回合至少約 1 秒,且極小之 `timeToleranceRemove`(1ms、1s)使同輪補掃即釋放 tag——斷言「tag 已寫入」之案容忍值須 ≥ 60000(或改斷言事件);小值只斷言「接受且刪除成功」.整個 `unit-tagOrder` 約 3.7 分鐘即此因.
- **孤兒補寫放在主階段、且須靜默**:放在補掃會因補掃只掃 tag 而看不到「無 tag」之孤兒;放在主階段之後,舊有「讀取失敗只記一筆 error」之案(`unit-taskRecord`、`unit-maskDiag`)因補寫路徑重複記錄而紅(首跑全套 3 紅),改為讀取、判定失敗一律靜默略過、只有補寫 tag 本身失敗才記,並先判 tag 狀態再讀完整任務.
- **原子寫入改變可寫之主鍵集合**:`fsWriteTextAtomic` 之暫存檔與目標同夾,NTFS 資料流寫法(`a:b`)不能再以此寫出;`unit-tagName` 之注入 Linux 平台案(合法於 Linux、不合於 Windows 之主鍵)改斷言「該主鍵於 Windows 主機不寫出」,為已知取捨.
- **tag 狀態以實際檔名判定**:`fsIsFile` 在不分大小寫之檔案系統上對「只差大小寫之他鍵 tag」亦回 true;須 `readdirSync(fdTag).includes(主鍵)`.本機為 Windows,區分大小寫側只能以推理(`fsIsFile` 真 ⇒ 該名存在 ⇒ 'own')與同大小寫對照案(行為不變)驗證,測試以執行期探測決定是否執行不分大小寫之案.
- **修前版造夾具、新版續跑**:以修前之 `src` 製造含 3 筆待刪 tag 與兩紀錄之夾具,舊版與新版分別續跑「新鮮／已到期／再出現／變更」四情境,逐檔比對工作樹與事件,皆相同(tag 與紀錄之格式未變之直接證據).
- **變異跑法**:`mutcheck` 對全部改動行逐行變異(約 315 個,`arg-undef` 占過半),依行號分 A(1-430,10 檔測試,基準 345 案/109 秒)、B(431-1500,11 檔,基準 169 案/176 秒,以 `--grep 任務狀態表 --invert` 排除 56 格表)兩段;存活者要跑完整測試集(`--bail` 使其序列化),故每個存活者耗 107 秒(A)或 176 秒(B),被殺者多數 1 秒內、少數被檔尾慢案殺掉者 18～170 秒.A 段 184 個共 45 分 50 秒.**兩段併在同一個背景指令(`timeout` 已為上限 2 小時)被終止**:B 段跑到第 87 個時指令被殺,src 停在變異內容,以 `mutcheck --restore <輸出夾>` 還原並以 sha256 回驗;其後只對未完成之行範圍(`--at <檔>:<起>-<止>`)另跑.預估逾 115 分鐘者各段各自 detached 起跑並分段等待.
- **變異存活之分類(本輪)**:①預設值與 catch 分支(三個資料夾之預設路徑、`prepTagFolder` 之錯誤碼取捨、孤兒補寫之 `useShowLog` 與 console 輸出)——既有測試皆明給選項或不造故障,補 `unit-optDefault`(4 案)、`unit-tagRecover`(6 案)後轉被殺;②等價——預設 `0`／`null` 之唯一使用處為 `>0`／`isfun()` 守門,`let x = 初值; try { x = f() } catch { x = 初值 }` 之 catch 賦值與初始化重複(以證據腳本取自原始碼片段,跑原版與變異版比對).狀態表案在變異分段時被排除,其所能殺之存活者(完整任務是否存在之判定)以專用案補在快檔,免以數分鐘之表重跑.

## 2026-12-09 wsemi `evEmit` 改為逐一派發(R-07,配合 wsemi 1.9.110)

- **相依之派發語意改變時,舊語意不只在紅掉的那一案**:全套只紅 1 案(舊案斷言 `async` reject 使行程非 0 離開),而「拋錯者之後之監聽函數不被呼叫」寫在 JSDoc、README、帳本與測試夾具之註解而沒有斷言,測試照綠;須另以字樣搜尋,並補斷言新行為之案.
- **打包檔就是修前版**:`dist/w-data-scheduler.umd.js` 內嵌打包當時之 wsemi,舊版相依不在本機快取時,在鏡像根以墊片 `src/WDataScheduler.mjs` 轉出打包檔之預設匯出,即得「已發布版」之行為(不連網、不碰他套件).
- **同一原因,升相依不等於使用端行為已變**:走 `main`(打包檔)者要等本套件重建發布;直接匯入 `src/` 者裝到新 wsemi 即變.
- **reject 之通報晚於同次派發之同步通報**,且派發之間無 `await` 時兩次派發之通報可交錯;斷言以各訊息之筆數比對,不逐位釘順序.

## 2026-11-29 紀錄失敗回報、tag 檔名檢查(R-08、R-09,配合 wsemi 1.9.86)

- **相依改為「建立即拋錯」時,先查拋錯落在哪一層**:`fsTaskCp` 原在 `coreDetect` 內建立,升版後拋錯只讓 `coreDetect` 結束,補掃仍以 `waitFun` 等 `otkSrc`(預設 200 次×1000ms)才放棄,`end` 遲遲不送且結果看似空輪(實測 8 秒未送達).改在建構期建立,`buildSrc` 留原處以保時序.
- **`WDataScheduler` 是 async 函數**:建構期拋錯以回傳 Promise 之 reject 呈現,探測腳本漏 `await` 會看到 `ev.on is not a function` 而非該拋錯.
- **升相依之版本前先存舊版副本**:修前紅與新舊對照需要舊相依;升版前複製 `node_modules/wsemi/{src,package.json}`,鏡像根放 `node_modules/wsemi`;測試工具 `import w from 'wsemi'` 還需 `dist/wsemi.umd.js`(缺了整檔載入失敗).
- **平台以暫換 `process.platform` 注入**(`Object.defineProperty`,`isFileName` 每次呼叫讀取);注入期間用來決定斷言分支之「主機是否 Windows」須在注入前取得,否則分支判錯.
- **只有 `isPathInside` 抓得到之案**:tag 資料夾給磁碟機相對路徑(`C:`,解析為工作目錄而組得之路徑落在磁碟根);主鍵取磁碟根下既有之資料夾名,使檢查失效時寫檔只會 `EISDIR`、不建檔.
- **「檢查之值即使用之值」之測法**:使用端函數把主鍵改成「第 n 次讀取起回另一值」之 getter,掃 n=1..N,任一讀取點資料夾外之檔皆不得被寫刪;不依賴實作讀了幾次.另需一案直接改值(非 getter),事前判定改用呼叫前之 `id` 才會轉紅.
- **補掃「移除紀錄」與「刪 tag」之順序**:紀錄寫入會拋錯後,先刪 tag 再移除紀錄之舊順序使失敗之 tag 消失而不再重試;改先移除紀錄、刪 tag 失敗時還原.
- **Windows 上含 `:` 之主鍵值**寫成他檔之資料流,舊版照列成功;列舉 tag 資料夾只看得到基底檔名.
- 新舊對照工具放 `tmp/<案名>/cmp/`:固定情境跑舊版(含舊 wsemi)與新版,比事件、紀錄、console、結果與整個工作樹;先以舊版跑兩次校準、再以多寫一檔、少寫一檔、改一個數字驗工具.

## 2026-11-29 監聽函數隔離、時間檢查、新增路徑釋放(R-04、R-07)

- **`evEmit` 之 `funLog` 細節已遮憑證**(實讀與實測 wsemi 1.9.84):`detail` 為 `{ event, err }`(`error` 監聽函數亦拋錯時另有 `err2`),錯誤物件保型、字串亦遮;監聽 `error` 事件者收到的是**原值**.自己再遮一次為等價死碼.
- **加通用隔離層使舊保護成死碼**:派發改 `evEmit` 後,逐項處理原有之 `srLogInfoItem`／`safeCall(srLogError)` 不再有可觀察差異(對應變異存活),刪除並把變異改指各派發站.
- **隔離監聽函數後,以「監聽函數拋錯」造故障之手法失效**:`coreDetect` 整體 catch 改以暫換 dayjs 原型之 `format`(第 1 次呼叫拋錯)觸發;下游測試要「比對未完成」改用拋錯之 `id` getter.
- **遞迴類變異要有界**:「在監聽錯誤紀錄內再派發 `change`」之無界版使子行程耗盡資源、mocha worker 以離開碼 134 中止;改為只多派發一次即可乾淨轉紅.
- **`istimeTZ` 只收秒精度**:`toISOString()`(含毫秒)與只有日期皆為 false;`now2str` 之輸出為 true.

## 2026-11-29 補掃逐 tag 隔離、憑證遮罩、紀錄函數失效隔離(R-04～R-06,排程第 709、710、724 項)

- **`maskDiagText` 對非字串原樣回傳**:`console.log(err)` 若改成 `console.log(maskDiagText(err))` 等於沒遮;物件類錯誤須用 `maskDiagErr`(無應遮者回原物件,故一般錯誤之輸出不變).
- **V8 之 JSON 解析錯誤訊息會帶入檔案內容片段**(過長者截為 `"…"...`),tag 檔若含憑證樣式亦會進訊息;測試要斷言完整遮罩結果時,夾具內容取十數字元以內.
- **造出各錯誤出口之法**:`coreDetect` 之整體 catch——`change` 監聽函數只在 `start` 事件拋錯(全部事件都拋則錯誤處理內再拋而成未處理之 rejection);比對 catch——資料項之 `id` 以拋錯之 getter;補掃整體 catch——暫換 `fs.readdirSync`(僅對 `fdTagRemove`)拋錯;補掃逐 tag——暫換 `fs.readFileSync`(僅對該 tag 檔).
- **共用語料接線**:`import corpus from 'wsemi/src/_diagCases.mjs'`,以 `c.make(ctx)` 之值由使用端函數拋出,console 引數交 `corpus.verify(c, out, ctx)`;本套件未登錄秘密,只有依憑證樣式與憑證鍵名之 wire 案(T07、K09、R01)適用.
- **未處理之 rejection 以子行程觀察**(沿用 Node 預設,離開碼即判定),結果於 `beforeExit` 輸出:行程被未處理之 rejection 結束時沒有輸出;mocha 行程內觀察會與其自身之處理器交纏.
- **紀錄函數之同步拋錯隔離改變了下游可用之「造故障」手法**:原以 `srLog.info` 拋錯使比對階段中止之下游測試,改版後須改用 `change` 監聽函數拋錯(階段層級仍會中止).
- **補掃之 `waitFun` 以 1000ms 輪詢等 `otkSrc`**,故 `timeToleranceRemove > 0` 之每輪至少約 1 秒;補掃測試單案約 3 秒屬正常.
- **變異驗證**(鏡像根 `tmp/<案名>/mirror/{src,test}`,腳本以完整字串錨點且核對出現次數;逐站拿掉遮罩以「第 n 次出現」指定):修前紅＋38 項變異一次全數轉紅.

## 2026-11-28 逐項處理單項失敗不中止本輪(R-03,Gitea #216 §2)

- **逐項回呼不得向 `pmSeries` 拋錯**:`pmSeries` 遇 reject 即停,其後各項靜默略過(且被 `stageMain().catch(() => {})` 吞掉).紀錄通道(srLog、change 監聽函數、console)同步拋錯亦同,逐項階段之紀錄須隔離.
- **彙總 warn 事件不需另包隔離**:其後只剩 `return null`,呼叫端已 `.catch` 吞錯,包與不包行為相同(變異存活,判等價後移除包裝).
- **造出「任務狀態更新失敗」之法**:資料含 BigInt 於比對(`ltdtDiffByKey` 內 `JSON.stringify`)即拋,不能放在 `funGetNew`;改由 `funAdd`／`funModify` 改動所收物件(加 BigInt),使其後 `JSON.stringify(v)` 拋錯.刪除側以防抖下該 id 之刪除 tag 路徑先建成資料夾(寫檔 EISDIR).
- **本套件察覺不到任務狀態寫檔失敗**:wsemi `fsTaskCp` 之寫檔包在 try/catch 內,寫不進去不拋錯,該項仍列 `success`.
- **刪除防抖之補掃(`coreRetake`)仍是遇錯即停**:任一 tag 檔內容不可解析(`JSON.parse` 拋錯)使其後 tag 每輪不處理;非 add／modify／remove 之逐項處理,本輪未改(讀碼推得,未實跑).
- **下游影響實測**:以暫存複本(只複製檔案、自建 `node_modules/w-data-scheduler`)跑直接使用本套件之下游套件測試,修前版全綠、修後版其 srLog 測試 5 案因斷言舊事件序列(`cancel-stage-main`／`cancel-stage-beforeEnd`)而紅;下游程式碼沒有任何一處依賴「遇錯即停」.
- **行尾**:`src/`、`test/` 之 `.mjs` 與 `sgud/` 在工作樹為 LF、README 為 CRLF;以 Git Bash `grep -c $'\r'` 量行尾會誤判(全部行都符合),改以位元組層計數.

## 2026-11-26 wsemi 1.9.80 列舉函數第 2 參數改為 opt(R-02)

- **行為層分不出第 1 層與窮舉時,以 I/O 為可觀察量**:`coreRetake` 掃的是平放 tag 之資料夾,子層之檔名不對應任何 tag,故第 1 層與窮舉之補掃結果(釋放哪些 tag、發哪些事件)完全相同,既有 `unit-timer`(走完整防抖流程)兩者皆綠.改以 `fs.readdirSync` 之呼叫路徑區分:wsemi 以 Node 內建 `fs` 物件注入,測試端 `import fs from 'fs'` 為同一物件,暫時換掉 `fs.readdirSync`(記錄路徑後轉呼叫原函數,`finally` 還原)即可,不必替身化 `fsTreeFolder`.另加「spy 自檢」案:同一個 spy 對 wsemi `fsTreeFolder` 之窮舉與 `{ levelLimit: 1 }` 各量一次,證明該可觀察量有鑑別力.
- **修前紅形狀**:舊寫法(第 2 參數為數字 1)於 wsemi 1.9.80 下不是主流程報錯,而是補掃階段拋 `invalid opt`,以 `type: 'error'`、`event: 'proc-coreRetake'` 之 change 事件呈現,刪除 tag 靜默不再釋放;`useShowLog: false` 可避免修前紅時之 console 噪音.
- **防抖容許值取太短,新增之 tag 於同一輪就被釋放**:實測容許值取 1000ms 時,第 2 輪(新增 tag 之該輪)結束後 tag 檔已不存在(修後版本才出現;修前版本補掃拋錯而掩蓋).推測原因:tag 檔之 `time` 以 `now2str()` 寫入(格式至秒),`checkTagCore` 以 `timeNow.diff(ts)` 與容許值比較,時間被向下取整至秒,最多多出近 1 秒(未單獨實測確認).測試改取長容許值(60 秒),並於第 3 輪前把 tag 檔之 `time` 改寫為過去之固定時間,不以延時等待;另斷言第 2 輪無 `proc-retake-remove` 事件.
- **變異驗證**(鏡像根 `tmp/<案名>/mirror/{src,test}`,只複製檔案,裸名匯入向上解析至 repo 根 `node_modules`;腳本於鏡像注入後以 `quiet-run --lock --cwd <鏡像根>` 跑 mocha):對照(原碼)綠;改回舊式數字、省略、`{ levelLimit: 2 }`、`{ levelLimit: null }`、`{}`、`{ levelLimit: 0 }` 共 6 項皆轉紅(數字者因 `proc-coreRetake` error 事件,其餘因補掃讀了子夾).

## 2026-11-12 `funGetNew`／`funGetCurrent` 回傳型別檢查(R-01)

- **新舊 wsemi 的差異要實測,不憑文件**:以 `npm i <wsemi 打包檔>.tgz --no-save` 裝新版後,直接呼叫 `ltdtDiffByKey(undefined|null|'x'|1, [...], 'id', { withInfor: false })` 兩個方向皆回 `{ del: [], add: [], same: [], diff: [] }`;但 `{}` 與單筆資料物件**不是**空結果(物件視為單筆,經 `haskey` 濾除後,`{}` 當作舊者→新者全列 add、當作新者→舊者全列 del).故本套件改以 `isarr` 擋(物件一律拒收),不依賴 wsemi 的判斷.
- **修前實測**:`funGetCurrent` 回 `undefined` 時(新 wsemi)事件為 `proc-compare … numAdd: 0` 後 `cancel-stage-main: no difference`,即靜默不同步;`funGetNew` 回 `undefined` 時為 `cancel-stage-main: no data`(訊息與實情不符).
- **檢查位置**:放在各函數自己的 `try` 內、`save` 之前並 `throw`,即可沿用既有 `catch`(`console.log(err)`〔`useShowLog`〕＋`srLogError`＋`msgExit`)與後續 `cancel-stage-main`／`cancel-stage-beforeEnd`／`end` 事件序列,不新增分支.
- **測試設計**:事件序列以整段 `deepEqual`(去除時間欄位)比對,同時比 srLog.error／srLog.info;`calls` 計數確認 `funGetCurrent` 於 `funGetNew` 非陣列時未被呼叫、三個連動函數皆 0 次;臨時資料夾放 `test/_tmp/funGetReturn/<案>/`,`after` 刪除.
- **變異驗證**:不動 repo 內 `src`——把 `src/WDataScheduler.mjs` 與測試檔複製到 `tmp/ds-sched/mut/{src,test}`(`wsemi` 由上層 `node_modules` 解析),在副本字串取代後以 mocha 跑,結果 15/15 被抓(含兩處檢查皆移除＝修前,15 failing／2 passing).變異項:移除任一檢查、弱化為 `!q`／僅 `undefined/null`／`typeof !== 'object'`、訊息帶值、訊息互換、非陣列視同 `[]`、`[]` 誤判為錯誤.
- **Windows 解壓**:Git Bash 的 GNU tar 對 `C:/...` 當遠端主機(`Cannot connect to C: resolve failed`),須加 `--force-local`.
- **下游盤點結論(2026-11-12)**:直接消費本套件者只有 `w-dwdata-builder`(`funDownload` 當 `funGetNew`、`funGetCurrent` 原樣轉交);`w-dwdata-tweq`／`tweqod`／`ftp`／`tweqmp` 之預設 `funDownloadDef`／`funGetCurrentDef` 皆回陣列(lodash `map`／`values`、`[]` 初值累加).
