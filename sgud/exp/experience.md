# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 一、自原型建為正式版(2026-11-30,Gitea #249)

1. **wsemi 之寫檔錯誤訊息為固定詞彙**:`fsWriteTextAtomicCore` 把帶 `code` 之錯誤(含注入 fs 自拋者)改為 `Error('operation failed (code EPERM)')`、保留 `code`(V20,不帶路徑).測試以 `code` 與固定訊息斷言,不以注入錯誤之原訊息(原型測 `/busy-4/` 改後即失效).
2. **UMD 之 dist 不宜具名與預設並用**:rollup 對兩者並用之入口產出 `{ default, … }`,下游 `import X from 'w-sysstate'`(經 `main` 之 UMD)取到物件、ESM 之具名匯入取不到;比照同類套件只留預設匯出、子函數掛為屬性.驗證法:`require` 與 `import()` 各載一次 dist,看 `typeof`.
3. **原型之 `round(undefined)` 誤報**:把非陣列當成「本輪無事項」,已通知之事項連兩輪即被判恢復而寄出;無效事項(缺 key)逐筆略過亦同形.一般參數無效一律 reject,且檢測先於讀寫狀態檔(以狀態檔位元組不變斷言).
4. **Core 注入**:對外函數固定內建 fs,測試以 `WSysstateCore`／`WSysstateAlarmCore` 注入 fs(只替換 `renameSync`,其餘委派內建 fs),wsemi 之 `fsWriteTextAtomicCore` 照真實路徑執行;`retries` 各值以 `renameSync` 之呼叫次數斷言(事件計數,不以時間).
5. **變異之鏡像根**:鏡像根只複製 `src`、`test`、`package.json` 與 wsemi 之 `package.json`、`src`(供植入 wsemi 之變異),其餘相依由鏡像根向上解析至本庫之 `node_modules`,不需目錄連結;全部單元測試依序跑一次約 9 秒(`retries` 案之同步等待占約 7 秒).
