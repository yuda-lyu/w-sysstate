import path from 'path'
import cloneDeepWith from 'lodash-es/cloneDeepWith.js'
import isobj from 'wsemi/src/isobj.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import isbol from 'wsemi/src/isbol.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import chkPathMsg from 'wsemi/src/chkPath.mjs'
import date2str from 'wsemi/src/date2str.mjs'
import isErr from 'wsemi/src/isErr.mjs'
import getErrorMessage from 'wsemi/src/getErrorMessage.mjs'
import maskDiagText from 'wsemi/src/maskDiagText.mjs'
import maskDiagErr from 'wsemi/src/maskDiagErr.mjs'
import fsReadJsonCore from 'wsemi/src/fsReadJsonCore.mjs'
import fsWriteTextAtomicCore from 'wsemi/src/fsWriteTextAtomicCore.mjs'


//內部共用工具(不對外): 時間格式、輸入檢查、opt之讀取、遮罩、讀寫狀態檔; 時間格式、判斷、opt讀取、遮罩與原子寫檔一律用wsemi(規則帳本R-SS-06、R-SS-07)


//formatTimeDef, 預設之時間字串: wsemi date2str(本機時間之ISO 8601至秒含時區位移), 例如'2026-11-29T22:45:13+08:00'
//date2str於寫出之本地時間年份超出0000~9999時回'', 空字串寫入狀態檔會使告警之notifiedAt視為未通知、lastFailAt視為無紀錄, 故拋錯而不寫檔(規則帳本R-SS-12)
let formatTimeDef = (d) => {
    let s = date2str(d)
    if (s === '') {
        throw new Error('invalid time: must be within years 0000~9999 for the default opt.formatTime')
    }
    return s
}


//chkPath, 路徑類之一般參數(S4): 非空字串且不含NUL字元, 否則拋錯(判定與訊息由wsemi chkPath單一擁有, 不含輸入值, V19、V20; 本函數只包失敗通道)
let chkPath = (v, name) => {
    let msg = chkPathMsg(v, name)
    if (msg !== '') {
        throw new Error(msg)
    }
    return v
}


//reFull, Windows之完整路徑: 磁碟代號加分隔字元, 或以兩個分隔字元起首(網路分享與\\?\)
let reFull = /^(?:[A-Za-z]:[\\/]|[\\/]{2})/


//toAbsPath, 狀態檔路徑於建立當下轉為絕對路徑(規則帳本R-SS-13), 於檢測之後呼叫, 其後之讀寫與排隊只用該值, 不受工作目錄之改變影響
//  已為完整路徑者原樣交回; Windows之其餘者以path.resolve: 只給根或磁碟代號者(/a、C:a)亦須定案, 而系統本即以字面消去..
//  其他平台只接上工作目錄而不消去..: 其前為目錄連結者, 系統由連結之目標往上, 以字面消去會指到他處
//  取不到工作目錄者(如該資料夾已被刪除)交回原字串而不拋錯, 由其後之讀寫回報; p為路徑模組, 只供測試指定平台
let toAbsPath = (fp, p = path) => {
    try {
        if (p.sep === '\\') {
            return reFull.test(fp) ? fp : p.resolve(fp)
        }
        return p.isAbsolute(fp) ? fp : `${p.resolve()}/${fp}`
    }
    catch (err) {
        return fp
    }
}


//chkOpt, opt本身(V4): undefined、null視為未給(回{}), 其餘非一般物件(類別實例、Object.create(原型)、陣列、函數、已撤銷之Proxy等)拋錯(isPlainObj, O1)
let chkOpt = (opt) => {
    if (opt === undefined || opt === null) {
        return {}
    }
    if (!isPlainObj(opt)) {
        throw new Error('invalid opt: must be an object')
    }
    return opt
}


//chkInp, 附加欄位inp(一般參數, 可省略): undefined、null視為未給(回{}), 其餘非一般物件(同chkOpt之判定)拋錯; inp為要寫入之資料, 不比照opt鍵改用預設(無效不得被當成空而回成功, P4)
let chkInp = (inp) => {
    if (inp === undefined || inp === null) {
        return {}
    }
    if (!isPlainObj(inp)) {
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


//MASK_DEF、MASK_MAX, wsemi maskDiagText之opt.maxInput預設與上限(碼元): 超過上限之字串只能保留前段(尾端接…(len=原長)), README已載
let MASK_DEF = 20000
let MASK_MAX = 2000000


//textOf, 非錯誤之值轉字串: 字串原樣, undefined、null為空字串, 其餘序列化(含帶message或cause之物件); 永不拋錯
//  物件以{ message: 物件 }交getErrorMessage: 其對message為物件者整個序列化(含循環、BigInt之降級), 直接給物件則只取該物件之message
let textOf = (v) => getErrorMessage(isobj(v) ? { message: v } : v)


//toText, 任意值轉字串: Error(含他領域者)取message之文字; 沒有文字者(空字串、undefined、null或讀取拋錯)取其cause或errors之文字(Node.js連線至有多個位址之主機而全部失敗時, 所給之AggregateError其message為空, 原因只在errors內), 皆無則為空字串(由各呼叫端用預設字樣); 永不拋錯
//  取cause、errors由getErrorMessage: 其於message為空字串時才兩者皆看(undefined者不看errors, null者得'null'), 故message恰為空字串者直接交出, 其餘交message為空字串之替身, 不改原錯誤
let toText = (v) => {
    if (!isErr(v)) {
        return textOf(v)
    }
    let m = null
    try {
        m = v.message
    }
    catch (err) {}
    let s = textOf(m)
    if (s !== '') {
        return s
    }
    if (m === '') {
        return getErrorMessage(v)
    }
    return getErrorMessage({
        message: '',
        get cause() {
            return v.cause
        },
        get errors() {
            return v.errors
        },
    })
}


//maskText, 呼叫端給之訊息(任意值, 轉字串見toText)遮憑證(診斷輸出與遮罩D3: 只遮憑證; 訊息來自使用端, 比照排程調度類不套D2); 永不拋錯
//  maxInput依長度給, 使遮罩不自行截短(預設逾MASK_DEF即截短並加註記); 截長只由本套件之errMsgMaxLen決定
let maskText = (v) => {
    let s = toText(v)
    return maskDiagText(s, [], { maxInput: Math.min(Math.max(s.length, MASK_DEF), MASK_MAX) })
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
    if (isestr(v)) {
        return Date.parse(v)
    }
    return NaN
}


//msOf, 狀態檔之時間取毫秒: 毫秒欄(ms)為有效數字者優先, 沒有(舊版所寫者)才解析時間欄(v); 自訂formatTime之字串未必能解析, 節流、到期與逾時不得依賴之
let msOf = (ms, v) => (Number.isFinite(ms) && isDateMs(ms) ? ms : toMs(v))


//snapVal, 深複製呼叫端給之資料(排隊、等待期間或使用端回呼內之改寫不得影響): 類別實例原樣沿用(複製會失去其私有欄位, 使其toJSON拋錯), 其餘同lodash cloneDeep(Date、Map、undefined等保留)
let snapVal = (v) => cloneDeepWith(v, (x) => (isobj(x) && !isPlainObj(x) ? x : undefined))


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
    return rd.int(key, def, { min }, desc)
}


//rdBool, 經getOptReader讀布林類之opt鍵(B1: 只收原始布林)
let rdBool = (rd, key, def) => rd(key, def, isbol, 'a boolean', String(def))


//rdFun, 經getOptReader讀函數類之opt鍵(F1)
let rdFun = (rd, key, def, defDesc) => rd(key, def, isfun, 'a function', defDesc)


//rdStateName, 經getOptReader讀自訂之狀態名稱(S1: 非空字串且不含NUL字元, 判定同wsemi chkPath之基本款): 與本套件保留之狀態名(ngs)相同者亦為非預期(否則略過之輪會被當成進行中、成功或失敗)
let rdStateName = (rd, key, def, ngs) => rd(key, def, (v) => chkPathMsg(v, key) === '' && !ngs.includes(v), `a non-empty string other than ${ngs.join(', ')}`, `'${def}'`)


//rdStr, 經getOptReader讀字串類之opt鍵(S2, 可空)
let rdStr = (rd, key, def) => rd(key, def, isstr, 'a string', `'${def}'`)


//rdFileName, 經getOptReader以嚴格讀取(rd.strictPath)讀寫入目標之檔名類opt鍵(K3例外, 輸入參數之檢測機制§11〈寫入或刪除目標之路徑opt比照〉): 未給(undefined、null)取預設, 給了而非單一檔名(非字串、空字串、含路徑分隔字元、.、..、保留裝置名、含NUL等)即拋錯, 不改用預設; 判定與訊息由wsemi chkPath(segment)擁有, 不含傳入之值
let rdFileName = (rd, key, def) => rd.strictPath(key, def, { segment: true })


//rdFormatTime, 經getOptReader讀formatTime(F1): 自訂函數之回傳須為非空字串(其值寫入時間欄; 告警之notifiedAt非字串即永被視為未通知, 每輪重寄且無恢復通知), 否則於使用時拋錯(同opt.now回傳無效之處置, R-SS-08); 預設函數自有之失敗通道不受影響
let rdFormatTime = (rd) => {
    let f = rdFun(rd, 'formatTime', formatTimeDef, 'a local ISO 8601 string')
    if (f === formatTimeDef) {
        return f
    }
    return (d) => {
        let s = f(d)
        if (!isestr(s)) {
            throw new Error('invalid opt.formatTime: must return a non-empty string')
        }
        return s
    }
}


//isAbsentErr, 讀檔錯誤是否為「不存在」(ENOENT): 注入之fs拋出非Error之值、無code、code非ENOENT者皆非; 讀取錯誤物件之屬性拋錯者亦非
let isAbsentErr = (err) => {
    try {
        return err instanceof Error && err.code === 'ENOENT'
    }
    catch (e) {
        return false
    }
}


//readJsonCore, 以注入之fs讀json檔(wsemi fsReadJsonCore: 檔首之BOM去除恰一個後解析, 編輯器或其他工具另存者不被當成損毀): 不存在(ENOENT)或內容損毀(state為'corrupt')回null; 其餘讀取錯誤(EBUSY、EACCES、EIO、EISDIR等暫時或未知之錯誤)依strict: false回null、true拋錯(經maskErr, 不含路徑)
let readJsonCore = (fp, fs, strict) => {
    let r = fsReadJsonCore(fp, { fs })
    if (r.error === undefined) {
        return r.success
    }
    if (strict && r.state !== 'corrupt' && !isAbsentErr(r.error)) {
        throw maskErr(r.error)
    }
    return null
}


//readJson, 讀取類(read、isDue、readSysstate): 不存在、讀不到或損毀回null(載明行為)
let readJson = (fp, fs) => readJsonCore(fp, fs, false)


//readJsonStrict, 寫入前讀前次之狀態(紀錄器begin、update、end、fail、skip, 告警round): 不存在(ENOENT)或損毀回null(自空狀態起算, 載明行為); 其餘讀取錯誤拋錯而不覆寫(否則暫時之錯誤會被當成「不存在」, 隨後之寫入使計數歸零、已通知之事項被重複通知)
let readJsonStrict = (fp, fs) => readJsonCore(fp, fs, true)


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
    if (r.errMsg !== undefined && !isstr(r.errMsg)) {
        r.errMsg = ''
    }
    if (r.history !== undefined && !Array.isArray(r.history)) {
        delete r.history
    }
    return r
}


//writeJson, 原子寫入json(wsemi fsWriteTextAtomicCore, 以注入之fs): 暫存檔加改名, 改名遇占用類錯誤(EPERM、EBUSY、EACCES)重試retries次, 其餘錯誤立即停止; 失敗清除暫存檔並拋錯(目標檔維持原內容, 錯誤經maskErr); 上層資料夾不存在時自動建立
//  暫存檔亦清除不掉者, 錯誤附leftovers([{ fn, msg }]: 只含檔名, 不含路徑), 供呼叫端得知並清理; 成功時暫存檔已改名為目標檔, 無殘留
let writeJson = (fp, obj, { fs, retries, pretty }) => {
    let c = pretty ? JSON.stringify(obj, null, 2) : JSON.stringify(obj)
    let r = fsWriteTextAtomicCore(fp, c, { fs, retries })
    if (r.error !== undefined) {
        let e = maskErr(r.error)
        if (r.leftovers !== undefined) {
            e.leftovers = r.leftovers.map((v) => ({ fn: path.basename(v.fp), msg: maskText(v.error) }))
        }
        throw e
    }
}


export {
    formatTimeDef,
    chkPath,
    toAbsPath,
    chkOpt,
    chkInp,
    snapArr,
    maskText,
    maskErr,
    isTimeVal,
    toDate,
    toMs,
    msOf,
    snapVal,
    getClock,
    rdInt,
    rdBool,
    rdFun,
    rdStateName,
    rdStr,
    rdFileName,
    rdFormatTime,
    readJson,
    readJsonStrict,
    normState,
    writeJson
}
