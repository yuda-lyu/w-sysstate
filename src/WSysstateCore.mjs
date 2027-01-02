import path from 'path'
import isestr from 'wsemi/src/isestr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import dtpick from 'wsemi/src/dtpick.mjs'
import strTruncate from 'wsemi/src/strTruncate.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import fsGetAbsPath from 'wsemi/src/fsGetAbsPath.mjs'
import pmConvertResolve from 'wsemi/src/pmConvertResolve.mjs'
import oo from 'wsemi/src/oo.mjs'
import { chkPath, chkOpt, chkInp, maskText, getClock, rdInt, rdBool, rdFun, rdStateName, rdStr, rdFileName, rdFormatTime, readJson, readJsonStrict, normState, writeJson } from './_util.mjs'


//RESERVED, 狀態檔之保留欄位: 由本套件維護, 呼叫端之inp不得覆寫(傳入時忽略)
let RESERVED = ['state', 'time', 'timeMs', 'timeStart', 'timeEnd', 'durationMs', 'nRun', 'nFail', 'nFailTotal', 'timeLastOk', 'timeLastErr', 'errMsg', 'skipReason', 'history']

//CARRY, 跨次寫入沿用之保留欄位(前一輪之統計與摘要; history另依opt.nHistory處理)
let CARRY = ['timeStart', 'timeEnd', 'durationMs', 'nRun', 'nFail', 'nFailTotal', 'timeLastOk', 'timeLastErr', 'errMsg']

//STATES, 本套件自行寫入之狀態名: 進行中、成功、失敗; opt.stateSkip不得與之相同
let STATES = ['running', 'done', 'error']

//ERR_MSG_MAX, opt.errMsgMaxLen之上限(wsemi strTruncate之maxLen上限, 逾此其拋錯而使end、fail寫不出)
let ERR_MSG_MAX = 4294967295

//MSG_INTERRUPTED, MSG_NO_ERR_MSG, MSG_NO_FAIL_MSG, 套件自身之固定字樣
let MSG_INTERRUPTED = 'previous round was interrupted (state remained running)'
let MSG_NO_ERR_MSG = 'error (no message)'
let MSG_NO_FAIL_MSG = 'round failed (no message)'


//pickExtras, 取呼叫端之附加欄位(已經chkInp之物件, 去除保留欄位); 附加欄位為呼叫端之資料, 原樣寫入(不遮罩)
//  值為函數者不取: 函數不能寫入json, 而名為toJSON者置於頂層會使整個狀態檔被其回傳值取代(保留欄位全失)
let pickExtras = (inp) => {
    let r = {}
    for (let k of Object.keys(inp)) {
        if (RESERVED.includes(k)) {
            continue
        }
        let v = inp[k]
        if (!isfun(v)) {
            r[k] = v
        }
    }
    return r
}


//cutErrMsg, 錯誤摘要截至n字元(總長含'...'不超過n, 不切開代理對); n不大於3時沒有放'...'之餘地, 直接截斷
let cutErrMsg = (s, n) => strTruncate(s, n, n > 3 ? { inclusive: true } : { ellipsis: '' })


/**
 * 狀態紀錄器, 注入fs版(內部用, 供測試注入寫檔之占用類錯誤): 參數與行為同WSysstate, 讀寫檔皆經fs; 對外請用WSysstate(固定使用內建fs)
 *
 * @param {String} fdState 輸入狀態檔所在資料夾非空字串, 必須給定
 * @param {Object} [opt={}] 輸入設定物件, 同WSysstate
 * @param {Object} fs 輸入fs物件(需提供readFileSync、mkdirSync、writeFileSync、renameSync、unlinkSync), 必須給定
 * @returns {Object} 回傳紀錄器, 同WSysstate
 */
function WSysstateCore(fdState, opt, fs) {

    //check, 一般參數與opt本身, 先於任何讀寫
    chkPath(fdState, 'fdState')
    opt = chkOpt(opt)

    //opt, 經wsemi getOptReader: 給了就檢測, 非預期之輸入視為未給而改用預設(K3), opt.debug為true時另輸出警告(不含傳入之值)
    let rd = getOptReader('w-sysstate WSysstate', opt)
    let fn = rdFileName(rd, 'fn', 'state.json') //寫入目標: 嚴格讀取(給了而非單一檔名即拋錯, 不改用預設; 否則會靜默改寫同夾他任務之state.json或寫到資料夾外)
    let nErrKeep = rdInt(rd, 'nErrKeep', 3, 1)
    let errSep = rdStr(rd, 'errSep', '; ')
    let errMsgMaxLen = rd.int('errMsgMaxLen', 1000, { min: 1, max: ERR_MSG_MAX }, `an integer from 1 to ${ERR_MSG_MAX}`)
    let nHistory = rdInt(rd, 'nHistory', 0, 0)
    let detectInterrupted = rdBool(rd, 'detectInterrupted', true)
    let stateSkip = rdStateName(rd, 'stateSkip', 'skipped', STATES)
    let keepExtras = rdBool(rd, 'keepExtras', false)
    let clock = getClock(rdFun(rd, 'now', null, 'the current time'))
    let fmt = rdFormatTime(rd)
    let retries = rdInt(rd, 'retries', 3, 0)
    let pretty = rdBool(rd, 'pretty', false)
    let onChange = rdFun(rd, 'onChange', null, 'null')
    let callOnChange = onChange === null ? null : pmConvertResolve(onChange) //回傳之Promise只會resolve: async之onChange其reject不成為未處理之rejection

    //fp為回傳之原字串; fpAbs於建立當下轉絕對路徑, 其後之讀寫只用該值(R-SS-13)
    let fp = path.join(fdState, fn)
    let fpAbs = fsGetAbsPath(fp)

    //本輪之錯誤(最後nErrKeep則, 已遮憑證)與則數、本輪開始時間
    let errs = []
    let nErr = 0
    let msStart = null

    //nts, 待通知onChange之各次寫入; bNotifying, 是否正在通知
    let nts = []
    let bNotifying = false

    //read, 讀狀態(保留欄位已整理為合法值; 讀取類: 不存在、讀不到或損毀回{}, 載明行為)
    let read = () => normState(readJson(fpAbs, fs))

    //readPrev, 寫入前讀前次之狀態: 不存在(ENOENT)或損毀自空狀態起算; 其餘讀取錯誤(EBUSY、EACCES、EIO等)拋錯而不寫檔(否則暫時之錯誤被當成不存在, 隨後之寫入使計數歸零; R-SS-08)
    let readPrev = () => normState(readJsonStrict(fpAbs, fs))

    //carry, 沿用前次之保留欄位(與附加欄位, 若keepExtras); 計數與摘要一律帶出(初次為0與空字串), 讀取端不必判斷有無; history只在nHistory>0時沿用(至多nHistory則)
    let carry = (prev) => {
        let r = {}
        if (keepExtras) {
            Object.assign(r, pickExtras(prev))
        }
        Object.assign(r, { nRun: 0, nFail: 0, nFailTotal: 0, errMsg: '' })
        Object.assign(r, dtpick(prev, CARRY)) //prev取自狀態檔(JSON值), 無undefined之欄位
        if (nHistory > 0 && Array.isArray(prev.history)) {
            r.history = prev.history.slice(-nHistory)
        }
        return r
    }

    //pushHistory, 加一筆最近一輪之摘要
    let pushHistory = (prev, item) => {
        if (nHistory <= 0) {
            return undefined
        }
        let h = Array.isArray(prev.history) ? prev.history : []
        return [...h, item].slice(-nHistory)
    }

    //setRound, 換到新一輪之內部狀態: 清空錯誤, ms為本輪開始時間(null為不在輪中)
    let setRound = (ms) => {
        errs = []
        nErr = 0
        msStart = ms
    }

    //notify, 以副本呼叫onChange(同步拋錯與Promise之reject皆忽略); onChange內再寫入者其通知排在後面, 由最外層依序送出(先發生者先通知)
    let notify = (next, prev) => {
        if (callOnChange === null) {
            return
        }
        nts.push([oo(next), oo(prev)])
        if (bNotifying) {
            return
        }
        bNotifying = true
        while (nts.length > 0) {
            try {
                callOnChange(...nts.shift())
            }
            catch (err) {}
        }
        bNotifying = false
    }

    //write, 原子寫入, 成功後先換內部狀態(round未給者不換)才通知: onChange內可再呼叫本紀錄器之各方法, 所見之getRound須已為新狀態; 寫檔失敗即拋錯, 內部狀態不變
    let write = (next, prev, round) => {
        writeJson(fpAbs, next, { fs, retries, pretty })
        if (round !== undefined) {
            setRound(round.ms)
        }
        notify(next, prev)
        return next
    }

    //addErr, 記錄本輪之一則錯誤(已遮憑證之文字)
    let addErr = (s) => {
        nErr++
        errs = [...errs, s].slice(-nErrKeep)
        return nErr
    }

    //begin, 開始一輪: 寫running與timeStart; 前次仍為running者(未結束即被終止)依detectInterrupted計為失敗之一輪
    let begin = (inp) => {
        let ex = pickExtras(chkInp(inp))
        let prev = readPrev()
        let d = clock()
        let sNow = fmt(new Date(d.getTime())) //傳副本: d其後仍用(msStart), 呼叫端之formatTime改寫不得影響(R-SS-12)
        let base = carry(prev)
        if (detectInterrupted && prev.state === 'running') {
            base.nRun = (prev.nRun || 0) + 1
            base.nFail = (prev.nFail || 0) + 1
            base.nFailTotal = (prev.nFailTotal || 0) + 1
            base.timeLastErr = isestr(prev.time) ? prev.time : sNow
            base.errMsg = MSG_INTERRUPTED
            let h = pushHistory(prev, { state: 'error', timeStart: prev.timeStart || '', timeEnd: '', errMsg: MSG_INTERRUPTED, interrupted: true })
            if (h) {
                base.history = h
            }
        }
        let next = { ...base, ...ex, state: 'running', time: sNow, timeMs: d.getTime(), timeStart: sNow }
        return write(next, prev, { ms: d.getTime() })
    }

    //update, 進度寫入: state為running, 保留欄位沿用(不清除失敗紀錄), 附加欄位以本次所給者為準
    let update = (inp) => {
        let ex = pickExtras(chkInp(inp))
        let prev = readPrev()
        let d = clock()
        let next = { ...carry(prev), ...ex, state: 'running', time: fmt(new Date(d.getTime())), timeMs: d.getTime() } //傳副本: d其後仍用(timeMs)
        return write(next, prev)
    }

    //error, 記錄本輪之一則錯誤(不寫檔, 遮憑證; 空訊息用預設字樣), 回傳本輪錯誤則數; end時有錯誤即為失敗之輪
    let error = (msg) => {
        let s = maskText(msg)
        return addErr(s !== '' ? s : MSG_NO_ERR_MSG)
    }

    //finish, 結束一輪(ex為已取出之附加欄位): 本輪有錯誤寫error(nFail加1、errMsg為摘要), 否則done(nFail歸零、errMsg清空)
    let finish = (ex) => {
        let prev = readPrev()
        let d = clock()
        let sNow = fmt(new Date(d.getTime())) //傳副本: d其後仍用(durationMs)
        let bErr = nErr > 0
        let errMsg = bErr ? cutErrMsg(errs.join(errSep), errMsgMaxLen) : ''
        let durationMs = msStart !== null ? Math.max(0, d.getTime() - msStart) : null
        let next = {
            ...carry(prev),
            ...ex,
            state: bErr ? 'error' : 'done',
            time: sNow,
            timeMs: d.getTime(),
            timeEnd: sNow,
            durationMs,
            nRun: (prev.nRun || 0) + 1,
            nFail: bErr ? (prev.nFail || 0) + 1 : 0,
            nFailTotal: (prev.nFailTotal || 0) + (bErr ? 1 : 0),
            errMsg,
        }
        if (bErr) {
            next.timeLastErr = sNow
        }
        else {
            next.timeLastOk = sNow
        }
        let h = pushHistory(prev, { state: next.state, timeStart: msStart !== null ? fmt(new Date(msStart)) : (prev.timeStart || ''), timeEnd: sNow, durationMs, errMsg })
        if (h) {
            next.history = h
        }
        return write(next, prev, { ms: null })
    }

    //end, 結束一輪
    let end = (inp) => {
        let ex = pickExtras(chkInp(inp))
        return finish(ex)
    }

    //fail, 以一則錯誤結束本輪(訊息遮憑證; 未給或為空時用預設字樣); inp先檢查, 無效時不記錯誤亦不寫檔
    let fail = (errMsg, inp) => {
        let ex = pickExtras(chkInp(inp))
        let s = maskText(errMsg)
        addErr(s !== '' ? s : MSG_NO_FAIL_MSG)
        return finish(ex)
    }

    //skip, 本輪略過(如另一行程持鎖): 寫opt.stateSkip與skipReason(遮憑證), 連續失敗輪數等沿用不變, 不計入nRun
    let skip = (reason, inp) => {
        let ex = pickExtras(chkInp(inp))
        let prev = readPrev()
        let d = clock()
        let next = { ...carry(prev), ...ex, state: stateSkip, time: fmt(new Date(d.getTime())), timeMs: d.getTime(), skipReason: maskText(reason) } //傳副本: d其後仍用(timeMs)
        return write(next, prev, { ms: null })
    }

    //getRound, 取本輪目前之錯誤則數與摘要(已遮憑證)
    let getRound = () => ({ nErr, errMsgs: [...errs], running: msStart !== null })

    return {
        fp,
        begin,
        update,
        error,
        end,
        fail,
        skip,
        read,
        getRound,
    }
}


export default WSysstateCore
