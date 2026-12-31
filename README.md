# w-data-scheduler
A scheduler for data.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-data-scheduler.svg?style=flat)](https://npmjs.org/package/w-data-scheduler) 
[![license](https://img.shields.io/npm/l/w-data-scheduler.svg?style=flat)](https://npmjs.org/package/w-data-scheduler) 
[![npm download](https://img.shields.io/npm/dt/w-data-scheduler.svg)](https://npmjs.org/package/w-data-scheduler) 
[![npm download](https://img.shields.io/npm/dm/w-data-scheduler.svg)](https://npmjs.org/package/w-data-scheduler) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-data-scheduler.svg)](https://www.jsdelivr.com/package/npm/w-data-scheduler)

## 定位
比對新舊數據,依新增、修改、刪除驅動任務之工具

## 何時用 / 不適用
- 適用:由外部定時觸發,取得來源清單與本端清單後逐項呼叫 `funAdd`、`funModify`、`funRemove`
- 適用:單一項目失敗不可中斷整輪,結束事件須回報成功與失敗之項目
- 不適用:定時觸發本身(每呼叫一次只執行一輪),請由外部排程提供
- 不適用:刪除須延後確認者(`funRemove` 於偵測到缺漏之當輪即呼叫;`timeToleranceRemove` 只延後移除觸發任務紀錄)
- 不適用:來源全部清空時要逐項刪除者(`funGetNew` 回傳空陣列時整輪取消)
- 不適用:資料之單向同步請用 w-data-syncer;分階段抓取與去重請用 w-data-pipeline;任務狀態紀錄與告警請用 w-sysstate
- 不適用:同一組任務紀錄資料夾同時執行多輪(同一行程內後到之輪取消;不同行程須由外部排程避免)
- 不適用:多個數據來源共用同一組任務紀錄資料夾(兩份清單皆無之主鍵,其紀錄會被移除)或共用同一個 `fdTagRemove`(同主鍵之項目會互相等候),三個資料夾請每個來源各給一組
- 不適用:一輪有數千筆以上且每筆處理極快者:每筆新增與修改各重寫任務紀錄 3 次、刪除 2 次(使中途中斷之輪不重做已完成者),每次重寫整份檔案,故每筆耗時隨紀錄總筆數增加.實測(NTFS 固態硬碟,每筆資料約 100 位元組)每筆新增或修改於紀錄 200 筆時約 10～15 毫秒、2,000 筆約 16 毫秒、5,000 筆約 32 毫秒,刪除於 2,000 筆約 15 毫秒、5,000 筆約 23 毫秒,主機忙碌時可達數倍;每筆含下載或寫入資料庫者,此時間通常可忽略
- 使用端函數(funGetNew、funGetCurrent、funAdd、funModify、funRemove、funAfterStart、funBeforeEnd)須自帶時限:永不完成者該輪不會結束,同一行程內使用同一組資料夾之後續各輪皆取消

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WDataScheduler | [opt], [opt.keyId], [opt.fdTagRemove], [opt.fdTaskCpActualSrc], [opt.fdTaskCpSrc], [opt.srLog], [opt.useShowLog], [opt.funGetNew], [opt.funGetCurrent], [opt.funAdd], [opt.funModify], [opt.funRemove], [opt.funAfterStart], [opt.funBeforeEnd], [opt.timeToleranceRemove], [opt.eventNameProcCallfunGetNew], [opt.eventNameProcCallfunGetCurrent], [opt.eventNameProcCompare], [opt.eventNameProcAddCallfunAdd], [opt.eventNameProcDiffCallfunModify], [opt.eventNameProcRemoveCallfunRemove], [opt.eventNameProcCallfunAfterStart], [opt.eventNameProcCallfunBeforeEnd], [opt.eventNameProcCoreDetect], [opt.eventNameProcRetakeRemove], [opt.eventNameProcCoreRetake] | 基於檔案之數據變更驅動任務建構器 |

<!-- wpt:api:end -->

## Installation

### Using npm(ES6 module):
```alias
npm i w-data-scheduler
```

#### Example:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-data-scheduler/blob/master/g.mjs)]
```alias
import w from 'wsemi'
import WDataScheduler from './src/WDataScheduler.mjs'

//fdTagRemove
let fdTagRemove = './_tagRemove'
w.fsCleanFolder(fdTagRemove)

//fdTaskCpActualSrc
let fdTaskCpActualSrc = './_taskCpActualSrc'
w.fsCleanFolder(fdTaskCpActualSrc)

//fdTaskCpSrc
let fdTaskCpSrc = './_taskCpSrc'
w.fsCleanFolder(fdTaskCpSrc)

//funGetNew
let funGetNew = async() => {
    let items = [
        {
            'id': '114115',
            'hash': 'abc',
        },
        {
            'id': '114116',
            'hash': 'def',
        },
    ]
    return items
}

//funGetCurrent
let funGetCurrent = async() => {
    let items = [
        {
            'id': '114115',
            'hash': 'abc',
        },
    ]
    return items
}

//funRemove
let funRemove = async(v) => {
    //do somethings
}

//funAdd
let funAdd = async(v) => {
    //do somethings
}

//funModify
let funModify = async(v) => {
    //do somethings
}

let opt = {
    fdTagRemove,
    fdTaskCpActualSrc,
    fdTaskCpSrc,
    funGetNew,
    funGetCurrent,
    funRemove,
    funAdd,
    funModify,
}
let ev = await WDataScheduler(opt)
    .catch((err) => {
        console.log(err)
    })
ev.on('change', (msg) => {
    delete msg.type
    delete msg.timeRunStart
    delete msg.timeRunEnd
    delete msg.timeRunSpent
    console.log('change', msg)
})
// change { event: 'start', msg: 'running...' }
// change { event: 'proc-callfun-getNew', msg: 'start...' }
// change { event: 'proc-callfun-getNew', num: 2, msg: 'done' }
// change { event: 'proc-callfun-getCurrent', msg: 'start...' }
// change { event: 'proc-callfun-getCurrent', num: 1, msg: 'done' }
// change { event: 'proc-compare', msg: 'start...' }
// change {
//   event: 'proc-compare',
//   numRemove: 0,
//   numAdd: 1,
//   numModify: 0,
//   numSame: 1,
//   msg: 'done'
// }
// change { event: 'proc-add-callfun-add', id: '114116', msg: 'start...' }
// change { event: 'proc-add-callfun-add', id: '114116', msg: 'done' }
// change { event: 'end', msg: 'done' }
```

## 用法
來源比本端多一筆時,只呼叫一次 `funAdd`(任務狀態資料夾預設建於工作路徑下):

```alias
import WDataScheduler from 'w-data-scheduler'

let added = []
let ev = await WDataScheduler({
    funGetNew: async () => [{ id: 'a', hash: '1' }, { id: 'b', hash: '2' }], //來源端目前之清單
    funGetCurrent: async () => [{ id: 'a', hash: '1' }], //本端已有之清單, 首次執行須回傳 []
    funAdd: async (v) => {
        added.push(v.id)
    },
    funModify: async (v) => {},
    funRemove: async (v) => {},
})

//每呼叫一次執行一輪, 結束時發出 end 事件
ev.on('end', (r) => {
    console.log(r.success)
    // => { add: [ 'b' ], modify: [], remove: [] }
    console.log(added, r.failed)
    // => [ 'b' ] []
})
```

## 已知限制
- 內容是否相同依各筆數據之 `JSON.stringify` 結果比對(欄位順序不同視為相同):`NaN`、`Infinity`、`-Infinity` 與 `null` 視為相同,`-0` 與 `0` 相同,值為 `undefined` 者與沒有該欄位相同,`Map` 與 `Set` 之內容、函數不列入比對.須分辨者請先轉為字串等可由 JSON 表示之值
- 各筆數據須能轉為 JSON.含 `BigInt`、循環參照、巢狀過深,或其 `toJSON` 拋錯者:該主鍵同時在兩份清單時整輪取消(不只略過該筆),`error` 事件指出是哪一份清單與主鍵;只在最新清單時於 `funAdd` 成功後該項失敗(巢狀過深者視深度可能不失敗)
- `fdTagRemove`、`fdTaskCpActualSrc`、`fdTaskCpSrc` 為相對路徑者(含預設),以呼叫 `WDataScheduler` 當時之工作目錄為準,其後以 `process.chdir` 切換工作目錄不影響該輪
- `fdTagRemove` 須放在保留檔名原字元之檔案系統(NTFS、ext4、APFS 皆是);主鍵只差 Unicode 正規化形式者視為不同主鍵
- 啟用 `timeToleranceRemove` 時,`fdTagRemove` 與 `fdTaskCpActualSrc` 須在同一磁碟機或同一網路分享之下,搬移整個專案後才認得先前之刪除 tag;否則搬移後須自行刪除 `fdTagRemove` 內之舊 tag(待刪者重新起算容許時間)

## Breaking changes

### Relative folders are fixed at the time of the call
Applies to the release after 1.0.109.

- **Before**: when `fdTagRemove`, `fdTaskCpActualSrc` or `fdTaskCpSrc` is a relative path (the defaults are), the records and the delete tags were read and written relative to the working directory at that moment. A `process.chdir` during a round moved them to other folders.
- **Now**: the three folders are fixed relative to the working directory at the time `WDataScheduler` is called. On Windows, `fdTagRemove` given as a drive letter only (such as `C:`) is the current folder of that drive and can be used like any other folder; before, deletions were done there without waiting.
- **Migration**: nothing to change, unless your code changes the working directory during a round and expects the folders in the new place. Then change it before the call, or give absolute paths.

### A delete tag is only released when the file itself was deleted
Applies to the release after 1.0.109. Only with `timeToleranceRemove > 0`.

- **Before**: when a tag file disappeared just before its deletion, `release-tag` was reported (and `done` by the retake). On a file system that ignores letter case, a tag file that was renamed during the round to a key that differs only by letter case was deleted.
- **Now**: the real name of the file is checked right before the deletion. A file that has another name is kept. In both cases, and when the name can not be read, the `warn` event with `msg: 'tag file changed or disappeared after it was checked, not released'` is reported instead of `release-tag` and `done`.
- **Migration**: nothing to change, unless you count these events.

### Temporary files left in `fdTagRemove` are not read
Applies to the release after 1.0.109. Only with `timeToleranceRemove > 0`.

- **Before**: when a process ended while it wrote a tag, a temporary file (`<key>.<pid>-<time>-<random>.tmp`) could be left in `fdTagRemove`. Its content was read in every round, and the `foreign-tag` `warn` event was reported when another source had written it.
- **Now**: such a file is neither read, reported nor deleted, unless the task records of `fdTaskCpSrc` have a key with exactly this name.
- **Migration**: nothing to change.

### A key that can not be a delete tag file name is removed without waiting
Applies to the release after 1.0.108. Only with `timeToleranceRemove > 0`.

- **Before**: a key that can not name a file (for example with `/`, or on Windows a reserved device name or a name that ends with a dot) can not have a delete tag. `funAdd` and `funRemove` were called for such an item, but then it failed with `failed to update task state`. Records that it already had (written by `funModify`, or in rounds with `timeToleranceRemove` 0) were never removed, and nothing was reported once the item was in neither list, so the readers of `fdTaskCpSrc` did not receive the removal.
- **Now**: such an item is handled as with `timeToleranceRemove` 0. The other items still wait.
  - `funAdd` succeeded: both records are written and the item is listed in `success.add`.
  - `funRemove` succeeded: the trigger record and then the record of the full task are removed in the same round, the item is listed in `success.remove`, and one `warn` event is emitted (also given to `srLog.warn`): `{ event: 'proc-remove-callfun-remove', id: 'a/b', msg: 'key value can not be used as a tag file name, removed without waiting' }`.
  - Records of such a key that is in neither list, for example left by an earlier version, are removed in the first round (`remove-record`). When a trigger record is removed, the same `warn` is emitted with `event: 'proc-retake-remove'` and `from: 'debounce'`.
  - Keys that differ only by letter case are not part of this change.
- **Migration**: when every removal must wait, use keys that are valid file names (for example, encode them in `funGetNew` and `funGetCurrent`; changing a key makes the item appear as removed and added again). If your code expects these items in `failed`, read `success` or the `warn` event instead.

### `error` events and records carry `httpStatus`
Applies to the release after 1.0.108.

- **Before**: of the fields of the original error, only a string `code` was in the `error` events and in the records given to `srLog.error`. The HTTP status of a failed download, for example 401 or 503, was not in them.
- **Now**: when the original error has an integer `httpStatus`, the event and the record have the same `httpStatus`, next to `code`. A string such as `'401'`, any other value and the `cause` of the error are not used. When `opt.keyId` is `'httpStatus'`, that field keeps the key value of the item, as with `'code'`; the other of the two fields is still included. The entries of `failed` are unchanged.
- **Migration**: allow the extra field if you compare whole event objects.

### An event names the row that can not be converted to JSON
Applies to the release after 1.0.108.

- **Before**: when a row in both lists could not be converted to JSON (for example it has a `BigInt` or a circular reference), the round was canceled and the `error` event had only the message of the JavaScript engine, without the key. That message could contain field names of the row.
- **Now**: the round is still canceled as a whole. The `proc-compare` `error` event has the key of the first such row, and `msg` is `a row of funGetNew can not be converted to JSON` or `a row of funGetCurrent can not be converted to JSON`. The content of the row is not included. The `error` event of a single item whose row can not be converted has the same `msg`.
- **Migration**: compare with the messages above if you match the text of these errors.

### `release-tag` is only reported when a tag was deleted
Applies to the release after 1.0.108. Only with `timeToleranceRemove > 0`.

- **Before**: when a tag file was replaced by a tag of another source, or disappeared, between its check and its deletion, nothing was deleted, but `release-tag` was still reported, and `done` by the retake.
- **Now**: a `warn` event with the key and `msg: 'tag file changed or disappeared after it was checked, not released'` is reported instead, and the retake does not report `done` for that key.
- **Migration**: nothing to change, unless you count these events.

### Each source needs its own `fdTagRemove`, and a delete tag records which source wrote it
Applies to the release after 1.0.107. Only with `timeToleranceRemove > 0`.

- **Before**: when several sources used the same `fdTagRemove`, one source could delete the tag of another source that has the same key. The trigger record of the removed item was then released late or never, so the readers of `fdTaskCpSrc` did not receive the removal. The documentation did not say that the folder must not be shared.
- **Now**: use one `fdTagRemove` for each source, like the two folders of the task records. A tag file has one more field: `{"time":"…","hash":"","idSrc":"…"}`. `idSrc` is a hash of where `fdTaskCpActualSrc` lies relative to `fdTagRemove`; it does not contain the path, and it stays the same when the whole project is moved, provided that both folders are on the same drive or the same network share.
  - When the folder is shared by mistake, a tag of another source is not deleted, rewritten or released; its own source releases it.
  - A round that finds such a tag emits one `warn` event `{ event: 'foreign-tag', msg: 'fdTagRemove has tag files of another source, use one folder for each source' }` (also given to `srLog.warn`). It does not list the keys.
  - A removed item whose key already has a tag of another source fails with `failed to update task state` before `funRemove` is called (the `error` event has `msg: 'tag file of this key belongs to another source'`). It is tried again in every round and succeeds once that tag is gone.
  - A tag without `idSrc` (written by an earlier version) is handled as a tag of the source that reads it, as before.
- **Migration**: give each source its own `fdTagRemove`. If you change where one of the two folders lies relative to the other, move one of them while they are on different drives or shares, or stop using a source that shared the folder, the tags written before count as tags of another source: delete these files by hand. A removal that was pending then starts to wait again in the next round. If your code reads tag files, allow the extra field.

### The key value no longer replaces the fixed fields of an event
Applies to the release after 1.0.107. Only when `opt.keyId` is `'type'`, `'event'`, `'msg'` or `'from'`.

- **Before**: the events of an item have the key value in a field with the name of `opt.keyId`. With one of these four names, the key value replaced the type or the name of the event, or was itself replaced by the message.
- **Now**: with one of these four names, the key value is in the field `id` (as in the entries of `failed`), and the fixed fields keep their meaning, both in `change` events and in the records given to `srLog`. With any other name, the field is unchanged. `'code'` is unchanged too: the field `code` has the key value, and the error code is left out of the events of an item (since the release after 1.0.108 also for `'httpStatus'`).
  - Fixed fields of the events: `type` (`'info'`, `'warn'` or `'error'`; only in `change` events), `event` and `msg`; depending on the event also `from`, `code`, `httpStatus`, `num`, `numRemove`, `numAdd`, `numModify`, `numSame`, `numFail`, `items`, `timeRunStart`, `timeRunEnd` and `timeRunSpent`.
- **Migration**: with one of these four names, read the key value from `id`.

### Changing the key of the data that `funAdd` or `funRemove` receives no longer changes which item is processed
Applies to the release after 1.0.107.

- **Before**: when `funRemove` changed the key of the data that it received, the task records and the tag of the changed key were removed or written, not those of the removed item. With `timeToleranceRemove > 0`, the item failed when `funAdd` or `funRemove` changed the key to a value that can not be a tag file name.
- **Now**: the key is read before your function is called, and the events, the result, the task records and the tag all use this value. `funAdd`, `funModify` and `funRemove` still receive the object that `funGetNew` or `funGetCurrent` returned, not a copy; other changes that `funAdd` or `funModify` make to it are still part of the task record of the item.
- **Migration**: nothing to change. If an earlier version removed the records of a wrong item, they are written again when that item changes or is missing and appears again.

### A returned value that has a `then` function is awaited
Applies to the release after 1.0.107.

- **Before**: only a native promise (and a function that has `then` but not `subscribe`) returned by `funGetNew`, `funGetCurrent`, `funAdd`, `funModify`, `funRemove`, `funAfterStart` or `funBeforeEnd` was awaited. Another object with a `then` function, such as a query object of a database package, was not run: the item was reported as successful although nothing was done, and its failure was lost.
- **Now**: every returned object or function that has a `then` function is awaited, as `await` does. When it rejects, it is handled as if your function had thrown. Any other value (also a function without `then`) is used at once, as before.
- **Migration**: do not return a query object that must not be run, or data that has a `then` function of its own.

### The result has the numbers of the comparison
Applies to the release after 1.0.107.

- **Before**: the result given to `funBeforeEnd` and `end` had `success`, `failed` and `msgCancel`. The numbers of the comparison were only in the `proc-compare` event.
- **Now**: the result also has `compare`: `{ numRemove, numAdd, numModify, numSame }`, the same names and values as in that event. It is `null` when the round did not finish the comparison (for example a list could not be read, or the round was canceled before).
- **Migration**: allow the extra field if you compare the whole result.

### On Windows, more key values can not be used as delete tag file names
Applies to the release after 1.0.105. Only with `timeToleranceRemove > 0` on Windows. Requires `wsemi` 1.9.128 or later.

- **Before**: a key value that is a reserved device name (`CON`, `NUL`, `COM1`, also with an extension such as `nul.txt`) or ends with a dot or a space was accepted. Its tag was written to a file that other programs on Windows may not be able to open or delete.
- **Now**: such a key value is handled like the other invalid ones: `funAdd` / `funRemove` are still called, but the item fails (`failed to update task state`; the `error` event carries `invalid key value for tag file`), its task records are not updated and no tag file is read, written or deleted. The other items are processed. (Since the release after 1.0.108, such an item no longer fails but is removed without waiting, see above.)
- **Migration**: encode such key values in `funGetNew` and `funGetCurrent` (changing a key value makes the item appear as removed and added again). A tag file of such a name that an earlier version left in `fdTagRemove` is reported in every round and kept; delete it by hand, for example with `fsDeleteFile` of `wsemi`.

### The rejection for an unusable `fdTagRemove` carries `code` in more cases
Applies to the release after 1.0.105. Only with `timeToleranceRemove > 0`. Requires `wsemi` 1.9.128 or later.

- **Before**: `invalid fdTagRemove: can not be created or used as a folder` had no `code` when `fdTagRemove` is a file or a link without a target. When the system could not read the state of an existing `fdTagRemove`, the same message was used, also without `code`.
- **Now**: a file or a link without a target is rejected with the same message and `code` `ENOTDIR`. When the system can not read the state of an existing `fdTagRemove`, the message is also the same, and the system error code is in `code`. When the state can be read but the real location of the folder can not, the promise rejects with `invalid working folders: they must be paths whose real location can be read` (without `code`), as it already did for a folder that the call created.
- **Migration**: nothing to change, unless you read the message or `code` of that rejection.

### A tag file whose state can not be read is no longer taken as missing
Applies to the release after 1.0.105. Only with `timeToleranceRemove > 0`.

- **Before**: when the system could not tell the state of a tag file (for example no permission, or the file is in use), the tag was taken as missing. The tag of a pending removal could then be written again with the current time, so that the removal had to wait again; the tag of another key that differs only by letter case could be overwritten; `funRemove` could be called although such a tag existed; and a tag could be reported with `release-tag` while it was still there.
- **Now**: the tag is neither written nor deleted in that round, and the failure is reported with the fixed message `failed to read the state of a tag file` (without the key and the path; the system error code is in `code`). The other items are processed as usual, and the next round tries again.
  - Delete and add stages: the item fails with `failed to update task state`. When the state can not be read before `funRemove`, `funRemove` is not called.
  - Retake, and the step that brings the task records in line with your data: a `proc-coreRetake` `error` event with the key. The tag and the trigger record are kept.
  - A tag file that really does not exist is handled as before.
  - A key that makes the name or the path of its tag file longer than the file system allows can not have a tag file. It is taken as having no tag, not as a tag that can not be read, so `funAdd` and `funRemove` are called as before. After `funRemove` the tag can not be written: the item fails with `failed to update task state`, its task records are kept, and an `error` event with `failed to write tag file` is reported in every round. Use shorter keys when you need the readers of `fdTaskCpSrc` to receive such removals.
- **Migration**: nothing to change. If you compare the whole list of events or read `failed`, allow these failures; the item is handled in a later round, once the state can be read.

### After a failed write, the task records are brought back in line with your data
Applies to the release after 1.0.104. Also with `timeToleranceRemove` 0, unless a point says otherwise.

- **Before**: when a write of a tag or a task record failed once, or the process ended between two writes, the records could stay different from your data forever, because no later round found a difference. The readers of `fdTaskCpSrc` then never received that added, changed or removed item.
  - With `timeToleranceRemove > 0`, an item that was missing for one round and appeared again, and whose record could not be saved in that round, was still released when its old tag expired: the trigger record of an item that you still have was removed.
- **Now**: one failed write no longer makes the readers of `fdTaskCpSrc` miss an item.
  - **A mark is written first.** Before `funAdd` or `funModify` is called, the record of the full task of that item (in `fdTaskCpActualSrc`) is set to the fixed value `(pending)`. After the function succeeded, the trigger record (in `fdTaskCpSrc`) is written, and then the mark is replaced. When the mark can not be written, the function is not called and the item fails with `failed to update task state`. The mark is never written to `fdTaskCpSrc`, and no event is emitted for it.
  - **The records are compared with your lists once per round**, after both lists were read and compared and before the items are processed. None of your functions is called for this. The change events have `event: 'proc-retake-remove'` (`opt.eventNameProcRetakeRemove`), the key, `from: 'debounce'` and the `msg` below.
    - Item in both lists: missing records are written (`restore-record`), and only then is a tag that is left deleted (`release-tag`, not followed by `done`). A record that still has the mark is computed from the item that `funGetCurrent` returned, that is, from what `funAdd` or `funModify` really did.
      - Not written: the record has the mark, there is neither a trigger record nor a tag, and the two lists give different data for the item. This is, for example, data that you had before you started to use this package and that `funModify` could not change yet. The modify stage handles it, and the readers of `fdTaskCpSrc` receive it once `funModify` succeeded. If your source goes back to the data that you already have before that, they receive this data once as an added item.
    - Item in neither list, with `timeToleranceRemove > 0`: when its trigger record exists, a tag with the current time is written and then the record of the full task is removed (`add-tag`); the trigger record is released after `timeToleranceRemove` as usual. A pending removal (the record of the full task is already gone and the tag exists) keeps its tag. When its trigger record is already gone, only the record of the full task is removed (`remove-record`).
    - Item in neither list, with `timeToleranceRemove` 0: the trigger record and then the record of the full task are removed (`remove-record`).
    - Item in one of the lists: handled by the add or delete stage, as before.
    - A failure is reported as a `proc-coreRetake` `error` event with the key and is tried again in the next round. It is not listed in `failed`.
  - **An item whose removal is pending and that `funGetNew` returns again is no longer pending**, also when the rest of the round fails (`funGetCurrent`, the comparison or `funAdd`): its tag is deleted as soon as the latest data were read and accepted (an array that is not empty, with a valid and unique key in every row), before `funGetCurrent` is called. When the item is missing again later, `timeToleranceRemove` starts again. Before, the tag was kept until `funAdd` succeeded, and its old time was used.
    - The following cases are excepted; the old time can still be used after them: `fdTaskCpSrc` can not be read, `fdTagRemove` can not be listed, every write of the round fails, the tag can not be deleted (for example the file is in use) and the round ends before the item is processed or `fdTaskCpActualSrc` can not be read, or the process ends before the first write of the round. No `error` event tells you about them in that round.
    - The event with `msg: 'release-tag'` is emitted when the item is processed, as described above. When the round ends before that, it is emitted at the start of the retake, with `event: 'proc-retake-remove'`.
  - **No pending removal is released in a round without the latest data**: `funAfterStart` or `funGetNew` failed, `funGetNew` did not return an array or returned an empty one, a row had no valid key, or the lists were rejected by the comparison. In such a round no trigger record is removed and no pending removal is released. The tag of an item that came back is still deleted as described above when the latest data themselves were accepted and only the current data were rejected. Before, an expired tag was released although your source could still have the item.
  - The retake never removes the trigger record of an item that `funGetNew` returned in the same round. An expired tag whose trigger record is already gone is deleted.
  - With `timeToleranceRemove` 0, the delete stage removes the trigger record first and the record of the full task second.
  - The records are not compared in a round in which a list could not be read or was rejected, `funGetNew` returned no items, or `fdTagRemove` could not be listed (only with `timeToleranceRemove > 0`).
  - An item that is the same in both lists and has neither records nor a tag is left as it is: it is data that you had before you started to use this package. It gets records when its data change.
  - When the lists can not be compared, the `proc-compare` error is the only `error` event. Before, a second one (`proc-coreRetake`) could be reported in the same round.
- **Migration**:
  - Use separate record folders for each source. The records of a key that is in neither of your lists are removed, now also with `timeToleranceRemove` 0, so two sources that share the same folders would remove each other's records.
  - If you read `fdTaskCpActualSrc` yourself, expect the value `(pending)`. Readers of `fdTaskCpSrc` need no change.
  - If you compare the whole list of events, allow `restore-record`, `remove-record` and more `add-tag` and `release-tag` events with `event: 'proc-retake-remove'`.
  - If `funAdd` or `funModify` changes the item that it receives, or your two lists give the fields of the same item in a different order, a record that is restored can differ from the one written after a successful call. The readers of `fdTaskCpSrc` can then receive one more change of that item.
  - Records that an earlier release left behind are corrected in the first round, so removals that never ran are triggered (after `timeToleranceRemove`). An item whose change was missed by an earlier release has no mark; its records are corrected when its data change again.

### The three folders must be separate
Applies to the release after 1.0.104.

- **Before**: two of `fdTagRemove`, `fdTaskCpActualSrc` and `fdTaskCpSrc` could be the same folder, or one could contain another. The two kinds of record then shared one file, or a record was handled as a tag.
- **Now**: the promise returned by `WDataScheduler` rejects with `invalid working folders: they must not be the same or contain one another`, before any folder is created and before any of your functions is called.
  - The real locations are compared: links (and junctions) are followed, a folder that does not exist yet is located by its nearest existing parent, and names that differ only by letter case are the same folder on a file system that ignores case.
  - When a real location can not be read, the promise rejects with `invalid working folders: they must be paths whose real location can be read`. Neither message contains a path.
  - With `timeToleranceRemove` 0, `fdTagRemove` is not used and is not part of this check.
- **Migration**: give each of them its own folder, for example the defaults `./_tagRemove`, `./_taskCpActualSrc` and `./_taskCpSrc`. When the two record folders were the same, keep that folder as `fdTaskCpSrc` and give a new one for `fdTaskCpActualSrc`; its records are written in the next round.

### A round no longer takes about one more second with `timeToleranceRemove > 0`
Applies to the release after 1.0.104.

- **Before**: the retake (the check of expired delete tags) ran beside the main stage and waited about one second before it looked at the tags, so every round took at least that long. When `timeToleranceRemove` was shorter than about 2 seconds, a tag written in a round could be released in the same round. A round that failed before its task records were opened emitted `end` only after more than three minutes.
- **Now**: the retake runs right after the main stage, also when the main stage was canceled, and `end` is emitted after the retake. It releases nothing in a round without the latest data (see above).
  - If you start the next round at a fixed interval after the previous one ends, there are more rounds in the same time.
  - When `funGetNew` takes longer than about one second, an expired tag is now released after the main stage, not before it. The trigger record of an item that appears again in that round is therefore kept.
  - Whether a tag has expired is decided with the time at which the round started, so the time that the main stage takes is not counted. A tag that expires while the main stage runs is released in the next round, and a tag written in a round is never released in the same round, however short `timeToleranceRemove` is.
  - A round that fails before its task records are opened emits `end` at once.
- **Migration**: nothing to change, unless your code or tests rely on the time a round takes, on the number of rounds, or on a release in the round that wrote the tag.

### A delete tag left over from an earlier round no longer shortens the debounce
Applies to the release after 1.0.104. Only with `timeToleranceRemove > 0`.

- **Before**: a tag could stay after its item had appeared again (for example its deletion failed, or the process ended after the records were saved and before the tag was deleted). When the item was missing again later, the time in that old tag was used, so the trigger record could be released at once instead of after `timeToleranceRemove`.
- **Now**: when an item is reported as removed while both its own tag and its record of the full task exist, the tag is written again with the current time before that record is removed, and an event with `msg: 'add-tag'` is emitted as for a new tag. When the write fails, the record is kept and the item fails with `failed to update task state`. A tag whose full-task record is already gone (a pending removal) keeps its time.
- **Migration**: nothing to change.

### Fixed messages for tag files that can not be read
Applies to the release after 1.0.104. Only with `timeToleranceRemove > 0`.

- **Before**: the `error` event of the retake had the message of the system or of the JSON parser, which could contain a part of the file content or the path. A tag file that starts with a byte order mark (BOM) could not be read and stayed forever.
- **Now**: the messages are fixed and contain neither the content nor the path; the system error code is in `code`. One BOM at the start of a tag file is accepted.
  - `invalid json in tag file`: the content is not JSON;
  - `failed to read tag file`: the file can not be read;
  - `failed to read tag folder`: `fdTagRemove` can not be listed.
- **Migration**: compare with the messages above if you match the text of these errors. `invalid time in tag file` is unchanged.

### `fdTagRemove` may be a link to a folder
Applies to the release after 1.0.104. Only with `timeToleranceRemove > 0`.

- **Before**: tags were written into the target of the link, but the retake refused to list a link, so it reported an error in every round and never released an expired tag.
- **Now**: a link (or junction) to a folder works like the folder itself. A link without a target is still rejected.
  - The folder is no longer checked a second time after it was created or found. When the system can not tell whether an existing `fdTagRemove` is a folder, the promise returned by `WDataScheduler` still rejects with `invalid fdTagRemove: can not be created or used as a folder`, but without `code`. When the system can not read the state of a folder that this call created, it rejects as described in "The three folders must be separate". Before, both cases were rejected with `code`.
- **Migration**: nothing to change, unless you read the `code` of that rejection. Tags that have been waiting behind a link are released in the next round.

### `error` events and records carry `code`
Applies to the release after 1.0.104.

- **Before**: `error` events (`change` with `type: 'error'`) and the records given to `srLog.error` had only the message of the original error.
- **Now**: when the original error has a non-empty string `code` (for example `'ENOSPC'`), the event and the record have the same `code`, with credentials masked like the message. A numeric code is not included, and the `cause` of an error is not read. When `opt.keyId` is `'code'`, that field keeps the key value of the item. The entries of `failed` and the `warn` event are unchanged.
- **Migration**: allow the extra field if you compare whole event objects.

### Errors thrown by the console no longer affect the round
Applies to the release after 1.0.104. Only with `useShowLog` (the default).

- **Before**: when `console.log` itself threw while an error or the text of a canceled round was printed, the `error` event and the `srLog.error` record of that error were lost, the next stage could still run after `funAfterStart` had failed, and `msgCancel` was empty or had the text of a later reason, so a canceled round could look like a normal one.
- **Now**: every console output is isolated. The events, the records, `msgCancel` and `end` are the same as with a working console.
- **Migration**: nothing to change.

### `funRemove` is not called while a tag of another letter case exists or the tag folder can not be listed
Applies to the release after 1.0.104. Only with `timeToleranceRemove > 0`.

- **Before**: `funRemove` was called first, and the item failed afterwards because a tag of another key differs only by letter case. Your current data then no longer had the item, so no later round found the difference and the trigger record stayed forever. The same could happen when `fdTagRemove` could not be listed or was gone.
- **Now**: both cases are checked before `funRemove`. The item fails with `failed to update task state` without calling `funRemove`, and it is tried again in every round until the other tag is gone or the folder can be listed. The folder is listed once per round for this check, and items that have no tag yet are checked as well: while the folder can not be listed or is gone, all removed items of the round fail (`failed to read tag folder` in the `error` events), also those that could be processed before because only the listing failed. Items whose key is not a valid tag file name are not checked here and fail after `funRemove`, as before (since the release after 1.0.108 they succeed and are removed without waiting, see above). A numeric key now finds its own tag (it is compared as text); before, its tag was taken as the tag of another key.
- **Migration**: do not use keys that differ only in letter case. If you count the calls of `funRemove`, expect none for such an item.

### A round is canceled while another round of the same process uses the same task record folders
Applies to the release after 1.0.104.

- **Before**: both rounds ran, so the same item could be processed twice and both rounds wrote the same records.
- **Now**: the later round is canceled when its `fdTaskCpActualSrc` or `fdTaskCpSrc` is used by a round that has not ended. The promise returned by `WDataScheduler` still resolves, none of your functions is called, one `warn` event `{ event: 'cancel-stage-main', msg: 'another round is running with the same task record folders' }` is emitted (and given to `srLog.warn`), and `end` follows with empty results and the same text in `msgCancel`. Different spellings of a path and links to the same folder count as the same folder; sharing only `fdTagRemove` does not cancel a round. The next round can be started in the `end` listener.
  - A function of yours that never finishes keeps its round open, so all later rounds in that process are canceled.
  - Rounds in different processes are not detected.
- **Migration**: give your functions their own time limit, use separate folders for separate tasks, and make sure that your schedule does not start the same task in two processes at once.

### Option values that are given but invalid are rejected
Applies to the release after 1.0.103. Requires `wsemi` 1.9.121 or later.

The options are read with `getOptReader` of `wsemi`. Not giving an option (`undefined` or `null`) still takes its default and behaves as before; only a value that is given and invalid changes.

- **Before**: an invalid `timeToleranceRemove` (for example `'1h'`, `3600000.5`, `-1`, `Infinity`, `'0x10'`) was not rejected; depending on the value it silently switched the delete debounce off or was converted to a number. An invalid `keyId` (not a string, empty or blank) silently became `'id'`, and an invalid `fdTagRemove`, `fdTaskCpActualSrc` or `fdTaskCpSrc` silently became its default folder. A `funAdd`, `funModify`, `funRemove`, `funAfterStart` or `funBeforeEnd` that was not a function (for example an imported module object instead of its function) was treated as not given, so every item was reported as successful without calling anything.
- **Now**: the promise returned by `WDataScheduler` rejects before any folder is created and before anything is detected, with a fixed message that does not contain the given value:
  - `invalid opt.timeToleranceRemove: must be a non-negative integer` (a number, or a string such as `'60000'` or `'6e4'`; `0` and `'0'` keep the debounce off);
  - `invalid opt.keyId: must be a non-empty string`;
  - `invalid opt.fdTagRemove`, `invalid opt.fdTaskCpActualSrc` or `invalid opt.fdTaskCpSrc` followed by `: must be a non-empty string` (not a string, or empty), `: must be a non-blank string` (only blanks), `: must not contain a blank path segment` (a folder name in the path has only blanks, such as `a/ /b`) or `: must not contain a NUL character`;
  - `invalid opt.funAdd: must be a function` (the same for `funModify`, `funRemove`, `funAfterStart` and `funBeforeEnd`).
- **Message change**: a missing or non-function `funGetNew` / `funGetCurrent` now rejects with `invalid opt.funGetNew: must be a function` / `invalid opt.funGetCurrent: must be a function` (it was `invalid funGetNew` / `invalid funGetCurrent`), and a record folder path containing a NUL character rejects with `invalid opt.<name>: must not contain a NUL character` (it was `invalid <name>: can not be created or used as a folder`). The other options (event names, `useShowLog`, `srLog`) keep falling back to their defaults.
- **Migration**: pass `undefined` (or leave the option out) instead of a placeholder that is not a valid value, and pass the function itself to the callbacks. `opt.keyId` defaults to `'id'`, as the documentation of the option now states.

### With `timeToleranceRemove > 0`, `fdTagRemove` must be usable as a folder
Applies to the release after 1.0.103.

- **Before**: when `fdTagRemove` could not be created or used as a folder (for example the path is an existing file), the construction succeeded and every tag operation failed later, item by item.
- **Now**: the promise returned by `WDataScheduler` rejects with `invalid fdTagRemove: can not be created or used as a folder` (a system error code, when there is one, is set as `code`; the message has no path), in the same way as for `fdTaskCpActualSrc` and `fdTaskCpSrc`, and nothing is detected. Without `timeToleranceRemove`, `fdTagRemove` is not used and not checked.
- **Migration**: make sure `fdTagRemove` is a usable folder, or handle the rejection.

### The delete debounce writes the tag before the record is removed, and recovers an orphan trigger record
Applies to the release after 1.0.103. Only with `timeToleranceRemove > 0`.

- **Before**: in the round that reports an item as removed, `funRemove` was called, then the task record of the full task was removed, then the tag file was written. When writing the tag failed, the item was reported as failed after its record was already removed, so no later round could make the retake release its trigger record. The tag file was written in place, so an interrupted write could leave a truncated file, which the retake then reported in every round.
- **Now**: after `funRemove` succeeded, the tag is written first and the record of the full task is removed second. When the removal fails, the tag that this call created is deleted again (a tag that already existed is kept), and the item fails with `failed to update task state`; when deleting the tag also fails, the error of the removal is recorded as its own `error` event of the same stage, the error of the tag deletion is the reason of the failed item, and the tag stays. The tag is written atomically (`<key>.<pid>-<time>-<random>.tmp` in `fdTagRemove`, then renamed; the file name and content of the tag are unchanged), the parent folder is not created on the fly, and a failure of the write is reported as `failed to write tag file`. A temporary file left by an interrupted write is not reported by the retake in every round (a failed tag whose name has the temporary-file form is skipped silently, so a key that has exactly that form and a broken tag is not reported either). A trigger record whose key is no longer in `funGetNew` and `funGetCurrent`, whose tag is missing and whose full-task record is absent (the leftover of a failed delete stage) now gets a tag in the next round, so the retake can release it.
- **Migration**: nothing to change; a retried item behaves as before. `funRemove` must still be safe to call again.

### On a case-insensitive file system, a tag of another letter case is not taken as the tag of the key
Applies to the release after 1.0.103. Only with `timeToleranceRemove > 0`.

- **Before**: on Windows, the key `Abc` found the tag file `abc` of another key as its own (the file system resolves both names to the same file), so the tags of the two keys were read, written and deleted as one.
- **Now**: the tag of a key exists only when the name listed in `fdTagRemove` equals the key as it is. In the add stage another-case tag is taken as "no tag of its own" (nothing is deleted). In the delete stage the item fails with `failed to update task state` (the `error` event carries `tag file of another key differs only by letter case`, without the key value), after `funRemove` has been called (in the release after 1.0.104, `funRemove` is no longer called in this case; see above). A case-sensitive file system is not affected.
- **Migration**: do not use keys that differ only in letter case; rename or remove the tag file of the other key by hand.

### All listeners are called, and rejections of `async` listeners are caught
Applies to the release after 1.0.94. Requires `wsemi` 1.9.110 or later.

- **Before**: when a `change` or `end` listener threw synchronously, the listeners registered after it were not called for that emission. A rejected promise returned by a listener (for example an `async` listener) was not caught, and an unhandled one ends a Node.js process by default.
- **Now**: a listener that throws no longer keeps the others from being called, and rejected native promises returned by listeners are caught. Each thrown or rejected value is reported on its own, in the way described in *Errors thrown by event listeners no longer affect the round* (the `error` event, or `srLog.error` `listener-error` and the console); a rejection is reported after the emission. If an `error` listener itself throws or rejects, the original error and its own error are both recorded, for each `error` listener that fails (when its own value is `undefined`, only the original error is recorded). Nothing changes while no listener fails.
- **Migration**: do not rely on a throwing listener to keep later listeners from running, or on `process.on('unhandledRejection')` to see the errors of your listeners; listen to the `error` event of the returned object instead.
- The behavior comes from `wsemi`: importing `src/WDataScheduler.mjs` of 1.0.79 to 1.0.94 with `wsemi` 1.9.110 or later behaves the same.
- It applies while the `emit` method of the returned object is not replaced. With a replaced `emit`, a listener that throws again keeps the later ones from being called, and rejections are not caught.

### Task records that cannot be used or saved are now reported
Applies to the release after 1.0.79. Requires `wsemi` 1.9.86 or later.

- **Before**: when a record folder (`fdTaskCpActualSrc` or `fdTaskCpSrc`) could not be used, or its record file could not be read or written, the round continued and the items were reported as successful although their state was not saved. A record file whose content was not a JSON object was treated as having no record.
- **Now**: when a record folder cannot be created or used as a folder, the promise returned by `WDataScheduler` rejects with `invalid fdTaskCpActualSrc: can not be created or used as a folder` or `invalid fdTaskCpSrc: can not be created or used as a folder` (`code` is set for system errors), and nothing is detected. When a record cannot be read, parsed or written later, the item fails (`failed to update task state` in the round result; the `error` event carries `failed to read task record`, `invalid task record: must be a JSON object` or `failed to write task record`). During the debounce retake such a failure records an `error` event `proc-coreRetake`, and the tag and its trigger record are kept for the next round.
- **Migration**: make sure both record paths are usable folders. Repair a broken `fpHash.json` in them and save it as UTF-8 without a byte order mark (BOM), or delete it to start with empty records. Handle the rejection of `WDataScheduler`.

### Key values are checked before they are used as delete tag file names
Applies to the release after 1.0.79.

Only with `timeToleranceRemove > 0`, where the key value of an item names its tag file in `fdTagRemove`.

- **Before**: the key value was put into the file path without a check, so depending on the value the tag operation failed with a file system error, or did not act on a tag file of that item while the item was reported as successful.
- **Now**: the key value must be a single file name (`isFileName` of `wsemi`, according to the running platform): no `/` or `\`, not `.` or `..`, and on Windows also no `:` `<` `>` `"` `|` `?` `*` or control characters; the resulting path must stay inside `fdTagRemove`. Otherwise `funAdd` / `funRemove` are still called, but the item fails (`failed to update task state`; the `error` event carries `invalid key value for tag file`), its task records are not updated and no tag file is read, written or deleted (since the release after 1.0.108 such an item no longer fails but is removed without waiting, see above). The other items are processed. The retake reports a tag file with such a name in every round and keeps it. `funModify` and rounds without `timeToleranceRemove` are not affected.
- **Migration**: return key values that are valid file names (for example, encode them in `funGetNew` and `funGetCurrent`; changing a key value makes the item appear as removed and added again). Remove by hand any file left in `fdTagRemove` for such a key by earlier versions.

### A failed tag file deletion reports a fixed message
Applies to the release after 1.0.79.

- **Before**: when a tag file could not be deleted, the `msg` of the `error` event was the file system error message.
- **Now**: it is `failed to delete tag file`; the system error code is set as `code` of the error printed to the console (with `useShowLog`).

### Credentials are masked in error messages and console output
Applies to the release after 1.0.78.

- **Before**: the `msg` of every `error` event (`change` listeners and `srLog.error`) and the `console.log` output (with `useShowLog`) carried the original error message and error object, including credentials such as a database URL with a password.
- **Now**: credentials are replaced by `***` with `maskDiagText` / `maskDiagErr` of `wsemi`: the user and password part of URLs (`scheme://***@host`), the values of keys such as `password`, `pwd`, `secret`, `token`, `authorization` and `api_key` (key names are matched as substrings, e.g. `mytoken=`), and `Bearer` credentials. Event names and fields are unchanged. In the console output, an error without such content is printed as the same object, and one with such content (or with parts that cannot be inspected) is printed as a masked copy of the same class. An event `msg` longer than 20000 characters is truncated.
- **Migration**: do not rely on credentials appearing in the logs. If the raw error is needed, record it inside your own functions.

### Errors of the `srLog` functions no longer affect the round
Applies to the release after 1.0.78.

- **Before**: when a function of `srLog` (`info`, `warn` or `error`) returned a rejected promise (for example an `async` logger that failed), the rejection was unhandled, which ends a Node.js process by default. When it threw synchronously, the stage in progress could be treated as failed (for example the round was canceled with `error at proc-callfun-getNew`), or the error could surface as an unhandled rejection.
- **Now**: both are caught. The round continues as if the log call had succeeded, and with `useShowLog` a fixed message (`srLog.info failed`, `srLog.warn failed` or `srLog.error failed`, without the original error) is printed. The returned promise is not awaited; a returned thenable has its `then` called so that its rejection can be caught.
- **Migration**: do not use a throwing logger to stop a round; throw from `funAfterStart`, `funGetNew` or `funGetCurrent` instead.

### Errors thrown by event listeners no longer affect the round
Applies to the release after 1.0.78.

- **Before**: a listener of the returned object that threw synchronously could cancel the stage in progress (a `change` listener), or surface as an unhandled rejection that ends a Node.js process by default (for example an `end` listener).
- **Now**: `change` and `end` are dispatched with `evEmit` of `wsemi`. The error is caught and the round continues. If you listen to the `error` event of the returned object, it receives `{ fun: 'listener', name, msg, args }` (`msg` is the thrown value as it is, not masked). Otherwise `srLog.error` receives `{ event: 'listener-error', name, msg }` (`msg` masked; `name` is `change` or `end`), and with `useShowLog` the console prints `change listener failed` or `end listener failed` with the masked error. If the `error` listener itself throws, both errors are recorded (the second with `name: 'error'`). Up to 1.0.94, as with any `EventEmitter`, listeners registered after the throwing one are not called for that emission.
- **Not caught** (up to 1.0.94): rejections of `async` listeners. Handle errors inside your `async` listener; an unhandled one ends a Node.js process by default. Later releases changed both points, and so does importing `src/WDataScheduler.mjs` with `wsemi` 1.9.110 or later, see *All listeners are called, and rejections of `async` listeners are caught*.
- **Migration**: do not use a throwing listener to stop a round.

### A broken delete tag no longer stops the debounce retake
Applies to the release after 1.0.78.

- **Before**: with `timeToleranceRemove > 0`, when one tag file in `fdTagRemove` could not be parsed (or read), the retake stopped at that tag in every round, so the pending removals of the tags after it were not executed. A tag whose `time` was missing or unreadable (for example `{}`) was never due and was not reported. When an item whose tag could not be parsed appeared again, releasing the tag failed.
- **Now**: each tag is processed separately. A failed tag, including one whose `time` is missing or invalid (`msg: 'invalid time in tag file'`), records an `error` event `proc-coreRetake` (`{ event, [keyId], from: 'debounce', msg }`) and the other tags are processed. The failed tag file is kept as it is (not deleted or rewritten, and its removal is not executed), and it is reported again in every round. When the item appears again and `funAdd` succeeds, its tag file is deleted without being read.
- **Migration**: fix or remove a broken tag file in `fdTagRemove`. `time` must have the form `YYYY-MM-DDTHH:mm:ss` followed by `Z` or `±HH:mm` (the form the package writes); other forms, such as a date only or a time with milliseconds, are now reported instead of being parsed. Rewriting the file as `{"time":"2000-01-01T00:00:00Z","hash":""}` lets the pending removal proceed; deleting it discards that pending removal (unless the item is reported as removed again; since the release after 1.0.103, a new tag is written in the next round when the item is in neither list, so deleting the file only starts the wait again).

### A failed item no longer cancels the round
Applies to the release after 1.0.76.

`funRemove`, `funAdd` and `funModify` are called item by item.

- **Before**: when one item failed (the function threw or its promise was rejected, or updating the task state failed), the remaining items of the round were skipped, and `cancel-stage-main` and `cancel-stage-beforeEnd` were recorded with `error at <event name>`. An item that always failed (for example a broken source file) kept blocking all items after it in every round.
- **Now**: the other items are still processed. The failed item records its `error` event as before (with the original error message) and is listed in `failed`. When at least one item failed, one `warn` event `fail-items-stage-main` (`{ numFail, items, msg: 'some items failed' }`) is recorded after the items (`srLog.warn`, which was not used before, is now called). Item failures no longer record `cancel-stage-main` or `cancel-stage-beforeEnd`, and with `useShowLog` they no longer print `error occurred, task canceled`. A failed item is not recorded in the task state, so it is retried in the next round as long as `funGetCurrent` does not report it as done.
- **Unchanged**: an error of `funAfterStart`, `funGetNew`, `funGetCurrent` or of the comparison still cancels the round before any item is processed.
- **New**: `funBeforeEnd` receives the result of the round, and the `end` listeners receive their own copy of the same content:

```alias
{
    success: { add: [], modify: [], remove: [] }, //ids (values of keyId) processed successfully
    failed: [ //failed items
        { id: '114116', mode: 'add', event: 'proc-add-callfun-add', msg: 'funAdd failed' },
    ],
    msgCancel: '', //why no item was processed in this round (e.g. 'no data', 'no difference'), otherwise ''
    compare: { numRemove: 0, numAdd: 0, numModify: 0, numSame: 0 }, //numbers of the comparison, or null when it was not finished (after 1.0.107)
}
```

`msg` is one of `funAdd failed`, `funModify failed`, `funRemove failed` or `failed to update task state` (the original error message is not included).

- **Migration**: treat an item as done only when it is in `success` (for example, in `funBeforeEnd` keep or move only the data of successful ids; an item that is not listed is not done). `funAdd`, `funModify` and `funRemove` must be safe to call again, because a failed item is retried. A function passed as `funBeforeEnd` now receives an argument. If something relied on the later items not being processed after a failure, check `failed` in your own functions.

### `funGetNew` and `funGetCurrent` must return an array
Applies to the release after 1.0.51.

The value returned by `funGetNew` and `funGetCurrent` (after `await`) must be an array.

- **Before**: a non-array value (`undefined`, `null`, a string, a number, an object) was not rejected. It was either treated like an empty array, or (for `funGetNew`) canceled as `no data`, as if the data had been emptied unexpectedly. With the `ltdtDiffByKey` of the next `wsemi` release, which returns an empty result for non-array input, a non-array `funGetCurrent` would even make a round silently synchronize nothing.
- **Now**: the round is canceled. An error event is recorded at the stage of the offending function (event `proc-callfun-getNew` or `proc-callfun-getCurrent` by default) with the message `funGetNew must return an array` or `funGetCurrent must return an array` (the returned value is not included in the message). The comparison does not run and `funAdd`, `funModify` and `funRemove` are not called.
- **Migration**: when there is no existing data (the first run), `funGetCurrent` must return `[]` instead of `undefined` or `null`; `[]` is still valid and all data of `funGetNew` are added as before. An empty array returned by `funGetNew` keeps its previous behavior (the round is canceled as "no data").

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-data-scheduler/global.html).
