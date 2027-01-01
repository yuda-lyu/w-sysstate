//cwdRunner, 供unit-cwd以子行程執行: 起始工作目錄為甲夾(由spawn之cwd給), 途中process.chdir至argv[3]之乙夾; 只在本子行程內切換, 不影響測試行程
//argv[2]為情境名, argv[3]為乙夾之絕對路徑; 輸出JSON(各情境之回傳), 甲乙兩夾之檔案由測試端自行讀取比對
//狀態檔一律為job/state.json; bAbs(argv[4]為'abs')時改給絕對路徑
import path from 'path'
import WSysstate from '../../src/WSysstate.mjs'

let [, , name, fdB, mode] = process.argv
let { WSysstateAlarm } = WSysstate
let t0 = Date.parse('2026-11-29T04:00:00Z')
let place = (p) => (mode === 'abs' ? path.resolve(p) : p)

let kp = {

    //建立後切換, 其後紀錄器之全部寫入方法與read
    recorder: async() => {
        let ss = WSysstate(place('job'), { now: () => t0 })
        process.chdir(fdB)
        let r0 = ss.read()
        ss.begin()
        ss.update({ n: 1 })
        ss.error('e1')
        let r1 = ss.end()
        let r2 = ss.fail('e2')
        let r3 = ss.skip('lock')
        return { fp: ss.fp, nRun0: r0.nRun, nRuns: [r1.nRun, r2.nRun, r3.nRun], read: ss.read().state }
    },

    //建立後切換, 其後告警之read、isDue與兩輪round(第一輪寄出, 第二輪沿用已通知)
    alarm: async() => {
        let al = WSysstateAlarm(place('job/state.json'))
        process.chdir(fdB)
        let active0 = Object.keys(al.read().active)
        let due = [al.isDue(60000, t0 + 59999), al.isDue(60000, t0 + 60000)]
        let r1 = await al.round([{ key: 'old' }, { key: 'new' }], { now: t0 + 1, send: async() => true })
        let r2 = await al.round([{ key: 'old' }, { key: 'new' }], { now: t0 + 2, send: async() => true })
        return { fp: al.fp, active0, due, sent: r1.toNotify.map((v) => v.key), reasons: [r1.reason, r2.reason] }
    },

    //前一輪未結束而排隊者, 於排隊期間切換
    queued: async() => {
        let al = WSysstateAlarm(place('job/state.json'))
        let p1 = al.round([{ key: 'first' }], { now: t0 + 1 })
        let p2 = al.round([{ key: 'second' }], { now: t0 + 2 })
        process.chdir(fdB)
        let [r1, r2] = await Promise.all([p1, p2])
        return { reasons: [r1.reason, r2.reason] }
    },

    //寄送期間切換, 其後之標記已通知仍寫回甲夾
    sending: async() => {
        let al = WSysstateAlarm(place('job/state.json'))
        let r = await al.round([{ key: 'new' }], {
            now: t0 + 1,
            send: async() => {
                process.chdir(fdB)
                return true
            },
        })
        return { reason: r.reason }
    },

    //切換後, 建立時給相對路徑者與給絕對路徑者仍視為同一檔而排隊: 同一事項只寄一次(old一併給入, 否則連續兩輪不成立而另寄恢復)
    sameKey: async() => {
        let al1 = WSysstateAlarm('job/state.json')
        let al2 = WSysstateAlarm(path.resolve('job/state.json'))
        process.chdir(fdB)
        let n = 0
        let send = async() => {
            n++
            await new Promise((resolve) => setImmediate(resolve))
            return true
        }
        let rs = await Promise.all([al1, al2].map((al) => al.round([{ key: 'old' }, { key: 'new' }], { now: t0 + 1, send })))
        return { n, reasons: rs.map((r) => r.reason) }
    },

    //readSysstate每次呼叫各自取當下之工作目錄
    readOnce: async() => {
        let fp = place('job/state.json')
        let a = WSysstate.readSysstate(fp).nRun
        process.chdir(fdB)
        let b = WSysstate.readSysstate(fp).nRun
        return { nRuns: [a, b] }
    },

}

process.stdout.write(JSON.stringify(await kp[name]()))
