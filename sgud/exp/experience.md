# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 一、自原型建為正式版(2026-11-30,Gitea #249)

1. **wsemi 之寫檔錯誤訊息為固定詞彙**:`fsWriteTextAtomicCore` 把帶 `code` 之錯誤(含注入 fs 自拋者)改為 `Error('operation failed (code EPERM)')`、保留 `code`(V20,不帶路徑).測試以 `code` 與固定訊息斷言,不以注入錯誤之原訊息(原型測 `/busy-4/` 改後即失效).
2. **UMD 之 dist 不宜具名與預設並用**:rollup 對兩者並用之入口產出 `{ default, … }`,下游 `import X from 'w-sysstate'`(經 `main` 之 UMD)取到物件、ESM 之具名匯入取不到;比照同類套件只留預設匯出、子函數掛為屬性.驗證法:`require` 與 `import()` 各載一次 dist,看 `typeof`.
3. **原型之 `round(undefined)` 誤報**:把非陣列當成「本輪無事項」,已通知之事項連兩輪即被判恢復而寄出;無效事項(缺 key)逐筆略過亦同形.一般參數無效一律 reject,且檢測先於讀寫狀態檔(以狀態檔位元組不變斷言).
4. **Core 注入**:對外函數固定內建 fs,測試以 `WSysstateCore`／`WSysstateAlarmCore` 注入 fs(只替換 `renameSync`,其餘委派內建 fs),wsemi 之 `fsWriteTextAtomicCore` 照真實路徑執行;`retries` 各值以 `renameSync` 之呼叫次數斷言(事件計數,不以時間).
5. **變異之鏡像根**:鏡像根只複製 `src`、`test`、`package.json` 與 wsemi 之 `package.json`、`src`(供植入 wsemi 之變異),其餘相依由鏡像根向上解析至本庫之 `node_modules`,不需目錄連結;全部單元測試依序跑一次約 9 秒(`retries` 案之同步等待占約 7 秒).

## 二、恢復通知保留事項之欄位(2026-12-03,Gitea #276)

1. **把內部物件交給呼叫端回呼之後,不要再整包複製它**:`resolveReason(key, item)` 收到事項本身;原本其後只讀 `title`,改為整包展開後,回呼於 `item` 上新增之字串即未經遮罩寫入狀態檔並交給 `send`,放入 BigInt 更使寫檔拋錯、事項永遠移不出去.擴大「複製哪些欄位」時,先查該物件在複製前交給過誰,改在交出之前取快照.
2. **同一事項在 `toNotify` 與恢復通知之型別可能不同**:本輪成立者之 `toNotify` 直接取呼叫端之值(`Date` 仍是 `Date`),恢復通知取自狀態檔(`Date` 為字串).測試恢復通知之欄位時放一個非 JSON 型別之值,並斷言回傳之記憶體物件(經 `send` 之 JSON 複製後看不出差別).
3. **重建 dist 前先驗可重現**:改碼前把 `src`、`toolg`、`package.json`、`babel.config.js` 複製到暫存鏡像跑 `toolg/gDistRollup.mjs`,產物與版控之 `dist` 逐位相同,其後 dist 之差異即只來自本次改動.鏡像放在本庫之下時 `.map` 之 `sources` 相對路徑多兩層(相依向上解析),只比 `.umd.js`.

## 三、事項 key 為物件原型屬性名(2026-12-03,第 841 項)

1. **以呼叫端字串為鍵之一般物件有三種壞法**:繼承成員使「不存在」被讀成存在(`constructor`);`__proto__` 之寫入走原型 setter,值消失;且 `__proto__` 事項之**欄位名**成了該物件原型之屬性,使名為 `title` 之他事項被判為仍成立(第三種最不易想到).承載改 `Object.create(null)` 即三者皆除.
2. **`Object.hasOwn` 與無原型物件互為備援**:單獨拿掉 `hasOwn` 之變異存活(屬等價,以含原型屬性名之隨機對拍 6,000 輪 0 差異舉證);兩者成對拿掉才紅.只留 `hasOwn` 而用一般物件仍救不了 `__proto__`.
3. **用 `Map` 會改順序**:`toNotify` 順序隨物件鍵序(數字字串排前),故承載用無原型物件;讀入狀態檔之 `active` 用 `Object.assign(Object.create(null), …)`,對無原型之目標 `__proto__` 照一般屬性寫入.
4. **卡住之舊條目升版後會動起來**:1.0.8 以前以原型屬性名寫下之事項缺 `since` 且 `nMiss` 恆 0;修後不成立者照常恢復(已通知者寄恢復)或移除,`since` 不補造.

## 四、日期處理核對(2026-12-04,第 846 項,wsemi 1.9.97)

1. **代換格式化函數前先跨時區對拍**:dayjs 核心之 `format('…Z')` 把位移捨入至 15 分(`utcOffset()` 之舊瀏覽器相容寫法),歷史之地方平時(Asia/Kathmandu 1900、Africa/Monrovia 1960、Europe/Amsterdam 1890)寫成另一時刻,回讀差可達數分鐘;現代時區皆為 15 分倍數,只用現在時間之測試看不出差別.`getTimezoneOffset()` 本身只到整分(秒捨去).
2. **`isenum` 收超出 `Date` 範圍之有限數**:以 `isenum` 當時間值判定時,1e20 之類通過檢測而 `new Date` 為無效日期,結果是寫出 `NaN-NaN-…` 字串、或 `judgeStale` 靜默全判不逾時(不拋錯、不警告).時間值之檢測須再驗 `new Date(n)` 非無效.
3. **年份補零**:`getFullYear()` 直接串字串時,年份 < 1000 寫成 `50-…`,`Date.parse` 讀不回.
4. **多時區測試**:子行程以 `env.TZ` 指定(`test/tools/timeRunner.mjs`),父行程斷言參考時刻之 `getTimezoneOffset()` 確已生效;歷史位移之案以子行程回傳之位移比對,不手寫(依 ICU 資料).每次呼叫子行程用獨立資料夾:告警事項之 `since` 沿用狀態檔既有值,同時區跑兩次共用資料夾時,第二次取到第一次之值.
5. **變異批次要有「無變異」對照組**:對照組不是全綠時,其他項之「殺死」不可信(本輪首跑有一案因測試自身隔離缺陷本來就紅,使兩項變異假殺).
6. **「視為未給而用預設」之測試要有預期為否之反向案**:超界 `now` 之案若預期值都是 true(逾時、到期),「超界一律當很久以後」之錯誤實作照樣通過;檔內時間值之路徑另須預填狀態檔測.
7. **交給呼叫端回呼之可變物件,若本套件其後仍用,傳副本**(同二.1 之家族):`formatTime(d)` 收到的曾是內部時鐘之 `Date`,回呼就地改寫(如取整點)使 `durationMs`、歷程開始時間與寄送節流全錯;只用不改寫傳入值之格式函數測不出.測法:回呼先組字串再改寫傳入物件,節流分「改早」「改晚」兩個方向各一案.

## 五、改用 wsemi `date2str`(2026-12-04,第 866 項,wsemi 1.9.98)

1. **共用函數之失敗回傳值(`''`)直接落檔前,先查本套件對該欄位之空值語意**:`notifiedAt`、`lastFailAt` 以空字串代表「未通知」「無紀錄」,寫入 `''` 即每輪重寄、不節流且不拋錯.代換格式化函數時,把「回 `''` 之輸入」列為一格,查每個讀該欄位之處再定處置(本套件:拋錯不寫檔).
2. **改前的字串在超出 0000～9999 年時本來就讀不回**(`Date.parse` 得 NaN),只是非空,故上列語意問題不曾出現.
3. **`getTimezoneOffset()` 對含秒之偏移捨去秒**:舊版以其組位移、時刻欄用本地真實牆鐘,回讀差可達 59 秒;`date2str` 取最接近之整分並讓時刻欄依該位移換算.差異只出現在偏移含秒之時刻,且依 ICU 資料(Asia/Taipei 之地方平時為整分,Asia/Tokyo、Asia/Kathmandu 含秒);測試之預期值以子行程回傳之實際偏移秒數推得,不手寫.
4. **Git Bash 之 `TZ=<名> node` 未生效**(取到主機時區);時區探測一律由 node `spawnSync` 帶 `env.TZ`,並印出 `getTimezoneOffset()` 確認.

## 六、輸入檢測與讀寫失敗政策(2026-12-06,第 916 項,wsemi 1.9.104)

1. **寫入目標之 opt 與一般 opt 不同政策**:一般 opt 給了而非預期者視為未給(K3),但 `opt.fn` 決定寫哪個檔——退回預設 `state.json` 會靜默改寫同資料夾他任務之狀態檔,`..\x.json` 則寫到資料夾外.故給了而無效即拋錯,判定交 wsemi `chkPath(…, { segment: true })`,不自寫.
2. **「修前紅」之測試不得真的對修前碼寫出危險之檔名**:修前碼會照寫(`CON`、`nul.json`、`.`、`..`),無效檔名之測試分兩類——只斷言拋錯者可含裝置名;需斷言「沒有寫出任何檔」者只用不會傷害環境之檔名(含分隔字元、控制字元).
3. **非同步回呼之 reject 要測「晚到」**:`onChange` 於寫檔當下已 reject 與數個事件迴圈輪次之後才 reject,未處理之 rejection 出現之時點不同;測試以 `test/tools/unhandled.mjs` 之 `collectUnhandled(fn)`(掛 `unhandledRejection`、讓出兩次 `setImmediate`、依原因去重)收集,以回呼自己發出之信號(promise)等候晚到之 reject,不以 `sleep` 猜.
4. **`resolveReason` 回傳 Promise 時只在 `ispm` 才 `await`**:同步回傳值不經 `await`,使寫入時點(微任務順序)不變;一律 `await` 會讓既有同步呼叫序列於 `round` 內多讓出一次,有以時序斷言之使用端可察覺.修前行為是把 Promise 字串化為 `[object Promise]` 寫入狀態檔.
5. **讀取失敗之政策只認 `ENOENT` 為不存在**:損毀之 JSON 仍自空狀態起算(載明行為不變);`EBUSY`、`EACCES`、`EIO`、`EISDIR` 等拋錯而不寫檔,否則暫時之錯誤被當成不存在,告警之已通知事項被重複通知並覆寫.測試用注入 fs 之 Core 版本,逐一餵各錯誤碼與非 Error 之拋出值(字串、`null`);判定函數對拋出值之讀取亦須自己包 `try`(`err.code` 之存取可能拋錯).讀取類之公開函數(`read()`、`readSysstate`、`isDue`)仍回 `{}`.
6. **wsemi 讀取器代換自寫檢查前,先以語料證等價**:`rd.int`、`rd.num` 對 51 個值(含 `'1e3'`、`' 5 '`、`-0`、`0x10`、`Infinity`、數字字串、包裝物件)與舊自寫判定逐值比對,唯一差異為 `-0`→`0`(不可觀察);`chkPath` 基本形與舊 `rdEstr` 以 20 個值比對一致.語料與比對指令寫進規則帳本,下次升 wsemi 可重跑.
7. **對拍(新舊版輸出)之工具先以三種變異自驗**:多寫一檔、少寫一檔、改一個數字,皆須判為不同,才採信「0 處不同」.本輪對拍涵蓋紀錄器(預設值、全選項、數字字串、自訂 `fn`、`onChange`、損毀狀態檔)、告警(重寄、原型屬性名 key、`resolveReason` 各形、`isDue`)與 `judgeStale`.
8. **本套件有 eslint(根目錄 `.eslintrc.js`,standard、縮排 4、`object-curly-newline`、`promise/param-names`)**:新增或改寫之 `src`、測試於完成前以 `node_modules/.bin/eslint --no-ignore <檔…>` 檢查,與改前複本比較,新增錯誤須為 0(本輪新測試首跑 14 個格式錯誤:物件之大括號須換行、`new Promise` 之首參數須名為 `resolve` 或 `_resolve`).
9. **類別實例之 opt 改為拒收屬行為改變**:原先 `opt` 為類別實例時其自有鍵可讀、繼承欄位讀不到;現在同步 throw.寫進 README〈Breaking changes〉,並以「類別實例」「`Object.create(原型)`」各一案測.
10. **被本套件吞掉拋錯之回呼(`onChange`、`resolveReason` 等),斷言不能寫在回呼內**:回呼內 `assert` 失敗只會被忽略(同步拋錯被 `try/catch`、reject 被 `pmConvertResolve` 吞掉),測試照綠;回呼內只記錄(如 `types.push([typeof n, typeof p])`),回呼外再斷言(外審指出)。
11. **「某函數維持寬鬆」要有守住它之案**:`readSysstate`(讀取類)若被誤改為嚴格讀取,寫入類之各案皆不轉紅;補〈readSysstate(讀取類)〉案(不存在、路徑為目錄、損毀皆回 `{}`),並以「改用 `readJsonStrict`」之變異驗其轉紅。
