# 規則帳本

本套件為排程與批次任務之狀態紀錄(`WSysstate`)、逾時判定(`judgeStale`)與告警事項狀態機(`WSysstateAlarm`);Node 專用,依賴 wsemi.需求出處:使用端,Gitea #249.

| 條號 | 規則 | 測試檔 |
|---|---|---|
| R-SS-01 | 保留欄位由套件維護 | `test/unit-recorder.test.mjs` |
| R-SS-02 | 連續失敗輪數之語意;`onChange` 內再呼叫 | `test/unit-recorder.test.mjs`、`test/unit-onchange.test.mjs` |
| R-SS-03 | 寫檔一律原子 | `test/unit-atomic.test.mjs` |
| R-SS-04 | 逾時判定 | `test/unit-judgeStale.test.mjs`、`test/unit-ms.test.mjs` |
| R-SS-05 | 告警事項之狀態機;同檔之 `round` 排隊 | `test/unit-alarm.test.mjs`、`test/unit-round.test.mjs` |
| R-SS-06 | 判斷、opt 讀取、訊息、截斷、讀寫檔一律用 wsemi | 盤點指令 |
| R-SS-07 | 呼叫端之訊息轉文字、遮憑證(D3)、截長 | `test/unit-message.test.mjs`、`test/unit-recorder.test.mjs`、`test/unit-alarm.test.mjs` |
| R-SS-08 | 輸入之檢測與失敗通道(K2、K3、V4、§5.1、P4、V17) | `test/unit-recorder.test.mjs`、`test/unit-alarm.test.mjs`、`test/unit-judgeStale.test.mjs`、`test/unit-readerr.test.mjs` |
| R-SS-09 | 對外函數固定內建 fs,注入 fs 只在 Core | `test/unit-atomic.test.mjs` |
| R-SS-10 | 只有預設匯出;建置與標準檔依 dspec | `test/unit-recorder.test.mjs`〈預設匯出〉 |
| R-SS-11 | 以呼叫端給之任意字串為鍵之物件不含原型 | `test/unit-alarm.test.mjs`、`test/unit-judgeStale.test.mjs` |
| R-SS-12 | 預設時間字串與時間值之範圍;判定用毫秒欄 | `test/unit-time.test.mjs`、`test/unit-ms.test.mjs`、`test/unit-recorder.test.mjs` |
| R-SS-13 | 相對路徑於建立當下定案 | `test/unit-cwd.test.mjs` |

## R-SS-01:狀態檔之保留欄位由套件維護,呼叫端不得覆寫

- `state`、`time`、`timeMs`、`timeStart`、`timeEnd`、`durationMs`、`nRun`、`nFail`、`nFailTotal`、`timeLastOk`、`timeLastErr`、`errMsg`、`skipReason`、`history` 為保留欄位;呼叫端之 `inp` 含之即忽略(`src/WSysstateCore.mjs` 之 `RESERVED`、`pickExtras`).附加欄位為呼叫端之資料,原樣寫入(不遮罩).
- 保留欄位各有兩個可觀察之作用(2026-12-31):呼叫端給之值不被讀取(存取器不觸發),且 `keepExtras` 時檔內原有者不當成附加欄位沿用而改變鍵之次序.`timeMs` 之值隨後必由本輪之值蓋過,故只比對其值之測試分不出它在不在 `RESERVED` 內;須比對整份檔案文字與存取次數.
- 附加欄位之值為函數者不取,各鍵只讀一次(2026-12-29):名為 `toJSON` 者置於頂層會使整個狀態檔被其回傳值取代;巢狀物件自帶 `toJSON` 者依 JSON 標準,循環參照與 `BigInt` 拋錯而不更動原檔(內部狀態亦不變).同形站點(把呼叫端之鍵值展開到寫檔物件者;盤點:Grep `Object\.keys\(i(np|t)\)` 於 `src/`):`WSysstateCore.mjs` 之 `pickExtras`、`WSysstateAlarmCore.mjs` 之 `pickIssue`(只略過名為 `toJSON` 之函數:其他函數欄位照舊交給 `send`,寫檔時由 JSON 略去)——已套.
- 事項欄位之不可列舉成員不支援(2027-01-01 裁定,README 載明):`snapVal` 之複本只含可列舉者,故巢狀物件以不可列舉方式所帶之 `toJSON` 不生效.要以 `toJSON` 決定寫入內容者,由呼叫端先轉為一般資料.
- 驗證:`test/unit-recorder.test.mjs`〈保留欄位不得由inp覆寫〉〈附加欄位之值為函數者〉〈附加欄位內巢狀物件自帶toJSON者〉〈附加欄位之各鍵只讀一次〉;`test/unit-round.test.mjs`〈事項帶名為toJSON之函數者〉〈事項欄位為類別實例〉;`test/unit-ms.test.mjs`〈附加欄位給了timeMs者忽略而不讀取其值〉.

## R-SS-02:連續失敗輪數之語意

- 有錯誤之輪(`error` 至少一次、或 `fail`)結束時 `nFail` 加 1、`errMsg` 為本輪摘要;成功之輪歸零並清空;`begin`、`update`、`skip` 沿用不變.
- `begin` 時前次狀態仍為 `running` 者(前一輪未結束即被終止),預設計為失敗之一輪(`detectInterrupted`).
- `state` 為 `error` 者 `errMsg` 不為空:`error` 之空訊息記為 `error (no message)`,`fail` 之空訊息記為 `round failed (no message)`.
- `history` 只在 `nHistory > 0` 時寫入與沿用(至多 `nHistory` 則).
- 寫檔失敗時本輪之錯誤與開始時間保留(重置在寫檔成功之後、`onChange` 之前),可再呼叫 `end`.
- `onChange` 內可再呼叫本紀錄器之各方法(2026-12-29):換輪(`setRound`)在寫檔成功後、通知之前,故內層之結果同「外層返回後才呼叫」——檔案、內層回傳值、`getRound` 為最新,外層回傳其自己所寫者.內層寫入之通知排入佇列,於本次回調返回後送出(先發生者先通知).不設通知次數上限:每次皆寫入之 `onChange` 不會結束,README〈Known limits〉載明.站點全集(盤點:Grep `callOnChange\(|setRound\(` 於 `src/`):`WSysstateCore.mjs` 之 `notify`、`write` 各 1 處.
- 驗證:`test/unit-recorder.test.mjs`〈一輪之生命週期〉〈錯誤摘要〉〈前次狀態仍為running〉〈skip〉〈nHistory〉;`test/unit-atomic.test.mjs`〈寫檔失敗時本輪之錯誤保留〉;`test/unit-onchange.test.mjs`(外層 5 × 內層 8 之表,與次序、複本、拋錯、寫檔失敗).

## R-SS-03:寫檔一律原子,占用類錯誤重試,失敗不留暫存檔

- 一律經 `src/_util.mjs` 之 `writeJson` → wsemi `fsWriteTextAtomicCore`(暫存檔名、重試間隔 50、100、150…毫秒、占用類 EPERM／EBUSY／EACCES 之判定皆由 wsemi 單一擁有);`opt.retries` 預設 3(非負整數,數字字串轉換後使用;非預期改用預設).失敗拋錯(錯誤經 `maskDiagErr`;wsemi 把帶 `code` 之錯誤改為 `operation failed (code X)`、保留 `code`)、目標維持原內容、清除暫存檔;暫存檔亦清除不掉者,錯誤附 `leftovers`(`[{ fn, msg }]`:只含檔名,`msg` 為 wsemi 之固定詞彙,不含路徑),無殘留者不帶此屬性(2026-12-29).寫檔成功時暫存檔已改名為目標檔,無從殘留,故沒有「成功而有殘留」之提示.
- 不選 wsemi 之 Safe 系(`fsCopyFileSafe` 等):其為複製、刪除、更名之安全版,不是寫入文字;寫入狀態檔所需之「暫存檔加改名」正是 `fsWriteTextAtomic`.
- 站點全集(盤點:Grep `writeJson\(` 於 `src/`):`WSysstateCore.mjs` 之 `write`(1 處)、`WSysstateAlarmCore.mjs` 之 `save`(1 處);兩者皆傳 `retries`.
- 驗證:`test/unit-atomic.test.mjs`(注入 fs 之占用類錯誤、`retries` 各值、非占用類不重試、失敗不留暫存且目標不變、〈暫存檔無法清除時〉、對外函數以內建 fs 寫入之接線案).

## R-SS-04:逾時判定以群組內最新時間、超過才算

- 門檻(分鐘)為函數或同一正數(數字字串亦可);超過(不含等於)才算;時間無效之項不參與群組最新時間之選取,群組(未分組者即該項)無任何有效時間者不判.
- 預設之項目時間為 `item.timeMs`(有效毫秒數),沒有才取 `item.time`(R-SS-12).
- 驗證:`test/unit-judgeStale.test.mjs`、`test/unit-ms.test.mjs`.

## R-SS-05:告警事項之去重、恢復與重試節流

- 已通知者不重複通知;連續 `nMissRecover` 次不成立才恢復,未通知者靜默移除;只在寄送失敗後依 `retryMs` 節流;寄送前先記失敗時間、成功才清除;`send` 為 null(或非函數)時保留待通知;`resolveReason` 回空字串或拋錯時理由為 `recovered`.
- `resolveReason` 回傳 Promise(`ispm`,如 async 函數)者 `round` 等其完成後取其值為理由(2026-12-06,第 916 項):reject 視同拋錯(理由 `recovered`)、不成為未處理之 rejection;同步回傳值不經 `await`(無寄送時 `round` 於呼叫當下即同步寫入,時點同修前).依據:`round` 本為 async,等待為相容之延伸;修前 Promise 被 `maskText` 序列化為 `[object Promise]`,reject 無人處理.永不完成者使 `round` 不結束,時限由呼叫端自設(同 `send`).不採「只收同步而拒 thenable」:async 取理由(查資料庫等)為合理用法,拒收等於把修前之錯誤改成新錯誤.只認原生 Promise(`ispm`),不處理自訂 thenable.
- `issues` 非陣列或任一事項無效即 reject,不讀寫狀態檔(原型把非陣列當成「本輪無事項」,漏傳兩輪即誤報已恢復).
- 恢復通知為 `{ key, ...事項之欄位, reason, at }`:保留事項保存於狀態檔之欄位(含 `since`、`notifiedAt` 與呼叫端欄位;不含內部計數 `nMiss`),`key`、`reason`、`at` 以恢復之值為準;未寄出者連同欄位保存,至多 `nRecoverKeep` 則;舊版留下之待寄恢復原樣寄出.需求出處:使用端,Gitea #276(使用端要列開始時間與異常期間;1.0.7 以前只保留 `key`、`title`、`reason`、`at`).
- 事項欄位須於呼叫 `resolveReason` **之前**深複製:回呼收到事項本身,其增改未經遮罩(R-SS-07),且不可序列化之值(如 BigInt)使寫檔拋錯、其後每輪皆敗.`title` 例外,取值時點在呼叫之後(沿用 1.0.7;回呼改寫之 `title` 不再遮,同 1.0.7);其時仍無 `title` 者不帶此鍵(回傳值、交給 `send` 者、狀態檔一致,2026-12-29).
- 同一行程內對同一狀態檔重疊之 `round` 依呼叫順序先後執行(2026-12-29;`inOrder`,wsemi `pmKeyMutex`,鍵為 `keyOf`:建立當下所定之絕對路徑(R-SS-13)經 `fsRealPath` 所得之實際位置,Windows 另以 wsemi `foldFileName` 逐字元轉小寫(不以整串轉小寫:字尾之 `Σ` 得到另一字元而與其小寫不同)〔檔名之大小寫隨最近一次寫入所給之寫法而變,因寫檔以改名完成〕,同 w-orm-lmdb、w-orm-lowdb、w-dwdata-source;模組層單例故跨實例):前面無人者於呼叫當下即開始(`pmKeyMutex` 之 `startNow`;同步 `resolveReason` 且無寄送時之寫入時點不變),各輪成敗互不影響,用畢即移除紀錄.**先登記於佇列才開始執行**(2026-12-31):`send`、`resolveReason` 之同步區段內不等待地再呼叫同檔之 `round` 者排在本輪之後;先執行才登記者,該輪會插隊,其結果隨即被本輪之寫檔蓋掉而 `lastRunMs` 倒退.站點全集(盤點:Grep `inOrder\(|startNow` 於 `src/`):`WSysstateAlarmCore.mjs` 之 `inOrder` 一處定義、`round` 一處使用;不自行計數(wsemi 1.9.132 起提供).不用 `pmQueue`:其無鍵之概念且每件工作前延遲 1 毫秒.`send`、`resolveReason` 永不完成者使同檔其後各輪一直等待,於其內等待同檔之 `round` 者互相等待,README 載明,不設時限(時限由呼叫端自設,同上).跨行程、同時載入兩份本套件者不排隊.紀錄器之讀改寫為同步,同一行程內不交錯,不需排隊.
- 使用端之資料與回呼以複本隔開(2026-12-29;`snapVal`):`issues` 之欄位於呼叫當下深複製,`now`、`send`、`resolveReason` 於呼叫當下取定;交給 `send` 之 `toNotify`、`recovers` 為複本,標記已通知用內部資料.類別實例原樣沿用(複製會失去私有欄位).站點全集(盤點:Grep `snapVal\(` 於 `src/`,2 處):`pickIssue`、`evaluate` 之 `send`.
- 通知為至少一次:`send` 回 `true` 後寫檔失敗(該輪 reject)者下一輪再寄;不改為「先標記再寄」(會漏寄).收件端以 `key` 加 `since`(新事項)或 `at`(恢復)去重,README 載明.
- `err` 為 `send` 拋錯之訊息,拋錯而無訊息者為 `send failed (no message)`,未拋錯者為空字串.
- `toNotify` 為 `{ key, ...事項之欄位 }`,含 `nMiss`(未改;與恢復通知之差:恢復通知無 `nMiss`、多 `reason`、`at`,且欄位一律為 JSON 值).
- 站點全集(盤點:Grep `pendingRecover\.push` 於 `src/`):`WSysstateAlarmCore.mjs` 之 `evaluate`(1 處).
- 狀態檔遭外部改壞(`active` 之項或 `pendingRecover` 之元素非物件、項內自帶異值 `key`)者只略去壞的那幾項,`round` 照常(2026-12-29;`readActive`):修前每輪皆拋錯,告警自此失效.驗證:`test/unit-readerr.test.mjs`〈告警: 狀態檔之active或pendingRecover含非物件之項〉.
- 驗證:`test/unit-alarm.test.mjs`〈同一事項只通知一次〉〈恢復通知保留事項之欄位〉〈resolveReason於item上之增改〉〈升版前留下之狀態〉〈待寄之恢復只保留最近nRecoverKeep則〉〈事項缺title或title為空字串〉〈恢復待寄時同一事項又成立〉〈憑證遮罩〉〈resolveReason回傳Promise〉〈resolveReason為同步函數時不經await〉;`test/unit-round.test.mjs`(重疊、後一輪進行中時再呼叫、於 `send` 或 `resolveReason` 內再呼叫、本輪寫檔失敗而其後各輪照常、不留排隊紀錄、快照、複本、無 title).

## R-SS-06:判斷、opt 讀取、訊息、截斷、讀寫檔一律用 wsemi,不自寫等價實作

- 用 `isestr`、`isstr`、`isbol`、`isobj`、`isPlainObj`、`isfun`、`isenum`、`ispm`、`chkPath`、`dtpick`、`pmConvertResolve`、`date2str`、`getOptReader`(含 `rd.int`、`rd.num`、`rd.strictPath`)、`isErr`、`getErrorMessage`、`strTruncate`、`maskDiagText`、`maskDiagErr`、`fsReadJsonCore`、`fsWriteTextAtomicCore`、`fsRealPath`、`pmKeyMutex`、`oo`(JSON 值之深複製;2026-12-15 起 3 處,只用於已寫檔成功或取自狀態檔之值——`oo` 對不可序列化者回 `{}` 而不拋錯,不得用於尚未驗證之值)(皆以 `wsemi/src/<名>.mjs` 深層匯入;不用底線開頭之內部模組).呼叫端給之任意值(未驗證可否序列化)之深複製用 `lodash-es` 之 `cloneDeepWith`(`snapVal`,由 wsemi 帶入).盤點:Grep `JSON\.parse` 於 `src/` 須 0.wsemi 依賴下限 `^1.9.129`(`rd.strictPath`、`fsReadJsonCore`、`maskDiagText` 之 `maxInput` 於此版皆有).
- 站點處置(2026-12-06,第 916 項,wsemi 下游盤查 ST1~ST15):已套——ST1 `chkOpt`、`chkInp`、`pickIssue` 改 `isPlainObj`;ST2 路徑之一般參數(`chkPath` 只包失敗通道)與 `rdEstr`(`stateSkip`,2026-12-29 起為 `rdStateName`,另排除保留狀態名)之判定改 wsemi `chkPath` 基本款(語料 20 值與舊判定逐位相同);ST3 `opt.fn` 見 R-SS-08;ST4 `rdInt` 改 `rd.int`(語料 51 值〔min 為 0 與 1 各一〕只差 `-0`→`0`,不可觀察);ST5 `isDue` 之 `minMs` 改 `rd.num`(同語料,只差 `-0`→`0`);ST6 `onChange` 經 `pmConvertResolve`;ST7 `typeof` 之字串、布林判定改 `isstr`、`isbol`、`isestr`(`typeof v === 'number'` 不在此列,保留);ST8 `carry` 之取欄位改 `dtpick`(取自狀態檔之 JSON 值,無 `undefined`,鍵序同).刻意不套(D 類)——ST9 `isDateMs`、`isTimeVal`、`getClock`;ST11 `readJson`(R-SS-09 須注入 fs);ST12 狀態檔值之 `isobj` 判定與 `judgeStale` 之項目 `isobj`(項目為呼叫端之任意物件,類別實例之存取器欄位可正常讀,改 `isPlainObj` 會使其靜默不判);ST13 JSON 往返深複製(`oo` 失敗靜默回 `{}`);ST14 `snapArr`;ST15 `judgeStale` 之門檻(函數或正數之聯合型).待另輪——ST10 `toMs`(待 wsemi `timeTZ2ms`,第 920 項).
- 盤點(2026-12-06):Grep `typeof` 於 `src/` 只得 `_util.mjs` 之 `typeof v === 'number'` 1 處(ST9 之 `toMs`);Grep `isobj\(` 於 `src/` 只得狀態檔值與 `judgeStale` 項目之判定(上列 ST12),`chkOpt`、`chkInp`、`pickIssue` 為 0.
- 自寫而保留者:`isDateMs`／`isTimeVal`(Date 物件與毫秒範圍之判定)、`toMs`(狀態檔之時間值轉毫秒)、`normState`(本套件之欄位整理)、`formatTimeDef`(只包 `date2str` 之失敗通道,不自組時間字串,見 R-SS-12).日期之曆法運算(加減日月年、月末、日之存在)本套件沒有;日後需要時一律用 wsemi(`addDay`、`addMonth`、`addYear`、`getMonthLastDay`、`isday` 等),不自寫.
- 本地時間字串之格式化用 wsemi `date2str`(2026-12-04,wsemi 1.9.98,第 866 項;此前自寫,第 846 項);不用 dayjs 之 `format`(位移捨入至 15 分).`date2str` 自 wsemi 1.9.98 起可用;本套件現行之依賴下限見本條第一點.
- 不改用 wsemi `isDate` 判 Date 物件:本處只判「是否無效日期」,`isDate` 另帶字串解析路徑(含 dayjs)進 dist.
- 盤點:Grep `^import .* from 'wsemi/src/_` 於 `src/` 須 0 筆;Grep `Atomics\.wait|renameSync|readFileSync|BUSY_CODES` 於 `src/` 只得兩個 Core 之 JSDoc(注入 fs 須提供之方法)各 1 筆,程式碼 0 筆;Grep `getTimezoneOffset|getFullYear|getMonth\(|getDate\(|getHours\(|getMinutes\(|getSeconds\(|padStart|dayjs` 於 `src/` 須 0 筆(不自組時間字串).

## R-SS-07:呼叫端之訊息遮憑證(診斷輸出與遮罩 D3;比照排程調度類不套 D2)

- 經 `src/_util.mjs` 之 `maskText`:先轉文字(`toText`)再 `maskDiagText`(只遮憑證:網址帳密、password=／token= 等鍵值、Bearer),遮罩套在最後之字串.
- 轉文字(2026-12-29;「沒有文字」之範圍 2027-01-01 改):`Error`(wsemi `isErr`,含他領域者與 `AggregateError`)取其 `message` 之文字;`message` 沒有文字者(空字串、`undefined`、`null`、讀取拋錯)取其 `cause` 或 `errors` 之文字(wsemi `getErrorMessage`),皆無則為空.判準為「不是非空字串者一律再看 `cause`、`errors`」,不得只判恰為空字串;`message` 為物件等其他值者照舊序列化.因 `getErrorMessage` 只在 `message` 恰為空字串時兩者皆看,故交其 `message` 為空字串、`cause` 與 `errors` 同原錯誤之替身,不改原錯誤.理由:Node.js 連線至有多個位址之主機而全部失敗時,`AggregateError` 之 `message` 為空,原因只在 `errors` 內,只用預設字樣即失去原因;字串原樣;其餘序列化,含帶 `message` 之一般物件與類別實例(以 `{ message: 物件 }` 交 `getErrorMessage`,沿用其循環、`BigInt` 之降級).空訊息之字樣:`error` 為 `error (no message)`、`fail` 為 `round failed (no message)`、`send` 拋錯為 `send failed (no message)`、恢復理由為 `recovered`、`skip` 之理由為空字串.
- 遮罩不截短:`maxInput` 依輸入長度給(wsemi 預設逾 20000 字元即截短並加註記;上限 2000000,逾此者只留前段,README 載明).截長只由 `errMsgMaxLen` 決定,於遮罩後套用:總長含 `...` 不超過該值,不大於 3 者直接截斷,不切開代理對;有效範圍 1～4294967295(wsemi `strTruncate` 之上限,逾此其拋錯而使 `end`、`fail` 寫不出).站點全集(盤點:Grep `cutErrMsg\(|strTruncate\(` 於 `src/`):`WSysstateCore.mjs` 之 `finish`(1 處,定義 1 處).
- 站點全集(盤點:Grep `maskText\(` 於 `src/`):紀錄器 `error`、`fail`、`skip`(3 處;`errMsg`、`history[].errMsg`、`getRound().errMsgs` 由 `error`／`fail` 之已遮文字組成);告警 `pickIssue` 之字串欄位(key 除外)、恢復理由、`send` 之錯誤(3 處);`writeJson` 之 `leftovers` 訊息(1 處).寫檔失敗之錯誤經 `maskErr`(`maskDiagErr`).
- 刻意不遮:事項之 `key`(識別字,遮罩可使不同事項合併;README 載明勿放憑證)、紀錄器之附加欄位(呼叫端之資料)、事項之非字串欄位.
- 驗證:`test/unit-recorder.test.mjs`〈憑證遮罩〉(含 wsemi 共用語料 T07 之接線)、`test/unit-alarm.test.mjs`〈憑證遮罩〉;`test/unit-message.test.mjs`(各型別之表、長文字、截長、`message` 沒有文字之各種情形).

## R-SS-08:輸入之檢測與失敗通道

| 入口 | 一般參數 | opt | 通道 |
|---|---|---|---|
| `WSysstate(fdState, opt)`、`WSysstateAlarm(fpState, opt)` | 非空字串、不含 NUL(wsemi `chkPath`) | V4(`isPlainObj`:類別實例、`Object.create(原型)` 無效);`opt.fn` 為寫入目標,嚴格讀取(見下) | 同步 throw |
| 紀錄器 `begin`／`update`／`end`(inp)、`fail`(errMsg, inp)、`skip`(reason, inp) | inp:undefined／null 為未給,其餘非一般物件(`isPlainObj`)無效;訊息為任意值(X) | — | 同步 throw,先於寫檔;`fail` 之 inp 無效時不記錯誤 |
| `readSysstate(fp)` | 非空字串、不含 NUL(無效不當成不存在,P4) | 無 opt | 同步 throw |
| `judgeStale(items, opt)` | 陣列 | V4 | 同步 throw |
| `round(issues, opt)` | 陣列,各事項為一般物件(`isPlainObj`)且含非空字串 key | V4 | reject,先於讀寫狀態檔 |
| `isDue(minMs, now)` | 帶預設之位置參數(視同 opt 鍵,K2) | — | 非預期改用預設 |

- opt 各鍵一律經 `getOptReader`(K3:非預期視為未給、改用預設;`opt.debug` 為 true 時警告,不含傳入之值),**唯寫入目標 `opt.fn` 例外**(下條);數字類收數字字串(K7),轉換後使用(K4;整數類用 `rd.int`、數值類用 `rd.num`).
- **寫入目標 `opt.fn`**(2026-12-06,第 916 項;dspec〈輸入參數之檢測機制〉§11〈寫入或刪除目標之路徑 opt 比照〉,原 K3 一律改用預設與之不符,改本條):以 `rd.strictPath(key, def, { segment: true })` 讀(2026-12-29,第 1146 項;此前為 `rd.strict` 加自寫訊息,64 值逐值比對收拒 0 處不同,只有訊息改變),判定與訊息由 wsemi `chkPath` 擁有——須為單一檔名(非空字串、不含 NUL、路徑分隔字元、`<>:"|?*` 與控制字元,不為 `.`、`..`、Windows 保留裝置名,尾端非點或空白);給了而無效即同步 throw(不含輸入值):非字串或空字串 `invalid opt.fn: must be a non-empty string`、含 NUL `invalid opt.fn: must not contain a NUL character`、其餘 `invalid opt.fn: must be a single file or folder name (no path separators, not '.' or '..', no control characters or <>:"|?*, no trailing dot or space, not a Windows reserved device name)`,先於任何寫入;`undefined`、`null` 為未給(預設 `state.json`);不警告.理由:改用預設會靜默改寫同資料夾他任務之 `state.json`,`..\x.json` 則寫到資料夾外.子資料夾以 `fdState` 表達,`opt.fn` 不收路徑.站點全集(盤點:Grep `rdFileName|path\.join\(fdState` 於 `src/`):`WSysstateCore.mjs` 之 `fn`(1 處)——已套;`fdState`、`fpState` 為必須參數,已由 `chkPath` 檢測;`stateSkip` 為寫入之值而非路徑,不屬寫入目標,維持 K3.
- **自訂狀態名 `opt.stateSkip`**(2026-12-29):與本套件自行寫入之狀態名(`STATES`:`running`、`done`、`error`)相同者為非預期,用預設 `skipped`;否則略過之輪被當成進行中(下一輪多計一次中斷)、成功或失敗.自訂名稱類選項之全集(盤點:Grep `rdStateName|rdStr|rdFileName` 於 `src/`):只有 `stateSkip` 為狀態名——已套.
- 損毀之判定(2026-12-29):檔首恰一個 BOM 去除後解析(編輯器另存者不是損毀),其餘解析失敗者仍為損毀.全部讀檔入口經同一 `readJsonCore`(wsemi `fsReadJsonCore`),故 `read`、`readSysstate`、`isDue` 與寫入前之讀取一致.
- 函數型選項回傳無效時,於使用時 throw:`opt.now` 回傳須為有效時間(`invalid opt.now: must return a valid Date or milliseconds`);**`opt.formatTime` 回傳須為非空字串**(2026-12-06,第 916 項;`invalid opt.formatTime: must return a non-empty string`,先於任何寫入;預設函數自有之年份拋錯不變).理由:其值寫入時間欄,告警之 `notifiedAt` 非字串即永被 `isestr` 視為未通知,事項每輪重寄且無恢復通知.紀錄器為同步 throw,告警 `round` 為 reject.站點全集(盤點:Grep `rdFormatTime|rdFun\(rd, 'formatTime'` 於 `src/`):`WSysstateCore.mjs`、`WSysstateAlarmCore.mjs` 各 1 處(皆經 `rdFormatTime`)——已套.
- **讀取失敗**(2026-12-06,第 916 項;主控裁示 12-05 裁 5②甲):寫入類(紀錄器 `begin`、`update`、`end`、`fail`、`skip`,告警 `round`)讀前次之狀態時,檔案不存在(`ENOENT`)或內容損毀自空狀態起算(載明行為不變),**其餘讀取錯誤(`EBUSY`、`EACCES`、`EIO`、`EISDIR`、注入之 fs 拋出非 Error 之值等)拋錯而不寫檔**(錯誤經 `maskErr`:`operation failed (code X)`,保留 `code`);紀錄器本輪之錯誤與開始時間保留(讀取在重置之前)、告警不呼叫 `send`.讀取類(`read()`、`readSysstate`、`isDue()`)不變:讀不到回 `{}`、視為到期.理由:暫時之錯誤被當成「不存在」,隨後之寫入使計數歸零、已通知之事項被重複通知並覆寫.只認 `ENOENT` 為不存在(含 `ENOTDIR` 者亦拋錯:其後之寫入本即失敗).站點全集(盤點:Grep `readJsonStrict|readJson\(` 於 `src/`):`readJsonStrict` 3 處(紀錄器之 `readPrev`、告警之 `readPrev`,定義 1)——已套;`readJson` 3 處(紀錄器 `read`、告警 `read`、`readSysstate`)——讀取類,刻意不套.
- 訊息依 V19:`invalid <名稱>: must be <種類描述>`,不含輸入值(V20).
- 驗證:各測試檔之〈一般參數無效〉〈opt本身非一般物件〉〈opt各鍵非預期〉案;`test/unit-recorder.test.mjs`〈opt.fn〉3 案、〈opt與inp為類別實例〉2 案、〈自訂formatTime回傳非非空字串〉、〈整數類opt之各種值〉、〈stateSkip〉;`test/unit-alarm.test.mjs`〈opt為類別實例〉〈事項為類別實例〉〈自訂formatTime回傳非非空字串〉〈isDue之minMs各種值〉;`test/unit-judgeStale.test.mjs`〈opt為類別實例〉;`test/unit-readerr.test.mjs`(讀取失敗 5 案、BOM).

## R-SS-09:對外函數固定內建 fs,注入 fs 只在 Core

- `WSysstate`、`WSysstateAlarm`、`readSysstate` 固定內建 fs(比照 wsemi 對外 fs 函數);`WSysstateCore`、`WSysstateAlarmCore` 收注入之 fs,只供測試注入寫檔之占用類錯誤,不列入對外介面(README 不載).原型之 `opt.fs` 已移除.
- 驗證:`test/unit-atomic.test.mjs`(Core 注入案,與對外函數以內建 fs 寫入之接線案).

## R-SS-10:只有預設匯出;建置與標準檔依 dspec

- `src/WSysstate.mjs` 只有預設匯出,`judgeStale`、`WSysstateAlarm`、`readSysstate` 掛為其屬性(dist 為 UMD:具名與預設並用時,下游之預設匯入取到物件、ESM 之具名匯入取不到).
- `toolg/gDistRollup.mjs` 為單一入口 `WSysstate.mjs`(`'./src'`、`'./dist'`,external 為 `path`、`fs`);其餘 toolg、`script.txt`、設定檔依〈自有套件之發布與建置腳本〉A 型,參照 w-syslog.無 `.npmignore`(〈自有套件之npm發布範圍〉之兩種情形皆不符).
- 公開文件之範例照抄即可執行且輸出同所註(2026-12-29):JSDoc 之 `@example` 與 README 之 `js`、`alias` 片段皆自足(自備暫存資料夾與示意函數,結束即刪),每個 `console.log` 之次一行註明輸出.
- 驗證:`test/unit-examples.test.mjs`(抽出 9 段,各於子行程實跑並比對輸出);`test/unit-recorder.test.mjs`〈預設匯出掛有…〉;dist 以 `node toolg/gDistRollup.mjs` 建置後以 require／import 載入.

## R-SS-11:以呼叫端給之任意字串為鍵之物件不含原型,判有無用 Object.hasOwn

- 事項之 `key` 為任意非空字串(含 `constructor`、`toString`、`__proto__`、`hasOwnProperty` 等物件原型屬性名);各階段(成立、通知、再次成立、不成立、恢復、移除、重寄、狀態檔往返)與一般 key 一致.
- 以 `key` 為鍵之物件以 `Object.create(null)` 承載(讀入狀態檔之 `active` 以 `Object.assign` 放入該物件,`__proto__` 鍵照一般屬性寫入);判有無一律 `Object.hasOwn`.不用 `Map`:`toNotify` 之順序隨物件鍵序(數字字串排前),改用 `Map` 會改變既有輸出之順序.
- 站點全集(盤點:Grep `kpIss|active\[` 於 `src/`):`WSysstateAlarmCore.mjs` 之 `kpIss`(承載 1 處、讀 2 處)、`active`(承載 1 處、讀寫經 `Object.keys` 或 `Object.hasOwn`)——已套.`judgeStale.mjs` 之 `kpNewest`:鍵恆帶 `g:`／`i:` 前綴,不與原型屬性同名——刻意不套(以〈群組名與物件原型屬性同名…〉案釘住).
- 範圍外(未套):事項之**欄位名**與紀錄器附加欄位之欄位名為 `__proto__` 者(`pickIssue` 之 `fields[k]`、`pickExtras` 之 `r[k]`)仍被丟棄,與 1.0.8 以前同;未裁示.
- `read()` 回傳之狀態檔內容仍為一般物件(介面未改):呼叫端以原型屬性名取 `read().active[key]` 而該事項不存在時,取到的是原型之成員,須自行以 `Object.hasOwn` 判斷.
- 舊狀態檔:1.0.8(含)以前以原型屬性名寫下之事項缺 `since`,不補造(首次成立時間已不可知);原卡住者升版後照常累計 `nMiss` 並恢復.
- 驗證:`test/unit-alarm.test.mjs`〈事項之key為原型屬性名「…」〉(成員取自 `Object.getOwnPropertyNames(Object.prototype)`)〈多個原型屬性名之key並存〉〈原型屬性名之key其他階段〉〈key為__proto__之事項其欄位名不影響他事項之判定〉〈升版前以原型屬性名寫下之未通知條目〉〈升版前以原型屬性名寫下之已通知條目〉;`test/unit-judgeStale.test.mjs`〈群組名與物件原型屬性同名〉.

## R-SS-12:預設時間字串與時間值之範圍

- 預設之時間字串(`formatTimeDef`,經 wsemi `date2str`):執行環境本地時間之 ISO 8601,至秒,含位移,年份 0000～9999 補零至四位;位移取最接近之整分(不捨入至 15 分),時刻欄依該位移換算,故一律回讀為同一時刻(至秒;含歷史之地方平時).寫出之本地時間年份超出 0000～9999 者(只有注入之時鐘或 `round` 之 now 可達)拋 `invalid time: must be within years 0000~9999 for the default opt.formatTime`(`round` 為 reject),且拋錯先於任何寫檔、`onChange` 與 `send`(年份以取整分後之偏移判定,只有歷史地方平時於年界前後 30 秒內與 `getFullYear()` 不同);不得把 `date2str` 之 `''` 寫入狀態檔(`notifiedAt` 空字串即視為未通知、`lastFailAt` 空字串即無紀錄).自訂 `formatTime` 不受此限.
- 站點全集(盤點:Grep `formatTimeDef|date2str` 於 `src/`):`_util.mjs` 之定義 1 處;`WSysstateCore.mjs`、`WSysstateAlarmCore.mjs` 之 `rdFun(rd, 'formatTime', formatTimeDef, …)` 各 1 處——已套.
- 時間值有效:`Date` 非無效日期;毫秒數(含數字字串)須在 `Date` 可表示範圍(±8.64e15,含端點).超出者視同無效:`opt.now` 函數回傳者拋 `invalid opt.now: …`;`opt.now`、`round` 與 `isDue` 之 now 視為未給(K3);項目時間(`getTime`)與狀態檔之時間值不列入(`toMs` 回 NaN).
- **判定不依賴時間字串**(2026-12-29):每次寫時間字串而其後供判定者,同時寫毫秒數——紀錄器 `timeMs`(與 `time`)、告警 `lastRunMs`(與 `lastRunAt`)、`lastFailMs`(與 `lastFailAt`;寄出後為 `null`,字串為空).讀取一律經 `msOf(毫秒欄, 字串欄)`:毫秒欄為 `Date` 範圍內之數字者優先,否則解析字串(舊版所寫之檔).理由:自訂 `formatTime` 之字串未必能解析,或解析成他時刻(只到日),節流、到期與逾時即失效;預設格式只到秒,原間隔可短至多 999 毫秒.只供顯示之時間欄(`timeStart`、`timeEnd`、`timeLastOk`、`timeLastErr`、`since`、`notifiedAt`、`at`、`lastTryAt`)不另存.站點全集(盤點:Grep `msOf\(` 於 `src/`):`isDue`、`round` 之節流、`judgeStale` 之預設 `getTime`(3 處)——已套.
- 站點全集(盤點:Grep `isTimeVal\(|toMs\(|isDateMs\(` 於 `src/`):`_util.mjs` 之 `isTimeVal`、`toMs`、`msOf`、`getClock`;`judgeStale.mjs` 之 `opt.now`(值與函數回傳)、項目時間;`WSysstateAlarmCore.mjs` 之 `readNow`(`lastRunAt`、`lastFailAt` 經 `msOf`)——已套.`toMs` 之字串解析仍為 `Date.parse`(「可解析之時間字串」;不存在之日期如 `2026-02-30T…` 會順延,2026-12-04 裁定維持,見 state).
- 呼叫端之 `formatTime` 不得拿到本套件其後仍用之 `Date`:改寫傳入之物件不影響 `durationMs`、歷程開始時間與寄送節流.站點全集(盤點:Grep `fmt\(` 於 `src/`,6 處):傳副本 `new Date(d.getTime())` 者 5 處(紀錄器 `begin`、`update`、`finish`、`skip` 與告警 `round`,該 `d` 其後仍用);傳新物件而本套件其後不用者 1 處(`finish` 歷程之 `new Date(msStart)`).新增呼叫時,其引數若其後仍用須傳副本.
- 自訂 `formatTime` 之回傳須為非空字串,否則使用時拋錯(其值寫入時間欄;告警之 `notifiedAt` 非字串即永被視為未通知),判定見 R-SS-08〈函數型選項回傳無效〉條;預設函數不經此檢查.
- 時區:本套件寫出之時間字串帶位移、逾時與節流以毫秒差計算,結果不隨主機時區;呼叫端自訂 `formatTime`／`getTime` 回傳不帶位移之字串時依 `Date.parse` 解讀(含時刻者以主機本地時間;只有日期之 `YYYY-MM-DD` 依 ECMAScript 視為 UTC 午夜).
- 驗證:`test/unit-time.test.mjs`(多時區以子行程 `env.TZ` 執行並斷言位移確已生效、閏日、跨月跨年、夏令起訖、整日跳過、年份 0000～0999、歷史之地方平時、年份超出 0000～9999 之拋錯、不寫檔、不呼叫 `onChange`／`send` 及依本地時間之年界、超出 `Date` 範圍與界上之值、狀態檔內之超界值、〈自訂formatTime收到副本…〉三案);`test/unit-ms.test.mjs`(毫秒欄);`test/unit-recorder.test.mjs`〈預設時間格式…〉.

## R-SS-13:相對路徑於建立當下定案

- 收路徑之函數先檢測(`chkPath`)再以 wsemi `fsGetAbsPath` 轉絕對,於檢測之後、任何等待之前為之;其後之讀、寫與排隊鍵只用轉後之值(2027-01-01).`WSysstate`、`WSysstateAlarm` 之「當下」為建立時而非各方法之呼叫時:同一實例之 `read`、`isDue`、`round` 須指同一檔,否則讀到他檔之狀態而重複通知.未定案者,排隊中之 `round` 輪到時工作目錄若已改變,會讀寫他處之檔,並覆寫其內容.
- 回傳值 `fp` 維持所給之字串(紀錄器為 `fdState` 與 `fn` 所接者),不改成絕對路徑;錯誤訊息不含路徑(`maskErr`),不受影響.
- 轉法為 wsemi `fsGetAbsPath`(2027-01-02 起;此前自寫 `toAbsPath`):已為完整路徑者原樣交回(不正規化,故給絕對路徑者之行為不變);Windows 之其餘者依字面消去 `..`,含只給根(`/a`)或磁碟代號(`C:a`)者;其他平台只接上工作目錄而保留 `..`(其前為目錄連結者,以字面消去會指到他處).取不到工作目錄者(資料夾已被刪除)交回原字串,由其後之讀寫回報.該函數對只有空白者原樣交回而不定案,故 `chkPath` 以 `nonBlank` 先拒收本身或任一段為純空白之路徑(三處:`fdState`、`fpState`、`readSysstate` 之 `fp`),同 w-data-scheduler.
- 站點全集(盤點:`git grep -n --untracked -e fpAbs -e fsGetAbsPath -- src`):定案 2 處(`WSysstateCore.mjs`、`WSysstateAlarmCore.mjs`);使用 `fpAbs` 者 7 處——紀錄器 `read`、`readPrev`、`writeJson`,告警 `read`、`readPrev`、`keyOf`、`writeJson`——已套.反查(應為空):`git grep -nE --untracked "(readJson|readJsonStrict|keyOf|writeJson)[(](fp|fpState)," -- src/WSysstateCore.mjs src/WSysstateAlarmCore.mjs`.
- 刻意不套:`readSysstate(fp)` 為單次同步讀取,檢測至讀檔之間沒有等待,工作目錄不可能改變.`keyOf` 內之 `path.resolve` 為 `fsRealPath` 失敗時之後備,所收已為絕對路徑.
- 驗證:`test/unit-cwd.test.mjs`(以子行程切換工作目錄,見 `test/tools/cwdRunner.mjs`;兩個資料夾各有內容不同之同名狀態檔,斷言他處者位元不變).
