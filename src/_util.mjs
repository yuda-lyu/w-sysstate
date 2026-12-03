import isobj from 'wsemi/src/isobj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import iseint from 'wsemi/src/iseint.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import maskDiagErr from 'wsemi/src/maskDiagErr.mjs'
import fsReadTextCore from 'wsemi/src/fsReadTextCore.mjs'
import fsWriteTextAtomicCore from 'wsemi/src/fsWriteTextAtomicCore.mjs'


//內部共用工具(不對外): 時間格式、輸入檢查、opt之讀取、遮罩、讀寫狀態檔; 判斷、opt讀取、遮罩與原子寫檔一律用wsemi(規則帳本R-SS-06、R-SS-07)


//pad, 補零
let pad = (n, k = 2) => String(n).padStart(k, '0')


//formatTimeDef, 預設之時間字串: 本地時間之ISO 8601(至秒, 含時區位移, 年份0000~9999補零至四位), 例如'2026-11-29T22:45:13+08:00'
//wsemi(1.9.97)無「指定之Date轉本地ISO 8601」之函數: now2str、nowms2str只取現在時間, genClockTZ只取指定時區之現在時間, timems2time、timemsTZ2time只截取所給之字串; dayjs之format把位移捨入至15分(歷史之地方平時會寫成另一時刻), 故自寫(規則帳本R-SS-06)
let formatTimeDef = (d) => {
    let off = -d.getTimezoneOffset()
    let sign = off >= 0 ? '+' : '-'
    let a = Math.abs(off)
    let y = d.getFullYear()
    return `${y >= 0 ? pad(y, 4) : y}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
}


//chkPath, 路徑類之一般參數(S4): 非空字串且不含NUL字元, 否則拋錯(訊息不含輸入值, V19、V20)
let chkPath = (v, name) => {
    if (!isestr(v)) {
        throw new Error(`invalid ${name}: must be a non-empty string`)
    }
    if (v.indexOf('\0') >= 0) {
        throw new Error(`invalid ${name}: must not contain a NUL character`)
    }
    return v
}


//chkOpt, opt本身(V4): undefined、null視為未給(回{}), 其餘非一般物件(含已撤銷之Proxy)拋錯
let chkOpt = (opt) => {
    if (opt === undefined || opt === null) {
        return {}
    }
    if (!isobj(opt)) {
        throw new Error('invalid opt: must be an object')
    }
    return opt
}


//chkInp, 附加欄位inp(一般參數, 可省略): undefined、null視為未給(回{}), 其餘非一般物件拋錯; inp為要寫入之資料, 不比照opt鍵改用預設(無效不得被當成空而回成功, P4)
let chkInp = (inp) => {
    if (inp === undefined || inp === null) {
        return {}
    }
    if (!isobj(inp)) {
        throw new Error('invalid inp: must be an object')
    }
    return inp
}


//snapArr, 陣列之一般參數取快照: 非陣列、已撤銷之Proxy或元素讀取拋錯回null
let snapArr = (v) => {
    try {
        if (!Array.isArray(v)) {
            return null
        }
        return Array.from(v)
    }
    catch (err) {
        return null
    }
}


//maskText, 呼叫端給之訊息(任意值: Error取message, 字串原樣, 其餘序列化)轉為字串並遮憑證(診斷輸出與遮罩D3: 只遮憑證; 訊息來自使用端, 比照排程調度類不套D2); 永不拋錯
let maskText = (v) => {
    let s = maskDiagText(getErrorMessage(v), [])
    return typeof s === 'string' ? s : ''
}


//maskErr, 對外拋出之錯誤(寫檔失敗等外來錯誤值)經maskDiagErr去除憑證, 無應處理者原物件(保留code等屬性)
let maskErr = (err) => {
    let e = maskDiagErr(err, [])
    return e instanceof Error ? e : new Error(String(e))
}


//isDateMs, 毫秒數是否在Date可表示之範圍(±8.64e15; 超出或非有限數者new Date為無效日期)
let isDateMs = (ms) => !Number.isNaN(new Date(ms).getTime())


//isTimeVal, 時間值: 有效之Date, 或在Date可表示範圍內之有效數字(毫秒, 數字字串亦可)
let isTimeVal = (v) => {
    if (v instanceof Date) {
        return !Number.isNaN(v.getTime())
    }
    return isenum(v) && isDateMs(Number(v))
}


//toDate, 時間值轉Date(須先經isTimeVal)
let toDate = (v) => (v instanceof Date ? new Date(v.getTime()) : new Date(Number(v)))


//toMs, 狀態檔之時間值(Date、毫秒數、可解析之字串)轉毫秒, 無效回NaN
let toMs = (v) => {
    if (v instanceof Date) {
        return v.getTime()
    }
    if (typeof v === 'number') {
        return isDateMs(v) ? v : NaN
    }
    if (typeof v === 'string' && v !== '') {
        return Date.parse(v)
    }
    return NaN
}


//getClock, 由時鐘函數(回傳Date或毫秒數)取得回傳Date之函數, 未給(null)用目前時間; 時鐘回傳無效時拋錯
let getClock = (now) => {
    if (isfun(now)) {
        return () => {
            let v = now()
            if (!isTimeVal(v)) {
                throw new Error('invalid opt.now: must return a valid Date or milliseconds')
            }
            return toDate(v)
        }
    }
    return () => new Date()
}


//rdInt, 經getOptReader讀整數類之opt鍵(min以上, 數字字串轉換後使用, K4、K7), 非預期者改用預設(K3)
let rdInt = (rd, key, def, min) => {
    let desc = min >= 1 ? 'a positive integer' : 'a non-negative integer'
    return Number(rd(key, def, (v) => iseint(v, { min }), desc, String(def)))
}


//rdBool, 經getOptReader讀布林類之opt鍵(B1: 只收原始布林)
let rdBool = (rd, key, def) => rd(key, def, (v) => typeof v === 'boolean', 'a boolean', String(def))


//rdFun, 經getOptReader讀函數類之opt鍵(F1)
let rdFun = (rd, key, def, defDesc) => rd(key, def, isfun, 'a function', defDesc)


//rdEstr, 經getOptReader讀非空字串類之opt鍵(S1, 不含NUL字元)
let rdEstr = (rd, key, def) => rd(key, def, (v) => isestr(v) && v.indexOf('\0') < 0, 'a non-empty string', `'${def}'`)


//rdStr, 經getOptReader讀字串類之opt鍵(S2, 可空)
let rdStr = (rd, key, def) => rd(key, def, (v) => typeof v === 'string', 'a string', `'${def}'`)


//readJson, 以注入之fs讀json檔(wsemi fsReadTextCore), 不存在、讀不到或損毀回null
let readJson = (fp, fs) => {
    let r = fsReadTextCore(fp, { fs })
    if (r.error !== undefined) {
        return null
    }
    try {
        return JSON.parse(r.success)
    }
    catch (err) {
        return null
    }
}


//normState, 整理狀態檔之內容: 非物件回{}; 計數非非負整數者為0, errMsg非字串者為'', history非陣列者移除, 其餘欄位原樣
let normState = (o) => {
    if (!isobj(o)) {
        return {}
    }
    let r = { ...o }
    for (let k of ['nRun', 'nFail', 'nFailTotal']) {
        if (r[k] !== undefined) {
            r[k] = Number.isSafeInteger(r[k]) && r[k] >= 0 ? r[k] : 0
        }
    }
    if (r.errMsg !== undefined && typeof r.errMsg !== 'string') {
        r.errMsg = ''
    }
    if (r.history !== undefined && !Array.isArray(r.history)) {
        delete r.history
    }
    return r
}


//writeJson, 原子寫入json(wsemi fsWriteTextAtomicCore, 以注入之fs): 暫存檔加改名, 改名遇占用類錯誤(EPERM、EBUSY、EACCES)重試retries次, 其餘錯誤立即停止; 失敗清除暫存檔並拋錯(目標檔維持原內容, 錯誤經maskErr); 上層資料夾不存在時自動建立
let writeJson = (fp, obj, { fs, retries, pretty }) => {
    let c = pretty ? JSON.stringify(obj, null, 2) : JSON.stringify(obj)
    let r = fsWriteTextAtomicCore(fp, c, { fs, retries })
    if (r.error !== undefined) {
        throw maskErr(r.error)
    }
}


export {
    formatTimeDef,
    chkPath,
    chkOpt,
    chkInp,
    snapArr,
    maskText,
    maskErr,
    isTimeVal,
    toDate,
    toMs,
    getClock,
    rdInt,
    rdBool,
    rdFun,
    rdEstr,
    rdStr,
    readJson,
    normState,
    writeJson
}
