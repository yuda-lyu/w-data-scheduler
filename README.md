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
        {
            'id': '114116',
            'hash': 'def',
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

## Breaking changes

### Option values that are given but invalid are rejected
Applies to the release after 1.0.103. Requires `wsemi` 1.9.121 or later.

The options are read with `getOptReader` of `wsemi`. Not giving an option (`undefined` or `null`) still takes its default and behaves as before; only a value that is given and invalid changes.

- **Before**: an invalid `timeToleranceRemove` (for example `'1h'`, `3600000.5`, `-1`, `Infinity`, `'0x10'`) was not rejected; depending on the value it silently switched the delete debounce off or was converted to a number. An invalid `keyId` (not a string, empty or blank) silently became `'id'`, and an invalid `fdTagRemove`, `fdTaskCpActualSrc` or `fdTaskCpSrc` silently became its default folder. A `funAdd`, `funModify`, `funRemove`, `funAfterStart` or `funBeforeEnd` that was not a function (for example an imported module object instead of its function) was treated as not given, so every item was reported as successful without calling anything.
- **Now**: the promise returned by `WDataScheduler` rejects before any folder is created and before anything is detected, with a fixed message that does not contain the given value:
  - `invalid opt.timeToleranceRemove: must be a non-negative integer` (a number, or a string such as `'60000'` or `'6e4'`; `0` and `'0'` keep the debounce off);
  - `invalid opt.keyId: must be a non-empty string`;
  - `invalid opt.fdTagRemove`, `invalid opt.fdTaskCpActualSrc` or `invalid opt.fdTaskCpSrc` followed by `: must be a non-empty string` (or `: must not contain a NUL character`);
  - `invalid opt.funAdd: must be a function` (the same for `funModify`, `funRemove`, `funAfterStart` and `funBeforeEnd`).
- **Message change**: a missing or non-function `funGetNew` / `funGetCurrent` now rejects with `invalid opt.funGetNew: must be a function` / `invalid opt.funGetCurrent: must be a function` (it was `invalid funGetNew` / `invalid funGetCurrent`), and a record folder path containing a NUL character rejects with `invalid opt.<name>: must not contain a NUL character` (it was `invalid <name>: can not be created or used as a folder`). The other options (event names, `useShowLog`, `srLog`) keep falling back to their defaults.
- **Migration**: pass `undefined` (or leave the option out) instead of a placeholder that is not a valid value, and pass the function itself to the callbacks. `opt.keyId` defaults to `'id'`, as the documentation of the option now states.

### With `timeToleranceRemove > 0`, `fdTagRemove` must be usable as a folder
Applies to the release after 1.0.103.

- **Before**: when `fdTagRemove` could not be created or used as a folder (for example the path is an existing file), the construction succeeded and every tag operation failed later, item by item.
- **Now**: the promise returned by `WDataScheduler` rejects with `invalid fdTagRemove: can not be created or used as a folder` (the system error code is set as `code`, the message has no path), in the same way as for `fdTaskCpActualSrc` and `fdTaskCpSrc`, and nothing is detected. Without `timeToleranceRemove`, `fdTagRemove` is not used and not checked.
- **Migration**: make sure `fdTagRemove` is a usable folder, or handle the rejection.

### The delete debounce writes the tag before the record is removed, and recovers an orphan trigger record
Applies to the release after 1.0.103. Only with `timeToleranceRemove > 0`.

- **Before**: in the round that reports an item as removed, `funRemove` was called, then the task record of the full task was removed, then the tag file was written. When writing the tag failed, the item was reported as failed after its record was already removed, so no later round could make the retake release its trigger record. The tag file was written in place, so an interrupted write could leave a truncated file, which the retake then reported in every round.
- **Now**: after `funRemove` succeeded, the tag is written first and the record of the full task is removed second. When the removal fails, the tag that this call created is deleted again (a tag that already existed is kept), and the item fails with `failed to update task state`; when deleting the tag also fails, the error of the removal is recorded as its own `error` event of the same stage, the error of the tag deletion is the reason of the failed item, and the tag stays. The tag is written atomically (`<key>.<pid>-<time>-<random>.tmp` in `fdTagRemove`, then renamed; the file name and content of the tag are unchanged), the parent folder is not created on the fly, and a failure of the write is reported as `failed to write tag file`. A temporary file left by an interrupted write is not reported by the retake in every round (a failed tag whose name has the temporary-file form is skipped silently, so a key that has exactly that form and a broken tag is not reported either). A trigger record whose key is no longer in `funGetNew` and `funGetCurrent`, whose tag is missing and whose full-task record is absent (the leftover of a failed delete stage) now gets a tag in the next round, so the retake can release it.
- **Migration**: nothing to change; a retried item behaves as before. `funRemove` must still be safe to call again.

### On a case-insensitive file system, a tag of another letter case is not taken as the tag of the key
Applies to the release after 1.0.103. Only with `timeToleranceRemove > 0`.

- **Before**: on Windows, the key `Abc` found the tag file `abc` of another key as its own (the file system resolves both names to the same file), so the tags of the two keys were read, written and deleted as one.
- **Now**: the tag of a key exists only when the name listed in `fdTagRemove` equals the key as it is. In the add stage another-case tag is taken as "no tag of its own" (nothing is deleted). In the delete stage the item fails with `failed to update task state` (the `error` event carries `tag file of another key differs only by letter case`, without the key value), after `funRemove` has been called. A case-sensitive file system is not affected.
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
- **Migration**: make sure both record paths are usable folders. Repair a broken `fpHash.json` in them, or delete it to start with empty records. Handle the rejection of `WDataScheduler`.

### Key values are checked before they are used as delete tag file names
Applies to the release after 1.0.79.

Only with `timeToleranceRemove > 0`, where the key value of an item names its tag file in `fdTagRemove`.

- **Before**: the key value was put into the file path without a check, so depending on the value the tag operation failed with a file system error, or did not act on a tag file of that item while the item was reported as successful.
- **Now**: the key value must be a single file name (`isFileName` of `wsemi`, according to the running platform): no `/` or `\`, not `.` or `..`, and on Windows also no `:` `<` `>` `"` `|` `?` `*` or control characters; the resulting path must stay inside `fdTagRemove`. Otherwise `funAdd` / `funRemove` are still called, but the item fails (`failed to update task state`; the `error` event carries `invalid key value for tag file`), its task records are not updated and no tag file is read, written or deleted. The other items are processed. The retake reports a tag file with such a name in every round and keeps it. `funModify` and rounds without `timeToleranceRemove` are not affected.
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
- **Migration**: fix or remove a broken tag file in `fdTagRemove`. `time` must have the form `YYYY-MM-DDTHH:mm:ss` followed by `Z` or `±HH:mm` (the form the package writes); other forms, such as a date only or a time with milliseconds, are now reported instead of being parsed. Rewriting the file as `{"time":"2000-01-01T00:00:00Z","hash":""}` lets the pending removal proceed; deleting it discards that pending removal (unless the item is reported as removed again).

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
