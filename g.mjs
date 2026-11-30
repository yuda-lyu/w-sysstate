import fs from 'fs'
import WSysstate from './src/WSysstate.mjs'


let fd = './_sysstate' //執行完刪除
fs.rmSync(fd, { recursive: true, force: true })

//狀態紀錄器: 一輪為 begin → (update、error)* → end
let ss = WSysstate(`${fd}/jobA`)
ss.begin()
ss.update({ fn: 'f1.csv' })
ss.error(new Error('connect ftp://user:pass123@host/p failed')) //記錄本輪之錯誤(憑證遮罩後寫入)
let s = ss.end()
console.log('state', s.state, 'nFail', s.nFail, 'errMsg', s.errMsg)
// state error nFail 1 errMsg connect ftp://***@host/p failed

//逾時判定: 以狀態檔之time判斷
let rs = WSysstate.judgeStale([WSysstate.readSysstate(ss.fp)], { staleMin: 10, now: Date.now() + 11 * 60000 })
console.log('stale', rs[0].stale)
// stale true

//告警事項: 呼叫端每輪給出成立之事項, send回傳true代表寄送成功
let al = WSysstate.WSysstateAlarm(`${fd}/alarm/state.json`)
let r = await al.round([{ key: 'fail:jobA', title: 'jobA failed', detail: s.errMsg }], {
    send: async({ toNotify, recovers }) => {
        console.log('send', toNotify.map((v) => v.key), recovers.length)
        // send [ 'fail:jobA' ] 0
        return true
    },
})
console.log('round', r.reason)
// round sent

fs.rmSync(fd, { recursive: true, force: true })


//node g.mjs
