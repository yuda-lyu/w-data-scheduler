# 規則帳本:tag 檔之寫入與狀態

本檔為 `rulebook_tag.md` 之分冊(2026-12-30 起,只搬移),總說明與〈分冊索引〉見 `rulebook.md`.所引之條號與節依〈分冊索引〉找到所在之檔.

## R-12 tag 之原子寫入

**規則**
1. `addTagCore` 以 wsemi `fsWriteTextAtomic(fp, JSON.stringify({ time: now2str(), hash, idSrc }), { createParent: false })` 寫入,結果以 `chkFsResult(r, 'failed to write tag file')` 檢查(固定訊息,系統錯誤碼設於 `code`);檔名為主鍵,內容為 `{"time":"YYYY-MM-DDTHH:mm:ss±…","hash":"","idSrc":"<64 碼十六進位>"}`(三欄依此順序,無其他空白;`idSrc` 為來源識別,見 R-13 5,1.0.107 以前所寫者無此欄位).
2. 不另建父夾(`createParent: false`):父夾由建構期之 `prepTagFolder` 保證(R-10 5);父夾事後被移走時寫入失敗並報固定訊息,不在別處重建.
3. 寫入以同夾暫存檔 `<目標>.<pid>-<時間戳 base36>-<隨機碼 ≤4>.tmp` 再改名取代;中途結束可在 `fdTagRemove` 留下暫存檔,補掃(第 1 層列舉,R-02 4)對其:檔名符合 `reTmpTagName = /\.\d+-[0-9a-z]+-[0-9a-z]{0,4}\.tmp$/` 且觸發任務紀錄內無同名之主鍵者,**於讀取內容之前即略過**(不讀取、不警告、不報錯、不刪除、不改寫;2027-01-01,so2061):其內容可能已寫完整,他來源所留者讀取後會每輪發 `foreign-tag` 之警告.觸發任務紀錄讀不到者同樣略過.
4. **取捨**(已知,列 `state.md`):符合暫存檔樣式之**合法主鍵**(使用端之主鍵恰以 `.<數字>-<英數>-<≤4 英數>.tmp` 結尾)於觸發任務紀錄內者,其 tag 照常處理(到期釋放、他來源之警告);若其 tag 損毀則不被回報(逐 tag 之 `catch` 內以同一樣式略過).此取捨換得「中途結束之暫存檔不使補掃每輪報錯」.
5. 暫存檔不在逐項處理路徑被列舉或刪除;內容已寫完整而未改名之暫存檔,補掃亦不因其「觸發任務已不在」而刪除(規則 3 先行略過;代價:主鍵恰符合此樣式者,其觸發任務已不在之 tag 不會被刪除);不新增清理暫存檔之行為(殘留由使用端或維運處理,未列入規則).

**why**:修前以 `fsWriteFile` 就地覆寫 tag:寫到一半中斷留下截斷之 tag,補掃每輪回報無法解析且永不釋放(R-04),須人工介入;原子寫入使 tag 要嘛是舊內容要嘛是完整新內容.

**站點全集**(盤點指令:Grep `fsWriteTextAtomic|fsWriteFile|reTmpTagName|chkFsResult\(` 於 `src/WDataScheduler.mjs`;2026-12-28 實跑)
- `fsWriteTextAtomic` 呼叫 1 站(`addTagCore`;其餘命中為 `import` 1、JSDoc 1、註解 2);`fsWriteFile` 0 站(已不使用);`reTmpTagName` 命中 4 列＝註解 1、定義 1、補掃使用 2(讀取前之略過、失敗之略過);`chkFsResult(` 6 站(`prepTagFolder` 建立資料夾、列舉 tag 資料夾、取 tag 之狀態〔R-14〕、讀 tag、寫 tag、刪 tag)

**判準**:`test/unit-tagAtomic.test.mjs`(12 案)全綠;植入「改回就地寫入／`createParent: true`／內容或檔名改動／不檢查寫入結果／`reTmpTagName` 拿掉或放寬至非暫存檔名／靜默略過改為刪除該檔／釋放重試數放大(`retries: 1` 改為預設)」皆須轉紅.

**測試對照**:`test/unit-tagAtomic.test.mjs`——格式逐位元組、寫入中斷(暫換 `fs.writeFileSync` 於暫存檔寫半)不留截斷之 tag、父夾不存在不被建立、殘留暫存檔不逐輪回報且不被刪除、內容完整之暫存檔(他來源所寫、已到期)不讀取亦不警告、合法主鍵之位置為他來源之 tag 者照常警告、損毀之真 tag 仍回報、合法主鍵符合暫存檔樣式之處理、取捨之釘住案、釋放遇 `EBUSY` 重試 1 次內完成(兩次 `unlink`、< 100 毫秒)、新增階段釋放遇 `EIO` 之固定訊息.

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
5. **例外**:錯誤碼為 `ENAMETOOLONG`(tag 檔之名稱或路徑超過檔案系統上限)者為 `'none'`,由 `fsGetEntryKind` 之選項 `tooLongAsNone: true` 判定,不自行判讀錯誤碼,亦不計算長度(上限依平台與檔案系統而異,且計位元組或字元不一).這樣的 tag 不可能存在,重試亦不會改變;主鍵值來自使用端數據,當成讀不到會使該主鍵之 `funRemove` 永不被呼叫.其餘處置與無 tag 者同:`funRemove` 之後寫不入 tag,該項列 `failed`(`failed to update task state`),error 事件之訊息為 `failed to write tag file`,紀錄保留,其後每輪由收斂步驟再試並記 error(`state.md` 已知缺口).

**why**:讀不到狀態者當成沒有 tag 時(實測):待刪中之 tag 被以現在時間重寫,到期後仍不釋放;只差大小寫之他鍵 tag 被覆寫;該類他鍵 tag 存在時仍呼叫 `funRemove`;補掃先移除觸發任務而 tag 未刪,仍發出 `release-tag` 與 `done`.

**站點全集**(盤點指令:Grep `fsIsFile|fsIsFolder|fsGetEntryKind|existsSync|statSync` 於 `src/`;2026-12-28 實跑)
- `fsGetEntryKind(` 1 站(`getTagInfo`),已套;其呼叫者見 R-09
- `fsIsFile`、`fsIsFolder` 各 0 站(只餘已停用之註解各 1 列);`existsSync`、`statSync` 0 站
- 資料夾之可用性由 `fsCreateFolder` 之結果物件判定(R-10 5),列舉與讀取之失敗由 `readTagNames`、`fsReadJson` 回報(R-02、R-04),不在本規則

**判準**:`test/unit-tagState.test.mjs` 全綠;植入「改回 `fsIsFile`／讀不到者回 `'none'` 或 `'other'`／訊息帶路徑或不帶 `code`／收斂步驟接住後略過或以 `'none'` 續行／拿掉過長之例外／過長者回 `'other'`／例外改以主鍵之字元數判定」皆須轉紅.

**測試對照**:`test/unit-tagState.test.mjs`——五個呼叫處(`releaseTagCore` 分收斂、回復、新增、補掃)各以替身令該次 `fs.lstatSync` 拋 `EPERM`、`EBUSY`:固定訊息與 `code`、tag 內容不變、不回報已釋放、下一輪自行補做;只差大小寫之他鍵 tag 不被覆寫(限不分大小寫之檔案系統);其餘主鍵照常;取消待刪不記錄;只有 tag 者只記 1 次;八種起點狀態 × 四種數據情形逐一令第 k 次與每次失敗,其後各輪與未曾失敗者相同;真的不存在之對照;主鍵過長(真檔案系統之路徑上限、以替身模擬單一名稱上限)者 `funAdd` 成功列入成功、`funRemove` 被呼叫、其餘主鍵照常、再次出現時照常新增.`test/unit-leftTag.test.mjs`——再現時讀不到狀態者該項列 `failed`,其後真正缺漏時須等滿容許時間.
