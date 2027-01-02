import fs from 'fs'
import WSysstateCore from './WSysstateCore.mjs'
import readSysstate from './readSysstate.mjs'
import judgeStale from './judgeStale.mjs'
import WSysstateAlarm from './WSysstateAlarm.mjs'


/**
 * 排程或批次任務之狀態紀錄器: 以一個json檔記錄任務目前之狀態與輪次統計, 供監看頁、逾時判定與告警使用
 *
 * 一輪之生命週期為 begin → (update、error)* → end(或fail、skip); 狀態檔欄位:
 * state('running'、'done'、'error'或opt.stateSkip)、time(最後寫入時間)、timeMs(同一時刻之毫秒數, 供judgeStale判定, 不受opt.formatTime影響)、timeStart、timeEnd、durationMs(最近一輪; 進行中時timeEnd與durationMs仍為上一輪之值, 是否結束以state為準)、
 * nRun(已結束之輪數)、nFail(連續失敗之輪數, 成功之輪歸零)、nFailTotal、timeLastOk、timeLastErr、errMsg(最近一輪失敗之摘要, 成功即清空)、
 * skipReason(略過之輪)、history(opt.nHistory>0時之最近各輪摘要), 以及呼叫端每次寫入所給之附加欄位(置於頂層, 每次寫入以本次所給者為準, 原樣寫入; 值為函數者不寫入, 循環參照或BigInt者拋錯而不寫檔)
 *
 * 錯誤訊息與略過理由(errMsg、skipReason、history[].errMsg、getRound().errMsgs)來自呼叫端, 寫入前經wsemi maskDiagText遮憑證(網址帳密、password=等鍵值、Bearer; 只遮憑證); 遮罩不截短文字(逾2000000字元者只留前段), errMsg之長度只由opt.errMsgMaxLen決定
 *
 * 寫入一律原子(wsemi fsWriteTextAtomic: 同資料夾暫存檔加改名; 改名遇占用類錯誤EPERM、EBUSY、EACCES重試opt.retries次, 其餘錯誤立即停止; 失敗拋錯、目標檔維持原內容並清除暫存檔, 清除不掉者錯誤附leftovers〔{ fn, msg }陣列, 只含檔名〕);
 * 寫入前讀前次之狀態: 檔案不存在(ENOENT)或內容損毀即自空狀態起算(檔首之BOM不算損毀); 其餘讀取錯誤(如EBUSY、EACCES、EIO)拋錯而不寫檔(否則暫時之錯誤會被當成「不存在」, 隨後之寫入使計數歸零); read()為讀取類, 讀不到仍回{}; 不處理多行程同時寫同一狀態檔(呼叫端以執行鎖互斥)
 *
 * 輸入之檢測: fdState為必須參數, 無效即同步拋錯; opt須為一般物件(undefined、null除外; 類別實例與Object.create(原型)者不是), 否則同步拋錯; opt各鍵給了而非預期者視為未給、改用預設(opt.debug為true時另輸出警告, 不含傳入之值), 唯opt.fn為寫入目標, 給了而非單一檔名即同步拋錯;
 * 各方法之inp為可省略之附加欄位物件, 給了而非一般物件(同opt之判定)即同步拋錯且不寫檔; error、fail、skip之訊息可為任意值(Error取其message, 沒有文字者(空字串、undefined、null或讀取拋錯)取其cause或errors之文字, 皆無則用預設字樣; 字串原樣; 其餘序列化, 含帶message之物件)
 *
 * @param {String} fdState 輸入狀態檔所在資料夾非空字串(不含NUL字元, 本身與任一段不為純空白), 必須給定, 不存在時於寫入時自動建立; 相對路徑於呼叫本函數當下依工作目錄定案, 其後切換工作目錄不影響各方法之讀寫
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {String} [opt.fn='state.json'] 輸入狀態檔名, 須為單一檔名(非空字串, 不含路徑分隔字元與<>:"|?*、控制字元, 不為.與..、不為Windows保留裝置名如CON與NUL、尾端非點或空白; 判定同wsemi chkPath之segment), 預設'state.json'; 寫入目標, 給了而無效即同步拋錯(不改用預設, 否則會改寫同資料夾他任務之狀態檔), undefined、null為未給
 * @param {Number} [opt.nErrKeep=3] 輸入一輪之錯誤摘要保留最後幾則正整數(數字字串亦可), 預設3
 * @param {String} [opt.errSep='; '] 輸入錯誤摘要之分隔字串, 預設'; '
 * @param {Number} [opt.errMsgMaxLen=1000] 輸入錯誤摘要之最大字元數1~4294967295之整數(數字字串亦可), 超過截斷並補'...'而總長不超過此值(不大於3時不補), 預設1000
 * @param {Number} [opt.nHistory=0] 輸入保留最近幾輪之摘要於history非負整數(數字字串亦可), 0為不保留, 預設0
 * @param {Boolean} [opt.detectInterrupted=true] 輸入begin時若前次狀態仍為running(前一輪未結束即被終止), 是否將前一輪計為失敗布林值, 預設true
 * @param {String} [opt.stateSkip='skipped'] 輸入skip所寫之state非空字串, 不得為'running'、'done'、'error'(視為非預期), 預設'skipped'
 * @param {Boolean} [opt.keepExtras=false] 輸入是否沿用前次之附加欄位布林值(預設每次寫入以本次所給者為準), 預設false
 * @param {Function} [opt.now=null] 輸入時鐘函數(回傳Date或毫秒數, 回傳無效時拋錯), 供測試, 預設null代表目前時間
 * @param {Function} [opt.formatTime] 輸入時間轉字串函數(傳入Date之副本, 改寫之不影響durationMs), 回傳須為非空字串, 否則使用時拋錯'invalid opt.formatTime: must return a non-empty string'而不寫檔; 預設wsemi date2str之本地時間ISO 8601含時區位移(如'2026-11-29T22:45:13+08:00'); 預設格式寫出之本地時間年份限0000~9999, 超出時各寫入方法拋錯'invalid time: must be within years 0000~9999 for the default opt.formatTime'而不寫檔(只有注入之時鐘可達)
 * @param {Number} [opt.retries=3] 輸入寫檔之改名遇占用類錯誤(EPERM、EBUSY、EACCES)之重試次數非負整數(數字字串亦可), 預設3
 * @param {Boolean} [opt.pretty=false] 輸入狀態檔是否縮排布林值, 預設false
 * @param {Function} [opt.onChange=null] 輸入每次寫入後之回調(next, prev), 兩者皆為副本, 其拋錯忽略(async函數或回傳Promise者其reject亦忽略, 不成為未處理之rejection; 不等待其完成); 內部狀態於呼叫前已更新, 故其內可再呼叫本紀錄器之各方法, 結果同寫入方法返回後才呼叫, 該次寫入之通知排在本次回調返回之後; 於其內寫入者須有條件(每次皆寫入即不會結束), 預設null
 * @param {Boolean} [opt.debug=false] 輸入是否於opt之鍵非預期而改用預設時輸出警告布林值, 須恰為true才生效, 警告不含傳入之值, 出口為opt.funLog或console.warn, 預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數(msg, { fn, reason, key }), 僅opt.debug為true時讀取, 預設null
 * @returns {Object} 回傳紀錄器物件 { fp, begin(inp), update(inp), error(msg), end(inp), fail(errMsg, inp), skip(reason, inp), read(), getRound() }:
 * begin、update、end、fail、skip寫檔並回傳所寫之狀態物件(寫檔失敗或讀前次狀態遇非ENOENT之錯誤拋錯); error記錄本輪一則錯誤(不寫檔)並回傳本輪錯誤則數; read回傳整理後之狀態(不存在、讀不到或損毀為{}); getRound回傳{ nErr, errMsgs, running }
 * @throws {Error} fdState無效時throw Error('invalid fdState: must be a non-empty string')(含NUL為'invalid fdState: must not contain a NUL character', 為純空白者'invalid fdState: must be a non-blank string', 含純空白之段者'invalid fdState: must not contain a blank path segment'); opt非一般物件時throw Error('invalid opt: must be an object'); opt.fn給了而非單一檔名時throw Error('invalid opt.fn: must be a single file or folder name (…)')(非字串或空字串為'invalid opt.fn: must be a non-empty string', 含NUL為'invalid opt.fn: must not contain a NUL character'); 各方法之inp非一般物件時throw Error('invalid inp: must be an object'); 自訂formatTime回傳非非空字串時throw Error('invalid opt.formatTime: must return a non-empty string')
 * @example
 * need test in nodejs.
 *
 * import fs from 'fs'
 * import WSysstate from 'w-sysstate'
 *
 * let fd = './_sysstate_example'
 * fs.rmSync(fd, { recursive: true, force: true })
 *
 * //proc, 處理一檔, 失敗即拋錯
 * let proc = async(fn) => {
 *     if (fn === 'f2.csv') {
 *         throw new Error('f2.csv is empty')
 *     }
 * }
 *
 * let ss = WSysstate(fd)
 * ss.begin()
 * for (let fn of ['f1.csv', 'f2.csv']) {
 *     ss.update({ fn })
 *     try {
 *         await proc(fn)
 *     }
 *     catch (err) {
 *         ss.error(err)
 *     }
 * }
 * let s = ss.end()
 * console.log(s.state, s.nFail, s.errMsg)
 * // => error 1 f2.csv is empty
 *
 * fs.rmSync(fd, { recursive: true, force: true })
 *
 */
function WSysstate(fdState, opt = {}) {
    return WSysstateCore(fdState, opt, fs) //固定使用內建fs
}


//其餘兩部分與讀檔函數掛為屬性(只有預設匯出: dist為UMD, 具名與預設並用時下游之預設匯入會取到物件而非函數); 亦可深層匯入w-sysstate/src/judgeStale.mjs等
WSysstate.readSysstate = readSysstate
WSysstate.judgeStale = judgeStale
WSysstate.WSysstateAlarm = WSysstateAlarm


export default WSysstate
