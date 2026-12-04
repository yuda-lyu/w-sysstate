# 回饋

任務結束時對自有套件、全域技能、全域設定之調整提案,一條一列;只增不改,處置結果另記一列並寫明承接哪一列.

| 日期 | 類別 | 對象 | 內容 | 依據 |
|---|---|---|---|---|
| 2026-11-30 | 自有套件 | wsemi | `fsWriteTextAtomic`／`fsWriteTextAtomicCore` 之 JSDoc `@returns` 寫「其餘為寫檔或rename之Error物件」,實際回傳者為經 `fsErrSan` 改寫之新 Error(訊息為固定詞彙 `operation failed (code X)`、保留 `code`,注入 fs 自拋之帶 code 錯誤亦然);建議 JSDoc 載明訊息之改寫,使用端才不會以原訊息斷言 | wsemi 1.9.88 `src/fsWriteTextAtomicCore.mjs:114`、`src/_toResultError.mjs`;本套件 `test/unit-atomic.test.mjs` 首跑 4 案因以原訊息斷言而紅 |
| 2026-11-30 | 自有套件 | w-package-tools | `rollupFiles` 對「具名與預設匯出並用」之入口只印 rollup 之警告即產出 `{ default, … }` 之 UMD,下游經 `main` 之預設匯入取到物件、ESM 之具名匯入取不到;建議於其 README 或〈自有套件之發布與建置腳本〉載明入口只留預設匯出(子函數掛為屬性),或於偵測到並用時中止 | 本套件原型之 `src/WSysstate.mjs` 並用兩者,dist 以 `require` 得 `{ default, judgeStale, … }`、以 `import()` 得 `default` 為物件(實測) |
| 2026-12-03 | 全域技能 | role-coder-for-validate | Step 6 漏做掃描建議加一項:擴大「自某物件複製哪些欄位」(如逐欄挑選改為整包展開)時,盤點該物件在複製前交給過哪些使用端回呼;回呼可增改該物件,其增改即隨整包展開進入持久化與對外輸出,須改為交出前取快照 | 本套件 Gitea #276 之提出方草案於 `resolveReason(key, item)` 之後展開 `item`,回呼新增之字串未遮即寫入狀態檔、放入 BigInt 即寫檔拋錯(以探測腳本重現);提出方之自審與 6 項變異皆未涵蓋 |
| 2026-12-03 | 全域技能 | role-coder-for-validate | Step 1 輸入空間表建議加一軸「呼叫端字串被當物件屬性名使用」(事項 key、群組名、鍵值對照表):成員由 `Object.getOwnPropertyNames(Object.prototype)` 取得,不手列;除「該鍵本身」外須測二階影響(`__proto__` 之值若為物件,其欄位名變成該物件可讀到之繼承屬性,使他鍵被讀成存在) | 本套件第 841 項:`kpIss`、`active` 為一般物件,12 個原型成員名作 key 皆錯;key 為 `__proto__` 之事項帶 `title` 欄位時,key 為 `title` 之他事項永不恢復(修前紅測試〈key為__proto__之事項其欄位名不影響他事項之判定〉);1.0.7 起既有,先前各輪測試與外審至 1.0.8 外審才指出 |
| 2026-12-04 | 自有套件 | wsemi | 缺口:沒有「把指定時點(`Date` 或毫秒)轉為本地 ISO 8601 含位移字串」之函數(`now2str`、`nowms2str`、`genClockTZ` 只取現在,`timems2time`、`timemsTZ2time` 只截取字串);建議為 `now2str` 家族之延伸(收錄判準 2、3),輸出同 `now2str` 之格式 `YYYY-MM-DDTHH:mm:ssZ`,位移取自該時刻之 `getTimezoneOffset()`(不經 dayjs `format`:其把位移捨入至 15 分),年份 0000～9999 補四位,無效輸入回 `''` | 本套件第 846 項:`src/_util.mjs` 之 `formatTimeDef` 因此仍自寫;跨時區對拍(8 時區子行程)見 Asia/Kathmandu 1900 年 dayjs 寫 `+05:45` 而本地位移為 `+05:41`;Grep wsemi 1.9.97 `src/` 無收 `Date` 之格式化函數 |
| 2026-12-04 | 自有套件 | wsemi | 承接 2026-12-04「指定時點轉本地 ISO 8601」缺口列:已併入主控之第 852 項(wsemi 時間函數);提供後本套件改用並刪 `formatTimeDef` | 主控派工(第 846 項補輪) |
| 2026-12-04 | 全域技能 | role-coder-for-validate | Step 6 漏做掃描建議加一項:交給使用端回呼之可變物件(`Date`、陣列、物件),其後仍為內部所用者須傳副本;盤點法為列出每個回呼呼叫之引數,查該物件於呼叫後是否仍被讀取 | 本套件第 846 項:`formatTime` 收到內部時鐘之 `Date`,回呼改寫即使 `durationMs`、歷程開始時間與寄送節流錯誤;自審之輸入空間表未涵蓋,由外審指出(修前紅 3 案) |
| 2026-12-04 | 自有套件 | wsemi | 承接 2026-12-04「指定時點轉本地 ISO 8601」缺口列:wsemi 1.9.98 之 `date2str` 已提供,本套件已改用並刪自寫之格式化 | 本套件第 866 項:`src/_util.mjs` 之 `formatTimeDef` |
| 2026-12-04 | 全域技能 | role-coder-for-validate | Step 6 漏做掃描建議加一項:以共用函數代換自寫格式化時,函數之失敗回傳值(`''`、`null`)寫入持久化欄位前,查該欄位之空值語意(是否代表「未做」「無紀錄」);同則另處理 | 本套件第 866 項:`date2str` 超出 0000～9999 年回 `''`,若直接寫入 `notifiedAt`,告警每輪重寄 |
| 2026-12-04 | 全域技能 | role-command-windows | 建議載明:Git Bash 下以 `TZ=<IANA名> node …`(或 `env TZ=…`)設時區時 node 收不到(`process.env.TZ` 為空、取主機時區;`TZ=UTC` 則傳得到),多時區實測須由 node 之 `spawn` 帶 `env.TZ`,並印 `getTimezoneOffset()` 確認已生效 | 本套件第 866 項:`TZ=America/New_York node -p …` 得空字串與主機時區之位移,未斷言生效者會把主機時區之結果當成指定時區之結果 |
| 2026-12-04 | 自有套件 | wsemi | `date2str`／`datems2str` 之 JSDoc「年份超出 0000～9999 時回傳 `''`」建議寫明年份以偏移取整分後所寫出之牆鐘判定(歷史地方平時於年界前後 30 秒內與 `getFullYear()` 不同) | 本套件第 866 項外審;wsemi 1.9.98 於 `Asia/Tokyo`,`-000001-12-31T14:41:00Z`(`getFullYear()` 為 -1)回 `0000-01-01T00:00:00+09:19`,`Asia/Kathmandu`,`-000001-12-31T18:18:44Z`(`getFullYear()` 為 0)回 `''` |
