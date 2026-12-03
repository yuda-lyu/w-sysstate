//timeRunner, 供unit-time以子行程在指定時區(env.TZ)執行: argv[2]為JSON { dir, instants(毫秒陣列) }, 經對外介面寫狀態檔後取回預設格式之時間字串
//輸出JSON { refOffset, rows: [{ time, since, offset }] }: refOffset為2026-01-01T00:00Z之getTimezoneOffset()(供確認TZ已生效), offset為各時刻之getTimezoneOffset()
import WSysstate from '../../src/WSysstate.mjs'

let { dir, instants } = JSON.parse(process.argv[2])
let rows = []
for (let i = 0; i < instants.length; i++) {
    let ms = instants[i]
    let ss = WSysstate(`${dir}/ss${i}`, { now: () => ms })
    let al = WSysstate.WSysstateAlarm(`${dir}/al${i}.json`)
    await al.round([{ key: 'k' }], { now: ms })
    rows.push({ time: ss.begin().time, since: al.read().active.k.since, offset: new Date(ms).getTimezoneOffset() })
}
process.stdout.write(JSON.stringify({ refOffset: new Date(Date.UTC(2026, 0, 1)).getTimezoneOffset(), rows }))
