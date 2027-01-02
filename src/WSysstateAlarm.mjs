import fs from 'fs'
import WSysstateAlarmCore from './WSysstateAlarmCore.mjs'


/**
 * 告警事項之狀態機: 由呼叫端每輪給出「目前成立之事項」, 本函數負責去重、恢復判定、通知之時機與重試節流, 狀態存於一個json檔
 *
 * - 新事項列入待通知; 已通知者不重複通知; 成立期間事項之其他欄位隨本輪更新; since(首次成立時間)、notifiedAt(通知時間)、nMiss(連續不成立次數)由本套件維護, 事項自有之同名欄位以本套件之值取代
 * - 事項連續opt.nMissRecover次評估皆不成立才算恢復(避免讀檔偶發失敗造成誤報恢復又再告警); 已通知者列入待寄之恢復通知, 未通知者靜默移除
 * - 恢復通知為{ key, ...事項之欄位, reason, at }: 欄位為事項保存於狀態檔之值(title、detail等呼叫端欄位, 與since、notifiedAt; JSON值, 故Date為字串), 不含內部計數nMiss; reason為恢復理由、at為恢復時間, 事項自有之同名欄位以恢復之值為準; 事項沒有title者不帶此鍵; resolveReason於item上之增改不帶入(title除外: 於呼叫後讀取, 且不再遮憑證);未寄出者連同欄位保存於狀態檔(至多opt.nRecoverKeep則); 1.0.7(含)以前留下之待寄恢復只有key、title、reason、at
 * - 有待通知或待寄之恢復時呼叫send一次(新增與恢復合併); send回傳true才標記已通知並清空待寄之恢復; 交給send者為複本, 改寫不影響狀態
 * - 通知為至少一次: send回傳true後寫檔失敗(該輪reject)者, 下一輪會再寄一次; 須避免重複者由收件端去重(新事項以key與since, 恢復以key與at)
 * - send失敗(回傳非true或拋錯)後opt.retryMs內不再嘗試; 寄送前先寫入狀態並記失敗時間(成功才清除), send卡住而被呼叫端之時限結束時, 下一輪亦依失敗時間節流, 不致每輪卡住
 * - 前次評估與寄送失敗之時刻另存毫秒數lastRunMs、lastFailMs(成功寄送後為null), isDue與節流以其判定(不受opt.formatTime影響), 沒有者(舊版所寫)才解析lastRunAt、lastFailAt
 * - 寄送之內容格式(標題、收件人)由呼叫端於send內決定; 無法寄送(如未設收件人)時呼叫端傳send為null, 事項保留待通知
 * - 事項之key為識別字原樣保存(任意非空字串, 與物件原型屬性同名如'__proto__'、'constructor'、'toString'者亦同; 勿放入憑證); 其餘字串欄位(title、detail等)、恢復理由與round回傳之err經wsemi maskDiagText遮憑證後才保存或回傳, 不截短(逾2000000字元者只留前段); 非字串欄位原樣, 唯名為toJSON之函數不取, 不可列舉之成員(含巢狀物件內者)不支援; 循環參照或BigInt者使round reject而不寫檔
 * - 1.0.8(含)以前以原型屬性名為key之事項缺since且永不恢復('__proto__'則完全未保存); 升版後卡住者照常處理(不成立時, 已通知者恢復、未通知者靜默移除), 該等版本寫下之事項不補造since
 * - round之issues為必須參數: 非陣列、或任一事項非一般物件(類別實例與Object.create(原型)者不是)或缺非空字串key時reject且不讀寫狀態檔(本輪不評估; 避免漏傳或錯傳事項而誤判恢復)
 * - round讀前次之狀態: 檔案不存在(ENOENT)或內容損毀即自空狀態起算(檔首之BOM不算損毀); 其餘讀取錯誤(如EBUSY、EACCES、EIO)reject而不寫檔、不呼叫send(否則暫時之錯誤會被當成「不存在」, 已通知之事項被重複通知並覆寫); read()與isDue()為讀取類, 讀不到仍回{}與視為到期
 * - resolveReason回傳Promise(如async函數)者, round等其完成後取其值為理由(reject視同拋錯, 理由為recovered; 永不完成者使round不結束, 時限由呼叫端自設, 同send); 回傳同步值者不經await
 * - 同一行程內對同一狀態檔(依實際位置, 不論實例)重疊呼叫round者依呼叫順序執行, 前一輪結束才開始後一輪(其成敗不影響後一輪); issues、round之opt與now於呼叫當下取定. 故send或resolveReason永不完成者, 同檔其後各輪一直等待; 於send或resolveReason內呼叫同一狀態檔之round而不等待者, 該輪排在本輪之後; 勿於其內等待(互相等待)
 * - 寫入一律原子(同WSysstate); 不處理多行程同時寫同一狀態檔(呼叫端以執行鎖互斥)
 *
 * @param {String} fpState 輸入狀態檔路徑非空字串(不含NUL字元, 本身與任一段不為純空白), 必須給定; 相對路徑於呼叫本函數當下依工作目錄定案, 其後切換工作目錄不影響各方法之讀寫(含排隊中之round)
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {Number} [opt.nMissRecover=2] 輸入連續幾次不成立才算恢復正整數(數字字串亦可), 預設2
 * @param {Number} [opt.retryMs=600000] 輸入send失敗後幾毫秒內不再嘗試非負整數(數字字串亦可), 預設600000
 * @param {Number} [opt.nRecoverKeep=200] 輸入待寄之恢復通知最多保留幾則正整數(數字字串亦可), 預設200
 * @param {Function} [opt.now=null] 輸入時鐘函數(回傳Date或毫秒數, 回傳無效時拋錯), 預設null代表目前時間; round之now優先
 * @param {Function} [opt.formatTime] 輸入時間轉字串函數(傳入Date之副本, 改寫之不影響寄送節流), 回傳須為非空字串, 否則round之Promise reject('invalid opt.formatTime: must return a non-empty string')且不寫檔(其值寫入since、notifiedAt等欄位, 非字串之notifiedAt會使事項每輪重寄且無恢復通知), 預設wsemi date2str之本地時間ISO 8601含時區位移; 預設格式寫出之本地時間年份限0000~9999, 超出時round之Promise reject且不寫檔(只有注入之時鐘或round之now可達)
 * @param {Number} [opt.retries=3] 輸入寫檔之改名遇占用類錯誤之重試次數非負整數(數字字串亦可), 預設3
 * @param {Boolean} [opt.debug=false] 輸入是否於opt之鍵(及isDue之參數)非預期而改用預設時輸出警告布林值, 須恰為true才生效, 警告不含傳入之值, 預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數(msg, { fn, reason, key }), 僅opt.debug為true時讀取, 預設null
 * @returns {Object} 回傳 { fp, read(), isDue(minMs, now), round(issues, opt) }: read回傳狀態(不存在或損毀為{});
 * isDue回傳距前次評估是否已達minMs毫秒(minMs預設0、now預設opt.now, 非預期者改用預設);
 * round回傳Promise, resolve { sent, reason, toNotify, recovers, nActive, err }(reason為'nothing'、'no-sender'、'retry-wait'、'send-failed'或'sent'; err為send拋錯之訊息, 拋錯而無訊息者為'send failed (no message)', 未拋錯者為空字串), round之opt可給now(Date或毫秒數)、send(async({ toNotify, recovers })回傳true代表成功, null為無法寄送)、resolveReason((key, item)回傳字串或Promise, 預設'recovered')、debug、funLog;
 * issues或round之opt無效、讀前次狀態遇非ENOENT之錯誤、寫檔失敗時reject Error
 * @throws {Error} fpState無效時throw Error('invalid fpState: must be a non-empty string')(含NUL為'invalid fpState: must not contain a NUL character', 為純空白者'invalid fpState: must be a non-blank string', 含純空白之段者'invalid fpState: must not contain a blank path segment'); opt非一般物件時throw Error('invalid opt: must be an object')
 * @example
 * need test in nodejs.
 *
 * import fs from 'fs'
 * import WSysstateAlarm from 'w-sysstate/src/WSysstateAlarm.mjs' //或 import WSysstate from 'w-sysstate' 後用 WSysstate.WSysstateAlarm
 *
 * let fd = './_sysstate_alarm_example'
 * fs.rmSync(fd, { recursive: true, force: true })
 *
 * let al = WSysstateAlarm(`${fd}/state.json`, { nMissRecover: 2, retryMs: 10 * 60 * 1000 })
 * if (al.isDue(60 * 1000)) {
 *     let issues = [{ key: 'fail:jobA', title: 'jobA failed 3 rounds', detail: 'connect timeout' }]
 *     let r = await al.round(issues, {
 *         send: async({ toNotify, recovers }) => { //於此寄送, 成功才回傳true
 *             console.log(toNotify.map((v) => v.title), recovers.length)
 *             // => [ 'jobA failed 3 rounds' ] 0
 *             return true
 *         },
 *     })
 *     console.log(r.reason)
 *     // => sent
 * }
 *
 * fs.rmSync(fd, { recursive: true, force: true })
 *
 */
function WSysstateAlarm(fpState, opt = {}) {
    return WSysstateAlarmCore(fpState, opt, fs) //固定使用內建fs
}


export default WSysstateAlarm
