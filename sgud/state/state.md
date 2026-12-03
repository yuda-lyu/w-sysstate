# 現況

| 功能 | 狀態 | 規則帳本 | 測試 | 最近驗證 |
|---|---|---|---|---|
| 狀態紀錄器 `WSysstate` | 正式版完成(依賴 wsemi;遮憑證;輸入檢測) | R-SS-01、02、03、07、08、09 | `test/unit-recorder.test.mjs`、`test/unit-atomic.test.mjs` | 2026-11-30:`npm test` 同等指令 32 passing;變異 46 項(原型 22 項重植+5 點 24 項)皆轉紅 |
| 逾時判定 `judgeStale` | 正式版完成 | R-SS-04、08 | `test/unit-judgeStale.test.mjs` | 同上 |
| 告警事項 `WSysstateAlarm` | 正式版完成(issues 無效即 reject;遮憑證;恢復通知保留事項之欄位,Gitea #276,未發布) | R-SS-05、07、08、09 | `test/unit-alarm.test.mjs`、`test/unit-atomic.test.mjs` | 2026-12-03:`npm test` 38 passing(連跑 5 次);變異 19 項皆轉紅 |
| 讀檔 `readSysstate` | 正式版完成(無效路徑拋錯) | R-SS-08 | `test/unit-recorder.test.mjs` | 2026-12-03:`npm test` 38 passing |
| 建置與標準檔 | `script.txt`、`toolg/` 5 支、設定檔、`.github/`、`g.mjs` 已建;dist 以 `toolg/gDistRollup.mjs` 建置可載入(require 與 import) | R-SS-10 | `test/unit-recorder.test.mjs`〈預設匯出〉 | 2026-11-30 |

- 已發布最新版 1.0.7;「恢復通知保留事項之欄位」已入 `src` 與 `dist`,尚未發布(版本號與 `docs/` 由發布流程更新).1.0.7(含)以前寄存之待寄恢復只有 `key`、`title`、`reason`、`at`,使用端須容許缺欄.
- 與使用端現行寫法之相容:以 10 步呼叫序列比對 `state`、`nFail`、`errMsg`、附加欄位,src 與 dist 皆相同(2026-11-30);狀態檔多出 `nRun`、`nFailTotal`、`timeStart`、`timeEnd`、`durationMs`、`timeLastErr`、`timeLastOk`.
- 已知限制:不處理多行程同時寫同一狀態檔;同一行程內勿並行呼叫 `round`;事項之 `key` 與紀錄器之附加欄位不遮罩(R-SS-07).
- 已知缺口(2026-12-03 外審提出並以 1.0.7 原碼確認屬既有行為,未修,待裁示):
  - 事項之 `key` 恰為物件原型屬性名(`constructor`、`toString`、`__proto__` 等)時:前二者缺 `since`、永不恢復,`__proto__` 靜默遺失(`active`、`kpIss` 為一般物件).
  - `send` 收到之恢復物件即寄送失敗時寫入狀態檔者;`send` 內改寫該物件即連同落檔(`toNotify` 之巢狀物件亦同).
  - 狀態檔遭外部改壞(`active` 之項為 `null`、或自帶異值 `key`)時 `round` 拋錯.
  - `judgeStale`、`readSysstate`、`WSysstateAlarm` 之 JSDoc `@example` 用具名匯入,而本套件只有預設匯出.
- 待辦:無(上列待裁示).
