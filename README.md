# w-sysstate
A tool for recording the state of scheduled or batch jobs, judging staleness, and tracking alarm issues.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-sysstate.svg?style=flat)](https://npmjs.org/package/w-sysstate) 
[![license](https://img.shields.io/npm/l/w-sysstate.svg?style=flat)](https://npmjs.org/package/w-sysstate) 
[![npm download](https://img.shields.io/npm/dt/w-sysstate.svg)](https://npmjs.org/package/w-sysstate) 
[![npm download](https://img.shields.io/npm/dm/w-sysstate.svg)](https://npmjs.org/package/w-sysstate) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-sysstate.svg)](https://www.jsdelivr.com/package/npm/w-sysstate)

## 定位
排程與批次任務之狀態紀錄、逾時判定與告警事項狀態機

## 何時用 / 不適用
- 適用:排程或批次任務每輪記錄 running、done、error 與連續失敗次數
- 適用:監看程式依狀態之最後更新時間判定任務是否停擺,可分群組判定
- 適用:告警事項之去重、恢復通知與寄送失敗後之節流
- 不適用:代為寄送通知(寄送通道與訊息內容由呼叫端提供),寄信請用 `w-email`
- 不適用:逐行日誌請用 `w-syslog`
- 不適用:多個行程同時寫同一狀態檔(呼叫端須自行加鎖)

## API 一覽
<!-- wpt:api:start files=WSysstate.mjs,judgeStale.mjs,WSysstateAlarm.mjs,readSysstate.mjs -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WSysstate | fdState, [opt], [opt.fn], [opt.nErrKeep], [opt.errSep], [opt.errMsgMaxLen], [opt.nHistory], [opt.detectInterrupted], [opt.stateSkip], [opt.keepExtras], [opt.now], [opt.formatTime], [opt.retries], [opt.pretty], [opt.onChange], [opt.debug], [opt.funLog] | 排程或批次任務之狀態紀錄器: 以一個json檔記錄任務目前之狀態與輪次統計, 供監看頁、逾時判定與告警使用 |
| judgeStale | items, [opt], [opt.staleMin], [opt.getGroup], [opt.getTime], [opt.now], [opt.debug], [opt.funLog] | 判定逾時(狀態久未更新): 對各項依門檻判斷最後更新時間距今是否過久, 回傳加上staleMin與stale之新陣列(不改動輸入) |
| WSysstateAlarm | fpState, [opt], [opt.nMissRecover], [opt.retryMs], [opt.nRecoverKeep], [opt.now], [opt.formatTime], [opt.retries], [opt.debug], [opt.funLog] | 告警事項之狀態機: 由呼叫端每輪給出「目前成立之事項」, 本函數負責去重、恢復判定、通知之時機與重試節流, 狀態存於一個json檔 |
| readSysstate | fp | 讀取狀態檔(WSysstate所寫者): 不存在、讀不到、損毀或內容非物件時回{}; 保留欄位整理為合法值(計數非非負整數者為0, errMsg非字串者為'', history非陣列者移除), 其餘欄位原樣 |

<!-- wpt:api:end -->

## Core
> Three parts that can be used separately (Node.js only):
> 1. **`WSysstate` (default export)**: state recorder. One json file per job keeps its state (`running`, `done`, `error`, skipped) and round statistics (consecutive failed rounds, total failures, duration and error summary of the last round, optional history), for monitoring pages, staleness checks and alarms.
> 2. **`judgeStale`**: staleness check. Judges whether the last update time of each state is too old; items of the same group (e.g. sub-items processed one by one by a single process) are judged by the newest time in the group.
> 3. **`WSysstateAlarm`**: alarm issue state machine. The caller gives the issues that hold in each round; this package handles de-duplication, recovery, when to notify, and throttling after a failed send. The delivery channel (email, etc.) and the message content are provided by the caller.
>
> Built on [wsemi](https://github.com/yuda-lyu/wsemi): writes are atomic (`fsWriteTextAtomic`: a temp file in the same folder, then rename; on Windows, rename failures caused by a busy file (`EPERM`, `EBUSY`, `EACCES`) are retried), messages from the caller are masked for credentials (`maskDiagText`), options are read by `getOptReader`, and the default time string is `date2str`. Multiple processes writing the same state file at the same time are not handled (use a run lock in the caller; see [Known limits](#known-limits)).

## Installation

### Using npm(ES6 module):
```alias
npm i w-sysstate
```

#### Example
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-sysstate/blob/master/g.mjs)]
```alias
import fs from 'fs'
import WSysstate from './src/WSysstate.mjs'


let fd = './_sysstate' //執行完刪除
fs.rmSync(fd, { recursive: true, force: true })

//狀態紀錄器: 一輪為 begin → (update、error)* → end
let ss = WSysstate(`${fd}/jobA`)
ss.begin()
ss.update({ fn: 'f1.csv' })
ss.error(new Error('connect ftp://user:pass123@host/p failed')) //記錄本輪之錯誤(憑證遮罩後寫入)
let s = ss.end()
console.log('state', s.state, 'nFail', s.nFail, 'errMsg', s.errMsg)
// state error nFail 1 errMsg connect ftp://***@host/p failed

//逾時判定: 以狀態檔之time判斷
let rs = WSysstate.judgeStale([WSysstate.readSysstate(ss.fp)], { staleMin: 10, now: Date.now() + 11 * 60000 })
console.log('stale', rs[0].stale)
// stale true

//告警事項: 呼叫端每輪給出成立之事項, send回傳true代表寄送成功
let al = WSysstate.WSysstateAlarm(`${fd}/alarm/state.json`)
let r = await al.round([{ key: 'fail:jobA', title: 'jobA failed', detail: s.errMsg }], {
    send: async({ toNotify, recovers }) => {
        console.log('send', toNotify.map((v) => v.key), recovers.length)
        // send [ 'fail:jobA' ] 0
        return true
    },
})
console.log('round', r.reason)
// round sent

fs.rmSync(fd, { recursive: true, force: true })


//node g.mjs
```

## 用法
```alias
import fs from 'fs'
import WSysstate from 'w-sysstate'

let fd = './_sysstate_example'
fs.rmSync(fd, { recursive: true, force: true })

//狀態紀錄器: 一輪為 begin → (update、error)* → end
let ss = WSysstate(`${fd}/jobA`)
ss.begin()
ss.update({ fn: 'f1.csv' })
ss.error(new Error('read f1.csv failed'))
let s = ss.end()
console.log('state', s.state, 'nFail', s.nFail, 'errMsg', s.errMsg)
// => state error nFail 1 errMsg read f1.csv failed

//逾時判定
let rs = WSysstate.judgeStale([WSysstate.readSysstate(ss.fp)], { staleMin: 10, now: Date.now() + 11 * 60000 })
console.log('stale', rs[0].stale)
// => stale true

//告警事項: send回傳true代表寄送成功
let al = WSysstate.WSysstateAlarm(`${fd}/alarm/state.json`)
let r = await al.round([{ key: 'fail:jobA', title: 'jobA failed', detail: s.errMsg }], {
    send: async({ toNotify, recovers }) => {
        console.log('send', toNotify.map((v) => v.key), recovers.length)
        // => send [ 'fail:jobA' ] 0
        return true
    },
})
console.log('round', r.reason)
// => round sent

fs.rmSync(fd, { recursive: true, force: true })
```

## Usage
- ES module: `import WSysstate from 'w-sysstate'`; the other parts are attached to the default export: `WSysstate.judgeStale`, `WSysstate.WSysstateAlarm`, `WSysstate.readSysstate`. They can also be imported directly: `import judgeStale from 'w-sysstate/src/judgeStale.mjs'`, `import WSysstateAlarm from 'w-sysstate/src/WSysstateAlarm.mjs'`, `import readSysstate from 'w-sysstate/src/readSysstate.mjs'`.
- CommonJS: `const WSysstate = require('w-sysstate')` (`main` is `dist/w-sysstate.umd.js`).
- There is no named export: `dist` is UMD, and mixing named and default exports would make the default import return an object instead of the function.
- `fdState` and `fpState` may be relative paths. They are resolved against the working directory at the moment the recorder or the alarm is created, and every later read and write uses that file, also after `process.chdir()`. The `fp` they return is still the path as given (for the recorder, `fdState` joined with `fn`): resolve it yourself if you use it after changing the working directory. `readSysstate(fp)` reads once, with the working directory of that call.

## State recorder `WSysstate(fdState, opt)`

A round is `begin` → (`update`, `error`)* → `end` (or `fail`, `skip`):

```js
import fs from 'fs'
import WSysstate from 'w-sysstate'

let fd = './_sysstate_job'
fs.rmSync(fd, { recursive: true, force: true })

//proc, your job on one file; throws when it fails
let proc = async(fn) => {
    if (fn === 'f2.csv') {
        throw new Error('f2.csv is empty')
    }
}

let ss = WSysstate(fd)
ss.begin()
for (let fn of ['f1.csv', 'f2.csv', 'f3.csv']) {
    ss.update({ fn }) //progress; extra fields are written at the top level, each write uses the fields given this time
    try {
        await proc(fn)
    }
    catch (err) {
        ss.error(err) //record an error of this round (no write), other files go on
    }
}
let s = ss.end() //with errors: state 'error' (nFail + 1, errMsg is the summary); otherwise 'done' (nFail reset to 0)
console.log(s.state, s.nRun, s.nFail, s.errMsg)
// => error 1 1 f2.csv is empty

fs.rmSync(fd, { recursive: true, force: true })
```

Fields of the state file (default `state.json`):

| Field | Description |
|---|---|
| `state` | `running`, `done`, `error`, or `opt.stateSkip` written by `skip` (default `skipped`) |
| `time` | Time of the last write (default format: wsemi `date2str`, local ISO 8601 with offset, e.g. `2026-11-29T22:45:13+08:00`; the offset is the nearest whole minute) |
| `timeMs` | The same moment as `time`, in milliseconds since 1970-01-01 UTC (not affected by `opt.formatTime`); read by `judgeStale`. Not present in files written by 1.0.30 or earlier |
| `timeStart`, `timeEnd`, `durationMs` | Start, end and duration of the last round (`durationMs` is null for a round without `begin`). While a round is in progress, `timeEnd` and `durationMs` are still those of the previous round: use `state` to tell whether the round has ended |
| `nRun` | Number of finished rounds (`skip` is not counted) |
| `nFail` | Consecutive failed rounds (reset to 0 by a successful round; kept by `update`, `begin` and `skip`) |
| `nFailTotal`, `timeLastOk`, `timeLastErr` | Total failed rounds, time of the last success and failure |
| `errMsg` | Error summary of the last failed round: the last `opt.nErrKeep` messages joined by `opt.errSep`, truncated to `opt.errMsgMaxLen` characters including the `...`; cleared by a successful round, kept while running; credentials are masked |
| `skipReason` | Reason of a skipped round (credentials masked) |
| `history` | Summaries of the latest rounds when `opt.nHistory` > 0 (not written, and not carried over, when `opt.nHistory` is 0) |
| others | Extra fields given by the caller at each write, written as given; the reserved fields above can not be overwritten (ignored when given). A field whose value is a function is not written; nested objects follow `JSON.stringify` (`toJSON` included), and a circular reference or a `BigInt` throws without writing |

Methods:

| Method | Description |
|---|---|
| `begin(inp)` | Starts a round and writes `running`. If the previous state is still `running` (the previous round was killed, e.g. by a timeout), the previous round is counted as a failed round when `opt.detectInterrupted` is true (default) |
| `update(inp)` | Writes progress (`running`) |
| `error(msg)` | Records an error of this round (an Error: its `message`, also when it comes from another realm, or the text of its `cause` or `errors` when the `message` has no text (empty, `undefined`, `null`, or not readable), e.g. the `AggregateError` of a failed connection to a host with several addresses; a string as is; other values serialized, including plain objects with a `message`; no text at all: `error (no message)`), returns the number of errors of this round; does not write |
| `end(inp)` | Ends a round |
| `fail(errMsg, inp)` | Ends a round with one error (empty message: `round failed (no message)`) |
| `skip(reason, inp)` | Marks the round as skipped (e.g. another process holds the lock); consecutive failures are kept |
| `read()` | Reads the state (`{}` when missing, unreadable or broken; counters normalized to non-negative integers) |
| `getRound()` | `{ nErr, errMsgs, running }` of this round (messages already masked) |

`begin`, `update`, `end`, `fail` and `skip` return the written state object. Messages are converted the same way in `error`, `fail`, `skip` and for an error thrown by `send` of an alarm; masking does not shorten them (only text over 2,000,000 characters keeps its first part), so the length of `errMsg` is decided by `opt.errMsgMaxLen` alone.

Options (`opt`; a given value of an unexpected type is treated as not given and the default is used, except `fn`, which is the write target and throws when invalid; with `opt.debug: true` a warning without the given value is printed to `opt.funLog` or `console.warn`):

| Option | Default | Description |
|---|---|---|
| `fn` | `'state.json'` | File name of the state file: a single file name (no path separators, not `.` or `..`, no `<>:"\|?*` or control characters, no trailing dot or space, not a Windows reserved device name such as `CON`). Given and invalid (an empty string, a number, a path, ...) throws `invalid opt.fn: must be a non-empty string`, `invalid opt.fn: must not contain a NUL character` or `invalid opt.fn: must be a single file or folder name (...)` instead of falling back to the default, which would overwrite the state file of another job in the same folder; `undefined` and `null` mean not given |
| `nErrKeep` | `3` | Number of last error messages kept in a round (positive integer; numeric strings accepted) |
| `errSep` | `'; '` | Separator of error messages |
| `errMsgMaxLen` | `1000` | Max length of `errMsg` (an integer from 1 to 4294967295), applied after masking. A longer summary is cut and ends with `...`, the total is within this length (with 3 or less it is just cut); surrogate pairs are not split |
| `nHistory` | `0` | Number of rounds kept in `history` (non-negative integer; 0: none) |
| `detectInterrupted` | `true` | Count a previous round left as `running` as a failed round |
| `stateSkip` | `'skipped'` | `state` written by `skip`; `running`, `done` and `error` are reserved and treated as unexpected (a skipped round would be taken as one in progress or finished) |
| `keepExtras` | `false` | Keep extra fields of the previous write |
| `now` | current time | Clock function returning a Date or milliseconds (for tests); throws when it returns an invalid time |
| `formatTime` | local ISO 8601 | Function converting a Date to the time string; it receives a copy, so changing that Date does not affect `durationMs`. It must return a non-empty string, otherwise the write method throws `invalid opt.formatTime: must return a non-empty string` without writing. The default (wsemi `date2str`) only covers local times with years 0000–9999 |
| `retries` | `3` | Retries of rename on busy errors (`EPERM`, `EBUSY`, `EACCES`; non-negative integer) |
| `pretty` | `false` | Indent the state file |
| `onChange` | `null` | Called as `onChange(next, prev)` (copies) after each write; errors thrown by it are ignored, and so is the rejection of the Promise it returns (an `async` function); the write does not wait for it. The methods of the recorder may be called in it, see below |
| `debug`, `funLog` | `false`, `null` | Warnings of unexpected options. The same warning (function and key) is printed once per process, counted over all instances |

Calling the recorder in `onChange`: the write that triggered it is complete (the file, `read()` and `getRound()` already show the new state), so a method called there gives the same result as when called right after the outer method returned. The outer method still returns the state it wrote itself. The notification of the inner write comes after the current `onChange` returns, so notifications arrive in the order of the writes. Write in `onChange` only under a condition: writing on every call never ends.

## Staleness check `judgeStale(items, opt)`

```js
import WSysstate from 'w-sysstate'

let now = Date.now()
let kpPeriodMin = { tide: 10, wave: 60 }
let states = [ //e.g. from readSysstate
    { mod: 'tide', site: 's1', timeMs: now - 45 * 60000 },
    { mod: 'tide', site: 's2', timeMs: now - 40 * 60000 },
    { mod: 'wave', site: 's1', timeMs: now - 45 * 60000 },
]
let rs = WSysstate.judgeStale(states, {
    staleMin: (s) => kpPeriodMin[s.mod] * 3, //minutes; return null to skip an item
    getGroup: (s) => s.mod, //items of a group are judged by the newest time
    now,
})
//rs[i] is { ...states[i], staleMin, stale }
console.log(rs.map((r) => [r.staleMin, r.stale]))
// => [ [ 30, true ], [ 30, true ], [ 180, false ] ]
```

- An item is stale only when the elapsed time is greater than the threshold (equal is not stale). Invalid times (including milliseconds outside the `Date` range, ±8.64e15) are ignored when picking the newest time of a group; an item whose group (the item itself without `getGroup`) has no valid time is not stale. `staleMin` is a function or one positive number for all items (numeric strings accepted); without it no item is judged.
- `getTime(item)` customizes the time (a Date, milliseconds or a parsable string; default: `item.timeMs` when it is a valid number of milliseconds, otherwise `item.time`). `now` is a Date, milliseconds or a function returning either (default: current time). Returns a new array and does not change the input; non-object items are returned as `{ value: item, staleMin, stale }`.

## Alarm issues `WSysstateAlarm(fpState, opt)`

```js
import fs from 'fs'
import WSysstate from 'w-sysstate'

let fd = './_sysstate_monitor'
fs.rmSync(fd, { recursive: true, force: true })

//sendMail, your delivery channel; returns true when delivered
let sendMail = async(lines) => {
    console.log(lines.join(' | '))
    // => [new] jobA failed 3 rounds
    return true
}
let toEmails = ['user@example.com']

let al = WSysstate.WSysstateAlarm(`${fd}/state.json`, { nMissRecover: 2, retryMs: 10 * 60 * 1000 })
if (al.isDue(60 * 1000)) { //evaluate at most once per minute
    let issues = [{ key: 'fail:jobA', title: 'jobA failed 3 rounds', detail: 'connect timeout' }]
    let r = await al.round(issues, {
        send: toEmails.length > 0 ? async({ toNotify, recovers }) => sendMail([...toNotify.map((v) => `[new] ${v.title}`), ...recovers.map((v) => `[${v.reason}] ${v.title}`)]) : null,
        resolveReason: (key, item) => 'back to normal',
    })
    //r.reason: 'nothing', 'no-sender', 'retry-wait', 'send-failed', 'sent'
    console.log(r.reason)
    // => sent
}

fs.rmSync(fd, { recursive: true, force: true })
```

- A new issue is queued for notification; a notified issue is not notified again; other fields of an issue are updated while it holds. `since` (when it first held), `notifiedAt` (when it was notified) and `nMiss` (consecutive rounds it did not hold) are maintained by this package and replace fields of an issue with these names.
- An issue recovers only after it does not hold for `nMissRecover` consecutive rounds (default 2): a notified one is queued as a recovery (reason from `resolveReason`, default `'recovered'`), a not yet notified one is removed silently.
- A recovery is `{ key, ...fields of the issue, reason, at }`: the fields as stored in the state file (`title`, `detail` and your own fields, plus `since` and `notifiedAt`; JSON values, so a `Date` is a string), without the internal counter `nMiss`. An issue without `title` gives a recovery without that key. `reason` is the recovery reason and `at` the recovery time; they replace fields of the issue with the same names. Changes `resolveReason` makes to `item` are not carried into the recovery, except `title`, which is read after the call and not masked again. Recoveries not yet sent are kept in the state file with these fields (at most `nRecoverKeep`). Recoveries queued by 1.0.7 or earlier have only `key`, `title`, `reason` and `at`.
- When there are issues to notify or recoveries to send, `send` is called once (new issues and recoveries together); only a return value of `true` marks them as notified and clears the recoveries. It receives copies: changing them does not affect the state or the value returned by `round`.
- Delivery is at least once. When `send` returned `true` but the state could not be written afterwards (`round` rejects), the next round sends the same content again. A receiver that must not handle it twice can drop duplicates by `key` and `since` (new issues) or `key` and `at` (recoveries).
- After a failed `send` (not `true`, or thrown), no retry within `retryMs` (default 10 minutes); throttling only applies after a failure. The state is written and the failure time recorded before sending (cleared on success), so if `send` hangs and the caller's timeout kills the process, the next round is throttled too.
- The state file keeps the time of the last evaluation and of the last failed send both as strings (`lastRunAt`, `lastFailAt`; format by `opt.formatTime`) and in milliseconds (`lastRunMs`, `lastFailMs`; after a successful send `''` and `null`). `isDue` and the throttling use the milliseconds, whatever `opt.formatTime` returns; a file without them (written by 1.0.30 or earlier) is judged by the strings.
- `send` as `null` (or not a function; e.g. no recipients) keeps the issues waiting.
- `issues` is required: when it is not an array, or any issue is not a plain object with a non-empty string `key`, `round` rejects and does not read or write the state file (a forgotten or broken `issues` would otherwise make active issues "recover"). The same key given twice: the last one wins.
- `key` is an identifier and is stored as given: any non-empty string, including names of object prototype members such as `__proto__`, `constructor` or `toString` (do not put credentials in it; masking could merge different issues). With 1.0.8 or earlier such issues were stored without `since` and never recovered (`__proto__` was not stored at all). After upgrading, the stuck ones are handled as usual again (a notified one is recovered, a not yet notified one is removed silently, when it no longer holds); those written by the earlier versions still have no `since`, it is not filled in. The other string fields of an issue (`title`, `detail`, ...), the recovery reason, and `err` returned by `round` are masked for credentials before being stored or returned, without being shortened (only text over 2,000,000 characters keeps its first part); non-string fields are stored as given, except that a function named `toJSON` is dropped (it would replace the whole issue in the file). Members that are not enumerable are not supported: they are not kept in an issue or in the objects nested in it, e.g. a `toJSON` defined with `Object.defineProperty`. A circular reference or a `BigInt` makes `round` reject without writing.
- `err` is the message of the error thrown by `send` (`send failed (no message)` when it has none), and an empty string when nothing was thrown.
- `isDue(minMs, now)` tells whether `minMs` (default 0) milliseconds have passed since the last evaluation.
- `resolveReason(key, item)` may return a string or a Promise (e.g. an `async` function): `round` waits for it and uses the resolved value as the reason (masked as above). A rejection, a thrown error or an empty result gives `'recovered'`; a Promise that never settles keeps `round` pending (set a timeout in the caller, as for `send`). A synchronous return value is used right away, without waiting.
- Before evaluating, `round` reads the previous state. A missing file (`ENOENT`) or broken content starts from an empty state (a leading byte order mark is not taken as broken); any other read error (e.g. `EBUSY`, `EACCES`, `EIO`) makes `round` reject without writing and without calling `send` (the error is `Error('operation failed (code EBUSY)')` with the `code` property), because treating a temporary error as "no state" would notify the active issues again and overwrite the state. `read()` and `isDue()` only read, so they still give `{}` and "due".
- Overlapping calls of `round` on the same state file in one process run one after another in the order they were called, over all instances and spellings of the path; whether an earlier one fails does not matter to the later ones. `issues` and the options (`now` included) are taken when `round` is called, so changing them afterwards has no effect. A `round` on the same file called inside `send` or `resolveReason` without awaiting it runs after the current one. A `send` or `resolveReason` that never settles also blocks the later rounds on that file (set a timeout in the caller), and awaiting a `round` on the same file inside `send` or `resolveReason` never ends.

Options (`opt`; unexpected values use the default as above): `nMissRecover` (2), `retryMs` (600000), `nRecoverKeep` (200, max recoveries kept), `now` (clock function), `formatTime` (receives a copy of the Date; changing it does not affect the retry throttling; it must return a non-empty string, otherwise `round` rejects with `invalid opt.formatTime: must return a non-empty string` without writing, because a non-string `notifiedAt` would make an issue look never notified: sent again every round and never recovered), `retries` (3), `debug`, `funLog`. Options of `round(issues, opt)`: `now` (Date or milliseconds), `send`, `resolveReason`, `debug`, `funLog`.

## Errors
- Required arguments are checked first and an invalid one throws synchronously (or rejects for `round`) without writing: `fdState`, `fpState` and `fp` of `readSysstate(fp)` must be non-empty strings without NUL, and neither blank nor with a blank folder or file name in them (`invalid fdState: must be a non-empty string`, `… must be a non-blank string`, `… must not contain a blank path segment`; blank means white space only, including full-width and no-break spaces), `items` of `judgeStale` must be an array (`invalid items: must be an array`), `issues` of `round` must be an array of valid issues (`invalid issues: must be an array`, `invalid issues[i]: must be an object with a non-empty string key`). Messages do not contain the given values.
- `opt` (and the `opt` of `round`) must be a plain object (prototype `Object.prototype` or `null`), `undefined` or `null`; anything else, including an instance of a class and an object made by `Object.create(proto)`, throws `invalid opt: must be an object` (rejects for `round`).
- `inp` of the recorder methods must be a plain object (same rule), `undefined` or `null`; anything else throws `invalid inp: must be an object` without writing (and `fail` does not record its error). An issue of `round` must be a plain object too.
- `opt.fn` is the write target: given and not a single file name, it throws `invalid opt.fn: must be a non-empty string`, `invalid opt.fn: must not contain a NUL character` or `invalid opt.fn: must be a single file or folder name (...)` (no value in the message) before anything is written.
- A custom `formatTime` must return a non-empty string, otherwise `invalid opt.formatTime: must return a non-empty string` is thrown (`round` rejects) before anything is written.
- Before a write, the previous state is read: a missing file (`ENOENT`) or broken content starts from an empty state, any other read error (e.g. `EBUSY`, `EACCES`, `EIO`) throws `Error('operation failed (code EBUSY)')` (rejects for `round`) without writing, so a temporary read error does not reset the counters or the notified issues (the errors of the round are kept, as after a failed write).
- With the default `formatTime`, a clock value whose local time has a year outside 0000–9999 (only possible with an injected clock, `opt.now` or the `now` of `round`) throws `invalid time: must be within years 0000~9999 for the default opt.formatTime` (rejects for `round`) without writing. The year is the one that would be written, i.e. with the offset rounded to the whole minute.
- A failed write throws (rejects for `round`): the target keeps its previous content and the temp file is removed. If the temp file can not be removed either, the error has a `leftovers` property, an array of `{ fn, msg }` (`fn` is the file name in the folder of the state file, without the path; `msg` tells why), so that it can be cleaned up later. Errors with a `code` are thrown as `Error('operation failed (code EPERM)')` with the `code` property (no paths in the message). After a failed `end`/`fail`, the errors of the round are kept, so `end` can be called again.
- `readSysstate` and `read()` return `{}` for a missing, unreadable or broken file. One leading byte order mark (added by some editors) is ignored everywhere a state file is read.

## Known limits
- Processes are not coordinated: when two processes write the same state file at the same time, the later write replaces the earlier one (counters or notified marks can be lost). Use a run lock in the caller. The ordering of `round` also only covers calls through one loaded copy of this package.
- The recorder reads, changes and writes the file synchronously, so calls in one process do not interleave.
- Notifications are at least once, not exactly once (see above).
- A field of an issue, or an extra field of the recorder, named `__proto__` is not kept.
- `onChange` that writes on every call, and `send` or `resolveReason` that awaits a `round` on the same file, never end.

## Breaking changes

### Later than 1.0.33

| Before | Now | What to change |
|---|---|---|
| On Windows, two `fpState` that differ only in letter case shared one queue of `round`, except when a word in the path ended with the Greek letter `Σ` and the file did not exist at that moment (for example, removed by another program while `send` was running) | They share one queue in that case as well | None |
| `fdState`, `fpState` and `fp` of `readSysstate(fp)` could be blank (white space only, such as a full-width space) or contain a blank folder or file name | They are refused: `invalid fpState: must be a non-blank string` or `invalid fpState: must not contain a blank path segment` | Give a name with visible characters; rename a state file or folder that has such a name |

### Later than 1.0.32

| Before | Now | What to change |
|---|---|---|
| A relative `fdState` or `fpState` was resolved at each read and write, so after `process.chdir()` another file was read and overwritten (a waiting `round` included) | It is resolved once, when `WSysstate` or `WSysstateAlarm` is called | None, unless you relied on it following the working directory: then create the recorder or the alarm again after changing it. A returned `fp` is unchanged, so give `readSysstate` an absolute path if the working directory may have changed |
| An Error whose `message` is `undefined`, `null` or not readable was recorded with the default text (e.g. `error (no message)`) although it had a `cause` or `errors` | The text of its `cause` or `errors` is recorded, as for an empty `message` | None, unless you compare with the default text |

### Later than 1.0.31

| Before | Now | What to change |
|---|---|---|
| A `round` called without awaiting it inside `send` or `resolveReason` of a `round` on the same file started at once, when no other round was waiting | It runs after the current one, like any other overlapping call | None, unless you relied on its `send` being called before the current round ended |

### Later than 1.0.30

| Before | Now | What to change |
|---|---|---|
| `errMsg` over `errMsgMaxLen` was cut to that length and `...` added, so it could be 3 characters longer | The total including `...` is within `errMsgMaxLen`; with 3 or less it is just cut | To keep the same amount of text, raise `errMsgMaxLen` by 3 |
| `errMsgMaxLen` over 4294967295 was accepted, and then `end` or `fail` threw | Treated as unexpected: the default 1000 is used | Give an integer from 1 to 4294967295 |
| `stateSkip` could be `running`, `done` or `error` | Treated as unexpected: `skipped` is written | Use another name, and check for it where the state is read |
| A plain object with a `message` (or `cause`) given as an error was reduced to that text | It is serialized as a whole, as documented | Give `err.message` to record only the text |
| `err` of `round` was empty when `send` threw an error without a message | `send failed (no message)` | An empty `err` now means nothing was thrown |
| Text over 20000 characters (messages, string fields of issues) was cut, with a note of the length | Kept (up to 2,000,000 characters) | Shorten long fields before giving them, if the size of the state file matters |
| Messages for an invalid `opt.fn` were all `invalid opt.fn: must be a single file name (...)` | One of three messages (see [Errors](#errors)); which values are accepted is unchanged | Compare with `invalid opt.fn: ` only |
| `timeMs` was free for your own fields, and `judgeStale` did not read it | Reserved in the state file; `judgeStale` uses a valid `item.timeMs` before `item.time` | Rename your field, or give `getTime: (it) => it.time` |
| `isDue` and the retry throttling compared the strings, which by default have no fraction of a second | They compare milliseconds, so the interval is no longer up to 999 ms short | None |
| Overlapping `round` calls on one file ran at the same time (issues could be sent twice or lost) | They run one after another | Do not await a `round` on the same file inside `send` or `resolveReason` |
| A recovery of an issue without `title` had `title: undefined` | The key is absent | None when read as `v.title` |
| Entries of `active` or `pendingRecover` in the state file that are not objects (a file changed by hand) made every `round` reject | They are skipped, the other entries are kept | None |
| `onChange` that wrote again was called for the inner write before its own call had returned, and the outer method then reset the round started inside | Inner writes are notified afterwards, and the round started inside is kept | Do not write unconditionally in `onChange` |
| A field that is a function: `toJSON` replaced the whole state file (or issue) | Not written (recorder: any function; issue: `toJSON`) | None |

New fields in the state files: `timeMs` (recorder), `lastRunMs` and `lastFailMs` (alarm). The existing fields, their format and order are unchanged, and older files are read as before. If a file is written by this version, then by 1.0.30 or earlier, and then by this version again, the older one leaves `lastRunMs` and `lastFailMs` (and `timeMs` when it runs with `keepExtras: true`) as they were, and they are used until this version writes the file again.

### 1.0.11 (default time string) and 1.0.14 (input checks and fixes)
The package now depends on wsemi `^1.9.104` (the input checks and fixes below use its `chkPath` with `segment`, `getOptReader` (`rd.strict`, `rd.int`, `rd.num`), `isPlainObj`, `pmConvertResolve` and `dtpick`).

The default time string is now made by wsemi `date2str` (requires wsemi 1.9.98 or later). Times whose local UTC offset is a whole number of minutes (all present-day time zones) are written as before.
- A clock value whose local time has a year outside 0000–9999 (only possible with an injected clock) now throws and nothing is written; before, a non-standard string that `Date.parse` cannot read was written. A custom `formatTime` still receives such values.

Input checks (valid use is not affected):
- `opt.fn` must be a single file name. An empty string, a number or another invalid value no longer falls back to `state.json` (it used to overwrite the state file of another job in the same folder), and a path such as `'sub/state.json'` or `'..\\x.json'` (written below or outside the folder) now throws `invalid opt.fn: …`. Use `fdState` for the folder.
- `opt`, `inp` and the issues of `round` must be plain objects. An instance of a class or an object made by `Object.create(proto)` now throws (rejects for `round`); before, `opt` passed the check and then every option silently took its default (e.g. the state was written to `state.json`, `staleMin` of `judgeStale` had no effect), `inp` lost its fields, and the inherited fields of an issue were dropped. (A plain object with a fake `Symbol.toStringTag` used to be rejected and is now accepted.)
- A custom `formatTime` that returns anything but a non-empty string now throws before writing; before, the value was written into the time fields (a non-string `notifiedAt` made `round` send the issue again every round and never send a recovery).
- Reading the previous state before a write now throws on any error other than a missing file (`ENOENT`) and writes nothing; before, such an error was taken as "no state" and the write reset the counters (or notified the active issues again). Broken content still starts from an empty state; `read()`, `readSysstate` and `isDue()` still give `{}`.

Fixes (no input change needed):
- `onChange` returning a rejected Promise (an `async` function that throws) no longer ends in an unhandled rejection; it is ignored like a thrown error.
- `resolveReason` returning a Promise is now waited for (the reason used to be `[object Promise]`, and a rejection was unhandled).
- For historical local mean time whose offset has seconds, the offset is now the nearest whole minute and the clock fields follow that offset, so the string reads back as the same instant (to the second); before, the seconds were dropped from the offset but kept in the clock fields, and the read-back differed by up to 59 seconds.

## Testing
```alias
npm test
```

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-sysstate/global.html).
