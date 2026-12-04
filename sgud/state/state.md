# 現況

| 功能 | 狀態 | 規則帳本 | 測試 | 最近驗證 |
|---|---|---|---|---|
| 狀態紀錄器 `WSysstate` | 正式版完成(依賴 wsemi;遮憑證;輸入檢測) | R-SS-01、02、03、07、08、09 | `test/unit-recorder.test.mjs`、`test/unit-atomic.test.mjs` | 2026-11-30:`npm test` 同等指令 32 passing;變異 46 項(原型 22 項重植+5 點 24 項)皆轉紅 |
| 逾時判定 `judgeStale` | 正式版完成 | R-SS-04、08 | `test/unit-judgeStale.test.mjs` | 同上 |
| 告警事項 `WSysstateAlarm` | 正式版完成(issues 無效即 reject;遮憑證;恢復通知保留事項之欄位,Gitea #276,1.0.8 已發布;事項 key 為物件原型屬性名者正確處理,第 841 項,未發布) | R-SS-05、07、08、09、11 | `test/unit-alarm.test.mjs`、`test/unit-atomic.test.mjs` | 2026-12-03:`npm test` 57 passing(連跑 3 次,另於發布包解開之目錄 1 次);第 841 項變異 8 項轉紅、3 項(只拿掉 `Object.hasOwn`)經隨機對拍確認等價 |
| 讀檔 `readSysstate` | 正式版完成(無效路徑拋錯) | R-SS-08 | `test/unit-recorder.test.mjs` | 2026-12-03:`npm test` 38 passing |
| 建置與標準檔 | `script.txt`、`toolg/` 5 支、設定檔、`.github/`、`g.mjs` 已建;dist 以 `toolg/gDistRollup.mjs` 建置可載入(require 與 import) | R-SS-10 | `test/unit-recorder.test.mjs`〈預設匯出〉 | 2026-12-04 |
| 日期與時間處理(第 846、866 項) | wsemi `^1.9.98`;預設時間字串用 wsemi `date2str`(第 866 項,自寫版已刪),本地年份超出 0000～9999 拋錯不寫檔,歷史之地方平時回讀為同一時刻;超出 `Date` 範圍之毫秒值視為無效;自訂 `formatTime` 不收本套件其後仍用之 `Date`;未直接使用 dayjs.第 846 項已隨 1.0.10 發布;第 866 項已入 `src` 與 `dist`,未發布 | R-SS-06、R-SS-12 | `test/unit-time.test.mjs`、`test/unit-recorder.test.mjs` | 2026-12-04:`npm test` 71 passing(連跑 5 次,`unit-time` 另單獨 20 次,另於 `npm pack` 安裝之目錄 1 次),變異 11 項轉紅,新舊對拍(16 時區)差異只在偏移含秒之時刻 |

- 已發布最新版 1.0.10(2026-12-04 查 registry);第 866 項之改動尚未發布(版本號與 `docs/` 由發布流程更新);行為改變見 README〈Breaking changes〉.1.0.7(含)以前寄存之待寄恢復只有 `key`、`title`、`reason`、`at`,1.0.8(含)以前以原型屬性名為 key 之事項缺 `since`,使用端須容許缺欄.
- 與使用端現行寫法之相容:以 10 步呼叫序列比對 `state`、`nFail`、`errMsg`、附加欄位,src 與 dist 皆相同(2026-11-30);狀態檔多出 `nRun`、`nFailTotal`、`timeStart`、`timeEnd`、`durationMs`、`timeLastErr`、`timeLastOk`.
- 已知限制:不處理多行程同時寫同一狀態檔;同一行程內勿並行呼叫 `round`;事項之 `key` 與紀錄器之附加欄位不遮罩(R-SS-07).
- 已知缺口(2026-12-03 外審提出並以 1.0.7 原碼確認屬既有行為,未修,待裁示):
  - 事項之欄位名(非 `key`)或紀錄器附加欄位名為 `__proto__` 者被丟棄(`pickIssue`、`pickExtras` 以一般物件承載;2026-12-03 第 841 項探測);事項帶回傳 null 之 `toJSON` 函數欄位時該事項寫成 `null`,下一輪 `round` 拋錯.
  - `send` 收到之恢復物件即寄送失敗時寫入狀態檔者;`send` 內改寫該物件即連同落檔(`toNotify` 之巢狀物件亦同);`send` 內改寫 `toNotify[].key` 而回 `true` 時 `round` 拋 `TypeError`.
  - 狀態檔遭外部改壞(`active` 之項為 `null`、或自帶異值 `key`)時 `round` 拋錯.
- 已知缺口(2026-12-04 第 846 項,2026-12-04 裁定維持):時間字串以 `Date.parse` 解讀——不存在之日期(`2026-02-30T00:00:00+08:00`)順延為次月之日;非 ISO 之字串(如 `abc 2026`)亦可能解出時間;數字字串作項目時間不當毫秒(`'0'` 解為 2000 年,13 位毫秒字串無效),而 `opt.now` 之數字字串當毫秒;只有日期之字串視為 UTC 午夜.理由:公開契約為「可解析之時間字串」,本套件寫出者恆合法;改判無效時未分組之單項永不判逾時.
- 已知缺口(2026-12-04 第 846 項,固有限制,未修):預設時間字串只到秒,故 `retryMs`、`isDue` 之實際間隔可較設定短至多 999 毫秒.
- 待辦:無(2026-12-03 之已知缺口仍待裁示).
