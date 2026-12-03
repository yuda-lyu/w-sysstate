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
