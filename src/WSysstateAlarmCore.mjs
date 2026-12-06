import isobj from 'wsemi/src/isobj.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import ispm from 'wsemi/src/ispm.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { chkPath, chkOpt, snapArr, maskText, isTimeVal, toDate, toMs, getClock, rdInt, rdFun, rdFormatTime, readJson, readJsonStrict, writeJson } from './_util.mjs'


//RECOVERED, 預設之恢復理由
let RECOVERED = 'recovered'


//pickIssue, 取一則事項: 須為一般物件(isPlainObj; 類別實例、Object.create(原型)者之繼承欄位與原型存取器之欄位不會被取到, 靜默略去即無效)且含非空字串key, 否則回null(含讀取拋錯); key原樣(識別字, 不遮罩: 遮罩可使不同事項合併), 其餘字串欄位遮憑證, 非字串欄位原樣
let pickIssue = (it) => {
    try {
        if (!isPlainObj(it)) {
            return null
        }
        let key = it.key
        if (!isestr(key)) {
            return null
        }
        let fields = {}
        for (let k of Object.keys(it)) {
            if (k === 'key') {
                continue
            }
            let v = it[k]
            fields[k] = isstr(v) ? maskText(v) : v
        }
        return { key, fields }
    }
    catch (err) {
        return null
    }
}


/**
 * 告警事項之狀態機, 注入fs版(內部用, 供測試注入寫檔之占用類錯誤): 參數與行為同WSysstateAlarm, 讀寫檔皆經fs; 對外請用WSysstateAlarm(固定使用內建fs)
 *
 * @param {String} fpState 輸入狀態檔路徑非空字串, 必須給定
 * @param {Object} [opt={}] 輸入設定物件, 同WSysstateAlarm
 * @param {Object} fs 輸入fs物件(需提供readFileSync、mkdirSync、writeFileSync、renameSync、unlinkSync), 必須給定
 * @returns {Object} 回傳 { fp, read, isDue, round }, 同WSysstateAlarm
 */
function WSysstateAlarmCore(fpState, opt, fs) {

    //check, 一般參數與opt本身, 先於任何讀寫
    chkPath(fpState, 'fpState')
    opt = chkOpt(opt)

    //opt, 經wsemi getOptReader(K3, opt.debug)
    let rd = getOptReader('w-sysstate WSysstateAlarm', opt)
    let nMissRecover = rdInt(rd, 'nMissRecover', 2, 1)
    let retryMs = rdInt(rd, 'retryMs', 600000, 0)
    let nRecoverKeep = rdInt(rd, 'nRecoverKeep', 200, 1)
    let clockDef = getClock(rdFun(rd, 'now', null, 'the current time'))
    let fmt = rdFormatTime(rd)
    let retries = rdInt(rd, 'retries', 3, 0)

    //read, 讀狀態(讀取類: 不存在、讀不到或損毀回{}, 載明行為)
    let read = () => {
        let o = readJson(fpState, fs)
        return isobj(o) ? o : {}
    }

    //readPrev, 寫入前讀前次之狀態: 不存在(ENOENT)或損毀自空狀態起算; 其餘讀取錯誤(EBUSY、EACCES、EIO等)拋錯而不寫檔(否則暫時之錯誤被當成不存在, 已通知之事項被重複通知並覆寫; R-SS-08)
    let readPrev = () => {
        let o = readJsonStrict(fpState, fs)
        return isobj(o) ? o : {}
    }

    //readNow, 自讀取函數取時間(Date或毫秒數), 未給或非預期者用opt.now(K3)
    let readNow = (r) => {
        let v = r('now', null, isTimeVal, 'a valid Date or milliseconds', 'opt.now of WSysstateAlarm')
        return v === null ? clockDef() : toDate(v)
    }

    //isDue, 距前次評估(lastRunAt)已達minMs毫秒(供呼叫端節流評估頻率); 無紀錄或紀錄無效即為到期; minMs與now為帶預設之位置參數, 非預期者改用預設(K2、K3)
    let isDue = (minMs, now) => {
        let r = getOptReader('w-sysstate WSysstateAlarm isDue', { minMs, now, debug: rd.debug, funLog: rd.funLog })
        let ms = r.num('minMs', 0, { min: 0 }, 'a non-negative number')
        let d = readNow(r)
        let msLast = toMs(read().lastRunAt)
        return Number.isNaN(msLast) || d.getTime() - msLast >= ms
    }

    /**
     * 評估一輪
     * @param {Array} issues 輸入目前成立之事項陣列, 必須給定(空陣列代表本輪無事項), 各為一般物件且含非空字串key; 其餘欄位(title、detail等)隨事項保存, 字串欄位遮憑證
     * @param {Object} [ropt={}] 輸入設定物件
     * @param {Date|Number} [ropt.now] 輸入本輪時間(Date或毫秒數), 預設opt.now
     * @param {Function|null} [ropt.send=null] 輸入寄送函數async({ toNotify, recovers })回傳true代表成功; 未給或null為無法寄送(事項保留待通知)
     * @param {Function} [ropt.resolveReason] 輸入恢復理由函數(key, item)回傳字串或Promise(等其完成; reject視同拋錯), 預設'recovered'
     * @returns {Promise<Object>} resolve { sent, reason, toNotify, recovers, nActive, err }; reason為'nothing'、'no-sender'、'retry-wait'、'send-failed'或'sent'; issues或ropt無效時reject Error, 不讀寫狀態檔; 讀前次狀態遇非ENOENT之錯誤時reject Error, 不寫檔
     */
    let round = async(issues, ropt) => {

        //check, 全部檢測先於讀寫狀態檔(V17): issues非陣列或任一事項無效即reject(本輪不評估, 避免漏傳或錯傳事項而誤判恢復)
        let arr = snapArr(issues)
        if (arr === null) {
            throw new Error('invalid issues: must be an array')
        }
        //kpIss與其下之active以事項之key為鍵; key為呼叫端給之任意字串(含__proto__、constructor、toString等物件原型屬性名), 故一律用不含原型之物件, 判有無用Object.hasOwn(R-SS-11)
        let kpIss = Object.create(null)
        for (let i = 0; i < arr.length; i++) {
            let p = pickIssue(arr[i])
            if (p === null) {
                throw new Error(`invalid issues[${i}]: must be an object with a non-empty string key`)
            }
            kpIss[p.key] = p.fields //同key取最後一筆
        }
        ropt = chkOpt(ropt)
        let r = getOptReader('w-sysstate WSysstateAlarm round', ropt) //round之opt自有debug、funLog(K3)
        let d = readNow(r)
        let sNow = fmt(new Date(d.getTime())) //傳副本: d其後仍用(寄送節流), 呼叫端之formatTime改寫不得影響(R-SS-12)
        let send = r('send', null, isfun, 'a function or null', 'null')
        let resolveReason = r('resolveReason', () => RECOVERED, isfun, 'a function', `'${RECOVERED}'`)

        let prev = readPrev()

        //active, pendingRecover
        let active = Object.assign(Object.create(null), isobj(prev.active) ? JSON.parse(JSON.stringify(prev.active)) : {}) //對無原型之目標, 狀態檔之__proto__鍵照一般屬性寫入
        let pendingRecover = Array.isArray(prev.pendingRecover) ? [...prev.pendingRecover] : []

        //新事項與既有事項之更新
        for (let key of Object.keys(kpIss)) {
            let fields = kpIss[key]
            let a = Object.hasOwn(active, key) ? active[key] : undefined
            if (!a) {
                active[key] = { ...fields, since: sNow, notifiedAt: '', nMiss: 0 }
            }
            else {
                active[key] = { ...a, ...fields, since: a.since, notifiedAt: a.notifiedAt, nMiss: 0 }
            }
        }

        //本輪不成立者: 累計nMiss, 達門檻即移出; 已通知者列入待寄之恢復
        for (let key of Object.keys(active)) {
            if (Object.hasOwn(kpIss, key)) {
                continue
            }
            let a = active[key]
            let nMiss = (Number.isSafeInteger(a.nMiss) && a.nMiss >= 0 ? a.nMiss : 0) + 1
            if (nMiss < nMissRecover) {
                active[key] = { ...a, nMiss }
                continue
            }
            delete active[key]
            if (!isestr(a.notifiedAt)) {
                continue //未曾通知者靜默移除
            }
            //恢復通知保留事項之欄位, 去內部計數nMiss; 須於呼叫resolveReason之前深複製: 回呼收到事項本身, 其於item上之增改未經遮罩, 亦可能無法序列化而使寫檔失敗, 不得帶入(a取自狀態檔之JSON值, 複製無損)
            let fields = JSON.parse(JSON.stringify(a))
            delete fields.key
            delete fields.nMiss
            let reason = RECOVERED
            try {
                let rr = resolveReason(key, a)
                if (ispm(rr)) {
                    rr = await rr //回傳Promise(如async函數)者等其完成; reject視同拋錯(理由為recovered), 不成為未處理之rejection; 同步之回傳值不經await(寫入之時點同修前)
                }
                reason = maskText(rr)
            }
            catch (err) {}
            if (reason === '') {
                reason = RECOVERED
            }
            //key、reason、at以恢復之值為準(事項自有之同名欄位不得蓋過); title之取值時點在resolveReason之後, 同1.0.7
            pendingRecover.push({ key, ...fields, title: a.title, reason, at: sNow })
        }
        pendingRecover = pendingRecover.slice(-nRecoverKeep)

        let toNotify = Object.keys(active).filter((k) => !isestr(active[k].notifiedAt)).map((k) => ({ key: k, ...active[k] }))
        let next = { ...prev, active, pendingRecover, lastRunAt: sNow }
        let res = { sent: false, reason: 'nothing', toNotify, recovers: [...pendingRecover], nActive: Object.keys(active).length, err: '' }

        let save = (o) => writeJson(fpState, o, { fs, retries, pretty: true })

        if (toNotify.length === 0 && pendingRecover.length === 0) {
            save(next)
            return res
        }
        if (send === null) {
            res.reason = 'no-sender'
            save(next)
            return res
        }
        let msFail = toMs(prev.lastFailAt)
        if (!Number.isNaN(msFail) && d.getTime() - msFail < retryMs) {
            res.reason = 'retry-wait'
            save(next)
            return res
        }

        //寄送前先記失敗時間(成功才清除)
        next.lastTryAt = sNow
        save({ ...next, lastFailAt: sNow })
        let b = false
        try {
            b = (await send({ toNotify, recovers: [...pendingRecover] })) === true
        }
        catch (err) {
            res.err = maskText(err)
        }
        if (b) {
            for (let a of toNotify) {
                next.active[a.key].notifiedAt = sNow
            }
            next.pendingRecover = []
            next.lastFailAt = ''
            res.sent = true
            res.reason = 'sent'
        }
        else {
            next.lastFailAt = sNow
            res.reason = 'send-failed'
        }
        save(next)
        return res
    }

    return {
        fp: fpState,
        read,
        isDue,
        round,
    }
}


export default WSysstateAlarmCore
