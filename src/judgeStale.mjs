import isobj from 'wsemi/src/isobj.mjs'
import isstr from 'wsemi/src/isstr.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isenum from 'wsemi/src/isenum.mjs'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import { chkOpt, snapArr, isTimeVal, toDate, toMs, msOf } from './_util.mjs'


//isPosNum, 正數(數字字串亦可, K7)
let isPosNum = (v) => isenum(v, { gt: 0 })


/**
 * 判定逾時(狀態久未更新): 對各項依門檻判斷最後更新時間距今是否過久, 回傳加上staleMin與stale之新陣列(不改動輸入)
 *
 * 同一群組(opt.getGroup回傳相同字串)之各項以群組內最新之時間判定、結果相同: 適用於一個程序依序處理多個子項(如多站)而前項耗時時後項暫不更新,
 * 逐項判定會誤報; 程序掛住時全部子項皆不更新, 照樣判得出. 未給getGroup或其回傳非字串者各項自成一組
 *
 * items為必須參數, 非陣列即同步拋錯; opt非一般物件(undefined、null除外; 類別實例與Object.create(原型)者不是)即同步拋錯; opt各鍵給了而非預期者視為未給、改用預設(opt.debug為true時另輸出警告, 不含傳入之值)
 *
 * @param {Array} items 輸入各項陣列(一般為各狀態物件; 非物件之項以{ value: 項 }輸出), 必須給定
 * @param {Object} [opt={}] 輸入設定物件, 預設{}
 * @param {Function|Number} [opt.staleMin=null] 輸入門檻(分鐘): 函數(item)回傳正數(數字字串亦可)或null(null或非正數代表該項不判), 或對全部項目之同一正數(數字字串亦可); 預設null代表全部不判
 * @param {Function} [opt.getGroup] 輸入群組函數(item)回傳字串, 預設各項自成一組
 * @param {Function} [opt.getTime] 輸入取時間函數(item), 回傳Date、毫秒數或可解析之時間字串, 預設取item.timeMs(毫秒數, WSysstate所寫), 沒有或無效者取item.time
 * @param {Date|Number|Function} [opt.now] 輸入現在時間(Date、毫秒數或回傳其一之函數; 函數回傳無效時拋錯), 預設目前時間
 * @param {Boolean} [opt.debug=false] 輸入是否於opt之鍵非預期而改用預設時輸出警告布林值, 須恰為true才生效, 預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數(msg, { fn, reason, key }), 僅opt.debug為true時讀取, 預設null
 * @returns {Array} 回傳新陣列, 各項為 { ...item, staleMin, stale }; 門檻超過(大於, 不含等於)才為逾時; 時間無效(含超出Date範圍之毫秒數)之項不參與群組最新時間之選取, 群組(未分組者即該項)無有效時間者stale為false
 * @throws {Error} items非陣列時throw Error('invalid items: must be an array'); opt非一般物件時throw Error('invalid opt: must be an object'); opt.now為函數而回傳無效時throw Error('invalid opt.now: must return a valid Date or milliseconds')
 * @example
 *
 * import judgeStale from 'w-sysstate/src/judgeStale.mjs' //或 import WSysstate from 'w-sysstate' 後用 WSysstate.judgeStale
 *
 * let now = Date.parse('2026-11-29T04:00:00Z')
 * let rs = judgeStale([
 *     { mod: 'a', time: '2026-11-29T03:30:00Z' },
 *     { mod: 'b', time: '2026-11-29T03:59:00Z' },
 * ], { staleMin: 15, now })
 * console.log(rs.map((r) => r.stale))
 * // => [ true, false ]
 *
 */
function judgeStale(items, opt = {}) {

    //check
    let arr = snapArr(items)
    if (arr === null) {
        throw new Error('invalid items: must be an array')
    }
    opt = chkOpt(opt)

    //opt
    let rd = getOptReader('w-sysstate judgeStale', opt)
    let vMin = rd('staleMin', null, (v) => isfun(v) || isPosNum(v), 'a function or a positive number', 'null (not judged)')
    let getGroup = rd('getGroup', () => null, isfun, 'a function', 'none (each item is its own group)')
    let getTime = rd('getTime', (it) => (isobj(it) ? msOf(it.timeMs, it.time) : undefined), isfun, 'a function', 'item.timeMs or item.time')
    let vNow = rd('now', null, (v) => isfun(v) || isTimeVal(v), 'a valid Date, milliseconds or a function returning either', 'the current time')

    //getMin, normMin
    let getMin = () => null
    if (isfun(vMin)) {
        getMin = vMin
    }
    else if (vMin !== null) {
        let n = Number(vMin)
        getMin = () => n
    }
    let normMin = (v) => (isPosNum(v) ? Number(v) : null)

    //msNow
    let msNow = Date.now()
    if (isfun(vNow)) {
        let v = vNow()
        if (!isTimeVal(v)) {
            throw new Error('invalid opt.now: must return a valid Date or milliseconds')
        }
        msNow = toDate(v).getTime()
    }
    else if (vNow !== null) {
        msNow = toDate(vNow).getTime()
    }

    //keys與各群組最新時間
    let keys = arr.map((it, i) => {
        let g = getGroup(it)
        return isstr(g) ? `g:${g}` : `i:${i}`
    })
    let kpNewest = {}
    arr.forEach((it, i) => {
        let ms = toMs(getTime(it))
        if (Number.isNaN(ms)) {
            return
        }
        let k = keys[i]
        if (kpNewest[k] === undefined || ms > kpNewest[k]) {
            kpNewest[k] = ms
        }
    })

    return arr.map((it, i) => {
        let staleMin = normMin(getMin(it))
        let ms = kpNewest[keys[i]]
        let stale = staleMin !== null && ms !== undefined && msNow - ms > staleMin * 60000
        return { ...(isobj(it) ? it : { value: it }), staleMin, stale }
    })
}


export default judgeStale
