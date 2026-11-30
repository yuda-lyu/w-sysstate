# 現況

| 功能 | 狀態 | 規則帳本 | 測試 | 最近驗證 |
|---|---|---|---|---|
| 狀態紀錄器 `WSysstate` | 正式版完成(依賴 wsemi;遮憑證;輸入檢測) | R-SS-01、02、03、07、08、09 | `test/unit-recorder.test.mjs`、`test/unit-atomic.test.mjs` | 2026-11-30:`npm test` 同等指令 32 passing;變異 46 項(原型 22 項重植+5 點 24 項)皆轉紅 |
| 逾時判定 `judgeStale` | 正式版完成 | R-SS-04、08 | `test/unit-judgeStale.test.mjs` | 同上 |
| 告警事項 `WSysstateAlarm` | 正式版完成(issues 無效即 reject;遮憑證) | R-SS-05、07、08、09 | `test/unit-alarm.test.mjs`、`test/unit-atomic.test.mjs` | 同上 |
| 讀檔 `readSysstate` | 正式版完成(無效路徑拋錯) | R-SS-08 | `test/unit-recorder.test.mjs` | 同上 |
| 建置與標準檔 | `script.txt`、`toolg/` 5 支、設定檔、`.github/`、`g.mjs` 已建;dist 以 `toolg/gDistRollup.mjs` 建置可載入(require 與 import) | R-SS-10 | `test/unit-recorder.test.mjs`〈預設匯出〉 | 2026-11-30 |

- 版本 1.0.0,尚未發布(發布與 dist 重建由發布流程進行).
- 與使用端現行寫法之相容:以 10 步呼叫序列比對 `state`、`nFail`、`errMsg`、附加欄位,src 與 dist 皆相同(2026-11-30);狀態檔多出 `nRun`、`nFailTotal`、`timeStart`、`timeEnd`、`durationMs`、`timeLastErr`、`timeLastOk`.
- 已知限制:不處理多行程同時寫同一狀態檔;同一行程內勿並行呼叫 `round`;事項之 `key` 與紀錄器之附加欄位不遮罩(R-SS-07).
- 待辦:無.
