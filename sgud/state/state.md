# 現況

| 功能 | 狀態 | 規則帳本 | 測試 | 最近驗證 |
|---|---|---|---|---|
| 狀態紀錄器 `WSysstate` | 正式版完成(依賴 wsemi;遮憑證;輸入檢測) | R-SS-01、02、03、07、08、09、13 | `test/unit-recorder.test.mjs`、`test/unit-atomic.test.mjs`、`test/unit-onchange.test.mjs`、`test/unit-message.test.mjs`、`test/unit-cwd.test.mjs` | 2027-01-01,見下〈sc2072〉 |
| 逾時判定 `judgeStale` | 正式版完成 | R-SS-04、08、12 | `test/unit-judgeStale.test.mjs`、`test/unit-ms.test.mjs` | 同上 |
| 告警事項 `WSysstateAlarm` | 正式版完成(issues 無效即 reject;遮憑證;恢復通知保留事項之欄位,Gitea #276,1.0.8 已發布;事項 key 為物件原型屬性名者正確處理,第 841 項) | R-SS-05、07、08、09、11、12、13 | `test/unit-alarm.test.mjs`、`test/unit-atomic.test.mjs`、`test/unit-round.test.mjs`、`test/unit-ms.test.mjs`、`test/unit-message.test.mjs`、`test/unit-cwd.test.mjs` | 同上;第 841 項變異 8 項轉紅、3 項(只拿掉 `Object.hasOwn`)經隨機對拍確認等價(2026-12-03) |
| 讀檔 `readSysstate` | 正式版完成(無效路徑拋錯) | R-SS-08 | `test/unit-recorder.test.mjs`、`test/unit-readerr.test.mjs` | 同上 |
| 文件範例(JSDoc 與 README 之片段)可照抄執行 | 完成 | R-SS-10 | `test/unit-examples.test.mjs` | 同上 |
| 建置與標準檔 | `script.txt`、`toolg/` 5 支、設定檔、`.github/`、`g.mjs` 已建;dist 以 `toolg/gDistRollup.mjs` 建置可載入(require 與 import) | R-SS-10 | `test/unit-recorder.test.mjs`〈預設匯出〉 | 2026-12-04 |
| 日期與時間處理(第 846、866 項) | wsemi `^1.9.98`;預設時間字串用 wsemi `date2str`(第 866 項,自寫版已刪),本地年份超出 0000～9999 拋錯不寫檔,歷史之地方平時回讀為同一時刻;超出 `Date` 範圍之毫秒值視為無效;自訂 `formatTime` 不收本套件其後仍用之 `Date`;未直接使用 dayjs.第 846 項隨 1.0.10、第 866 項隨 1.0.11 發布 | R-SS-06、R-SS-12 | `test/unit-time.test.mjs`、`test/unit-recorder.test.mjs` | 2026-12-04:`npm test` 71 passing(連跑 5 次,`unit-time` 另單獨 20 次,另於 `npm pack` 安裝之目錄 1 次),變異 11 項轉紅,新舊對拍(16 時區)差異只在偏移含秒之時刻 |
| 輸入檢測與讀寫失敗政策(第 916 項,wsemi 下游審計;1.0.14) | wsemi `^1.9.104`;`opt.fn` 為寫入目標,給了而非單一檔名即拋錯(不改用預設,wsemi `chkPath` segment 判定);`opt`、`inp`、事項採 `isPlainObj`(類別實例、`Object.create(原型)` 者即無效);非同步 `onChange` reject 不成為未處理之 rejection;`resolveReason` 回傳 Promise 者 `round` 等其完成取值;自訂 `formatTime` 回傳非字串或空字串即拋錯;寫入前讀前次狀態遇非 ENOENT 之錯誤拋錯而不覆寫(`read()`、`readSysstate`、`isDue` 仍回 `{}`);整數、數字、布林、字串類 opt 改經 wsemi `rd.int`／`rd.num`／`isbol`／`isstr`;`judgeStale` 之項目 `isobj`、`typeof 'number'` 維持(D 類不改) | R-SS-05、06、08、12 | `test/unit-recorder.test.mjs`、`test/unit-alarm.test.mjs`、`test/unit-judgeStale.test.mjs`、`test/unit-readerr.test.mjs`、`test/tools/unhandled.mjs` | 2026-12-07:`npm test` 95 passing(連跑 4 次,另於 `npm pack` 解開之目錄 1 次;eslint 0 問題);修前(原碼)15 案紅、其餘 80 案為既有案與行為保持之護欄;新舊對拍 0 差異;mutcheck 最終全跑 killed 61/62,餘 1 項等價 |

## ss1826(2026-12-29):四件外審之發現(晚於 1.0.30)

- 改程式:判定另存毫秒欄(`timeMs`、`lastRunMs`、`lastFailMs`)、遮罩不截短、各型別之訊息依文件、`errMsgMaxLen` 為總長且有上限、`onChange` 內可再呼叫、寫檔失敗附 `leftovers`、同檔之 `round` 排隊並取複本、無 `title` 之恢復不帶此鍵、`stateSkip` 不收保留狀態名、讀檔去 BOM、函數值之附加欄位不寫入、`opt.fn` 改用 `rd.strictPath`.
- 只改文件:範例可照抄執行、通知為至少一次、進行中時 `timeEnd` 與 `durationMs` 為上一輪之值、警告每行程一次、跨行程不協調.
- 驗證:`npm test` 221 passing;對改前之 `src` 有 74 案紅;逐項改回 28 項皆轉紅;新舊隨機序列對拍 42,270 處 0 不同;mutcheck 285 項,殺 277(含補案後 18)、等價 5、無窮迴圈逾時 3.
- 驗收時另改(2026-12-29,mutcheck 之後):訊息為空之 `Error` 取其 `cause` 或 `errors` 之文字(同 1.0.30,不列為行為改變);排隊鍵於 Windows 轉小寫;狀態檔遭外部改壞者只略去壞的項.另以獨立模型隨機檢查 4 組種子約 25,000 次比對 0 不符(改前之 `src` 大量不符).
- 判準與站點見規則帳本 R-SS-01、02、03、05、07、08、12;經驗見 `sgud/exp/experience.md` 第七節.

## fa1926(2026-12-31):外審三件之修正(晚於 1.0.31)

- 改程式:同檔之 `round` 於 `send`、`resolveReason` 內不等待地再呼叫者排在本輪之後(`inOrder` 改用 wsemi `pmKeyMutex` 之 `startNow`,刪自寫計數;依賴 wsemi `^1.9.132`).
- 只改文件與測試:JSDoc 寫明訊息為空之 `Error` 取 `cause` 或 `errors` 之文字;`timeMs` 為保留欄位之作用補案.
- 驗證:`npm test` 225 passing;新增與改寫之案對改前之 `src` 有 3 案紅(另 1 案為補案,以移除 `timeMs` 證明轉紅);逐項改回 4 項皆轉紅;新舊隨機序列對拍 1,500 組 5,939 輪 0 不同、無未處理之拒絕;mutcheck 5 項全殺.
- 判準與站點見規則帳本 R-SS-01、R-SS-05;經驗見 `sgud/exp/experience.md` 第八節.

## sc2072(2027-01-01):外審與盤查之修正(晚於 1.0.32)

- 改程式:相對之 `fdState`、`fpState` 於建立當下定案,其後切換工作目錄不影響各方法之讀寫與排隊;`Error` 之 `message` 沒有文字者(空字串、`undefined`、`null`、讀取拋錯)一律取 `cause` 或 `errors` 之文字.
- 只改文件:事項內不可列舉之成員(含 `toJSON`)不支援.
- 驗證:`npm test` 249 passing;新增之案對改前之 `src` 有 17 案紅;逐項改回 11 項皆轉紅;新舊隨機序列對拍 5,245 次 0 不同;mutcheck 76 項全殺.
- 判準與站點見規則帳本 R-SS-05、R-SS-07、R-SS-13;經驗見 `sgud/exp/experience.md` 第九節.

## 2027-01-02:同檔判定改用共用函數(晚於 1.0.33)

- 改程式:`round` 之排隊鍵於 Windows 以 wsemi `foldFileName` 逐字元折疊:狀態檔當下不存在(如寄送期間被外部移除)而只能以所給之寫法比對者,字尾為希臘字母 `Σ` 之名稱亦不分大小寫(R-SS-05).
- 改程式(破壞性):`fdState`、`fpState`、`readSysstate` 之 `fp` 拒收本身或任一段為純空白者;其後以 wsemi `fsGetAbsPath` 定案,刪除自寫之 `toAbsPath`(R-SS-13).
- 未改:讀檔之 `readJsonCore` 維持自行判讀錯誤碼:換用 `fsReadJson` 之 `state` 會使 `ENOTDIR` 由拋錯變為沒有檔案.
- 驗證:`npm test` 248 passing;新增之案對改前之 `src` 為紅(拒收純空白之兩案另以拿掉 `nonBlank` 證明轉紅);全部碼位與 15 種名稱之新舊比對,改變者只有含字尾 `Σ` 或 `U+0130` 者;mutcheck 4 項全殺;eslint 0.
- 判準與站點見規則帳本 R-SS-05、R-SS-13;經驗見 `sgud/exp/experience.md` 第十節.

## 相容、限制與缺口

- 現行版本 1.0.33(第 866 項隨 1.0.11、第 916 項隨 1.0.14、ss1826 隨 1.0.31、fa1926 隨 1.0.32、sc2072 隨 1.0.33);上述 2027-01-02 之改動晚於 1.0.33(版本號、`dist`、`docs/` 由發布流程更新);行為改變見 README〈Breaking changes〉.1.0.7(含)以前寄存之待寄恢復只有 `key`、`title`、`reason`、`at`,1.0.8(含)以前以原型屬性名為 key 之事項缺 `since`,使用端須容許缺欄.
- 與使用端現行寫法之相容:以 10 步呼叫序列比對 `state`、`nFail`、`errMsg`、附加欄位,src 與 dist 皆相同(2026-11-30);狀態檔多出 `nRun`、`nFailTotal`、`timeStart`、`timeEnd`、`durationMs`、`timeLastErr`、`timeLastOk`.
- 已知限制:不處理多行程同時寫同一狀態檔;同一行程內同檔之 `round` 自動排隊,其 `send`、`resolveReason` 永不完成或於其內等待同檔之 `round` 者不會結束;事項之 `key` 與紀錄器之附加欄位不遮罩(R-SS-07).
- 已知限制(2026-12-29 裁定維持,README 載明):事項之欄位名(非 `key`)或紀錄器附加欄位名為 `__proto__` 者被丟棄(`pickIssue`、`pickExtras` 以一般物件承載;2026-12-03 第 841 項探測).
- 已知缺口(2026-12-04 第 846 項,2026-12-04 裁定維持):時間字串以 `Date.parse` 解讀——不存在之日期(`2026-02-30T00:00:00+08:00`)順延為次月之日;非 ISO 之字串(如 `abc 2026`)亦可能解出時間;數字字串作項目時間不當毫秒(`'0'` 解為 2000 年,13 位毫秒字串無效),而 `opt.now` 之數字字串當毫秒;只有日期之字串視為 UTC 午夜.理由:公開契約為「可解析之時間字串」,本套件寫出者恆合法;改判無效時未分組之單項永不判逾時.
- 已知缺口(2026-12-07 第 916 項,依主控分類未改):`judgeStale` 項目之 `isobj`(類別實例當一般項展開)、`typeof v === 'number'`(`new Number(1)` 不當毫秒)、時間字串之 `timeTZ2ms` 解讀(後輪),維持原行為.
- 待辦:無.
