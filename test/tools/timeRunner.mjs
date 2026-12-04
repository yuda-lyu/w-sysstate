//timeRunner, 供unit-time以子行程在指定時區(env.TZ)執行: argv[2]為JSON { dir, instants(毫秒陣列) }, 經對外介面寫狀態檔後取回預設格式之時間字串
//輸出JSON { refOffset, rows: [{ time, since, errTime, errSince, wrote, offset, offSec }] }: refOffset為2026-01-01T00:00Z之getTimezoneOffset()(供確認TZ已生效);
//time、since為紀錄器之time與告警之since(拋錯者為null, 訊息在errTime、errSince), wrote為[紀錄器之狀態檔是否存在, 告警之狀態檔是否存在]; offset為各時刻之getTimezoneOffset(), offSec為本地牆鐘欄位與時刻之差(秒, 含秒之地方平時亦精確)
import fs from 'fs'
import WSysstate from '../../src/WSysstate.mjs'

let { dir, instants } = JSON.parse(process.argv[2])
let rows = []
for (let i = 0; i < instants.length; i++) {
    let ms = instants[i]
    let row = { time: null, since: null, errTime: '', errSince: '' }
    let fdSs = `${dir}/ss${i}`
    let fpAl = `${dir}/al${i}.json`
    try {
        row.time = WSysstate(fdSs, { now: () => ms }).begin().time
    }
    catch (err) {
        row.errTime = err.message
    }
    try {
        let al = WSysstate.WSysstateAlarm(fpAl)
        await al.round([{ key: 'k' }], { now: ms })
        row.since = al.read().active.k.since
    }
    catch (err) {
        row.errSince = err.message
    }
    row.wrote = [fs.existsSync(`${fdSs}/state.json`), fs.existsSync(fpAl)]
    let d = new Date(ms)
    let w = new Date(0)
    w.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate())
    w.setUTCHours(d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds())
    row.offset = d.getTimezoneOffset()
    row.offSec = Math.floor((w.getTime() - ms) / 1000)
    rows.push(row)
}
process.stdout.write(JSON.stringify({ refOffset: new Date(Date.UTC(2026, 0, 1)).getTimezoneOffset(), rows }))
