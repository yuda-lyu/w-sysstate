//預設時間字串(狀態檔之time、since等)與時間值之檢測(規則帳本R-SS-08、R-SS-12): 多時區以子行程env.TZ執行(test/tools/timeRunner.mjs), 年份補四位, 超出Date範圍之毫秒值, formatTime收副本
//資料夾一律於test/_tmp/time, 測完刪除
import fs from 'fs'
import path from 'path'
import assert from 'assert'
import { spawnSync } from 'child_process'
import WSysstate from '../src/WSysstate.mjs'
import judgeStale from '../src/judgeStale.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'

let T = path.resolve('./test/_tmp/time')
let RUNNER = path.resolve('./test/tools/timeRunner.mjs')

//runTZ, 於時區tz之子行程取各時刻之預設時間字串; 斷言TZ確已生效(2026-01-01之位移); 每次呼叫用獨立資料夾(告警之since沿用狀態檔既有值)
let nRun = 0
let runTZ = (tz, refOffset, instants) => {
    let dir = `${T}/${tz.replace(/\W/g, '_')}_${nRun++}`
    let r = spawnSync(process.execPath, [RUNNER, JSON.stringify({ dir, instants: instants.map((s) => Date.parse(s)) })], { env: { ...process.env, TZ: tz }, encoding: 'utf8', windowsHide: true, timeout: 60000 })
    assert.strictEqual(r.status, 0, r.stderr)
    let o = JSON.parse(r.stdout)
    assert.strictEqual(o.refOffset, refOffset, `TZ=${tz}未生效`)
    return o.rows
}

//chkTZ, cases為[UTC時刻, 預期之本地時間字串]; 紀錄器之time與告警之since同一格式函數, 兩者皆須相符, 且回讀為同一時刻(至秒)
let chkTZ = (tz, refOffset, cases) => {
    let rows = runTZ(tz, refOffset, cases.map((c) => c[0]))
    assert.deepStrictEqual(rows.map((v) => [v.time, v.since]), cases.map((c) => [c[1], c[1]]), tz)
    assert.deepStrictEqual(rows.map((v) => Date.parse(v.time)), cases.map((c) => Math.floor(Date.parse(c[0]) / 1000) * 1000), `${tz}回讀`)
}

describe('預設時間字串與時間值', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    it('本地時間之ISO 8601(至秒, 含時區位移): 閏日、跨月、跨年、半小時與45分位移, 依執行環境之時區', function() {
        chkTZ('UTC', 0, [
            ['2028-02-29T15:59:59.999Z', '2028-02-29T15:59:59+00:00'],
            ['2026-12-31T23:59:59.999Z', '2026-12-31T23:59:59+00:00'],
        ])
        chkTZ('Asia/Taipei', -480, [
            ['2028-02-29T15:59:59.999Z', '2028-02-29T23:59:59+08:00'],
            ['2028-02-29T16:00:00.000Z', '2028-03-01T00:00:00+08:00'],
            ['2026-12-31T16:00:00.000Z', '2027-01-01T00:00:00+08:00'],
        ])
        chkTZ('Asia/Kathmandu', -345, [
            ['2026-12-31T20:00:00.000Z', '2027-01-01T01:45:00+05:45'],
        ])
        chkTZ('Asia/Kolkata', -330, [
            ['2026-12-31T20:00:00.000Z', '2027-01-01T01:30:00+05:30'],
        ])
        chkTZ('America/Sao_Paulo', 180, [
            ['2028-03-01T02:59:59.000Z', '2028-02-29T23:59:59-03:00'],
        ])
    })

    it('夏令起訖與整日跳過: 位移取該時刻之本地位移(America/New_York 2026年之起訖、Pacific/Apia跳過2011-12-30)', function() {
        chkTZ('America/New_York', 300, [
            ['2026-03-08T06:59:59.000Z', '2026-03-08T01:59:59-05:00'],
            ['2026-03-08T07:00:00.000Z', '2026-03-08T03:00:00-04:00'],
            ['2026-11-01T05:30:00.000Z', '2026-11-01T01:30:00-04:00'],
            ['2026-11-01T06:30:00.000Z', '2026-11-01T01:30:00-05:00'],
        ])
        chkTZ('Pacific/Apia', -780, [
            ['2011-12-30T09:59:59.000Z', '2011-12-29T23:59:59-10:00'],
            ['2011-12-30T10:00:00.000Z', '2011-12-31T00:00:00+14:00'],
        ])
    })

    it('年份不足四位者補零至四位(0000~0999), 可回讀為同一時刻', function() {
        chkTZ('UTC', 0, [
            ['0000-01-01T00:00:00.000Z', '0000-01-01T00:00:00+00:00'],
            ['0050-03-04T05:06:07.000Z', '0050-03-04T05:06:07+00:00'],
            ['0999-12-31T23:59:59.000Z', '0999-12-31T23:59:59+00:00'],
            ['1000-01-01T00:00:00.000Z', '1000-01-01T00:00:00+00:00'],
        ])
    })

    //規格(wsemi date2str): 偏移含秒者取最接近之整分, 時刻欄依該偏移換算, 字串解析回之時刻即輸入之時刻(至秒); 不捨入至15分
    it('歷史之地方平時: 位移取最接近之整分(不捨入至15分), 時刻欄依該位移換算, 回讀為同一時刻(至秒)', function() {
        let cases = [['Asia/Kathmandu', -345, '1900-01-01T00:00:00.000Z'], ['Asia/Tokyo', -540, '1880-01-01T00:00:00.000Z'], ['America/Los_Angeles', 480, '1880-01-01T00:00:00.000Z']]
        let secs = []
        for (let [tz, refOffset, iso] of cases) {
            let [v] = runTZ(tz, refOffset, [iso])
            let ms = Date.parse(iso)
            let offM = Math.sign(v.offSec) * Math.round(Math.abs(v.offSec) / 60)
            let a = Math.abs(offM)
            let p = (n) => String(n).padStart(2, '0')
            let exp = `${new Date(ms + offM * 60000).toISOString().slice(0, 19)}${offM < 0 ? '-' : '+'}${p(Math.floor(a / 60))}:${p(a % 60)}`
            assert.deepStrictEqual([v.time, v.since], [exp, exp], tz)
            assert.strictEqual(Date.parse(v.time), ms, `${tz}回讀為同一時刻`)
            //鑑別前提: 偏移含秒且非15分之倍數(15分捨入者可辨)
            assert.ok(Math.abs(v.offSec) % 60 !== 0 && offM % 15 !== 0, `${tz} offSec=${v.offSec}`)
            secs.push({ sec: Math.abs(v.offSec) % 60, sign: Math.sign(v.offSec) })
        }
        //鑑別前提: 東西兩側之偏移各至少一例「最接近之整分」與「捨去秒」不同
        assert.ok(secs.some((s) => s.sec >= 30 && s.sign > 0) && secs.some((s) => s.sec >= 30 && s.sign < 0), JSON.stringify(secs))
    })

    let MSG_YEAR = 'invalid time: must be within years 0000~9999 for the default opt.formatTime'

    //規格: 預設格式只能寫出本地時間之年份0000~9999(wsemi date2str超出回''); 超出者拋錯而不寫檔, 不得以空字串寫入狀態檔(空字串使告警之notifiedAt視為未通知、lastFailAt視為無紀錄)
    it('預設時間格式只接受本地時間之年份0000~9999: 界上照常寫出, 超出者紀錄器與告警皆拋錯且不寫檔', function() {
        let ok = (s) => [s, s, '', '', [true, true]]
        let ng = [null, null, MSG_YEAR, MSG_YEAR, [false, false]]
        let pick = (rows) => rows.map((v) => [v.time, v.since, v.errTime, v.errSince, v.wrote])
        let at = (tz, refOffset, isos) => pick(runTZ(tz, refOffset, isos))
        assert.deepStrictEqual(at('UTC', 0, ['0000-01-01T00:00:00.000Z', '9999-12-31T23:59:59.999Z', '+010000-01-01T00:00:00.000Z', '-000001-12-31T23:59:59.999Z']), [ok('0000-01-01T00:00:00+00:00'), ok('9999-12-31T23:59:59+00:00'), ng, ng])
        //以本地年份判定: 同一UTC年份於東時區跨入10000年、於西時區退至-1年
        assert.deepStrictEqual(at('Asia/Taipei', -480, ['9999-12-31T15:59:59.999Z', '9999-12-31T16:00:00.000Z']), [ok('9999-12-31T23:59:59+08:00'), ng])
        assert.deepStrictEqual(at('America/Sao_Paulo', 180, ['0000-01-01T00:00:00.000Z']), [ng])
    })

    it('超出年份範圍之時鐘值: 紀錄器各方法與告警round(opt.now、round之now)皆拋錯, 不寫檔、既有檔不變, 本輪之錯誤保留', async function() {
        let re = new RegExp(`^Error: ${MSG_YEAR.replace(/[.]/g, '\\.')}$`)
        let out = [8.64e15, -8.64e15, Date.parse('+010001-01-01T00:00:00Z'), Date.parse('-000002-01-01T00:00:00Z')]
        let i = 0
        for (let v of out) {
            let fd = `${T}/year${i++}`
            let ss = WSysstate(fd, { now: () => v })
            for (let f of [() => ss.begin(), () => ss.update(), () => ss.end(), () => ss.fail('e'), () => ss.skip('r')]) {
                assert.throws(f, re, String(v))
            }
            await assert.rejects(WSysstateAlarm(`${fd}/al.json`, { now: () => v }).round([{ key: 'k' }]), re, String(v))
            await assert.rejects(WSysstateAlarm(`${fd}/al.json`).round([{ key: 'k' }], { now: v }), re, String(v))
            assert.strictEqual(fs.existsSync(fd), false, '拋錯先於寫檔')
        }
        //已有狀態檔者內容不變, 且不呼叫onChange與send; 拋錯之fail所記錯誤保留, 時鐘恢復後end照常寫出
        let ms = Date.parse('2026-11-29T04:00:00Z')
        let nChange = 0
        let nSend = 0
        let send = async() => {
            nSend++
            return true
        }
        let ss = WSysstate(`${T}/yearkeep`, { now: () => ms, onChange: () => nChange++ })
        let al = WSysstateAlarm(`${T}/yearkeep/al.json`, { now: () => ms })
        ss.begin()
        await al.round([{ key: 'k' }])
        let bk = [fs.readFileSync(ss.fp, 'utf8'), fs.readFileSync(al.fp, 'utf8')]
        assert.strictEqual(nChange, 1, '鑑別前提: 合法寫入會呼叫onChange')
        ms = 8.64e15
        assert.throws(() => ss.fail('boom'), re)
        assert.throws(() => ss.update(), re)
        await assert.rejects(al.round([{ key: 'k2' }], { send }), re)
        assert.deepStrictEqual([fs.readFileSync(ss.fp, 'utf8'), fs.readFileSync(al.fp, 'utf8')], bk)
        assert.deepStrictEqual([nChange, nSend], [1, 0])
        ms = Date.parse('2026-11-29T04:05:00Z')
        let s = ss.end()
        assert.deepStrictEqual([s.state, s.errMsg, s.nFail], ['error', 'boom', 1])
    })

    //超出Date可表示範圍(±8.64e15毫秒)之數值, new Date為無效日期
    let OUT = [1e20, '1e20', 8.64e15 + 1, -8.64e15 - 1]

    it('超出Date範圍之毫秒值即無效: opt.now回傳者拋錯且不寫檔(紀錄器各方法與告警round)', async function() {
        let msg = /^Error: invalid opt\.now: must return a valid Date or milliseconds$/
        for (let v of OUT) {
            let ss = WSysstate(`${T}/out`, { now: () => v })
            for (let f of [() => ss.begin(), () => ss.update(), () => ss.end(), () => ss.fail('e'), () => ss.skip('r')]) {
                assert.throws(f, msg, String(v))
            }
            await assert.rejects(WSysstateAlarm(`${T}/out/al.json`, { now: () => v }).round([{ key: 'k' }]), msg, String(v))
            assert.throws(() => judgeStale([], { now: () => v }), msg, String(v))
        }
        assert.strictEqual(fs.existsSync(`${T}/out`), false, '拋錯先於寫檔')
    })

    it('超出Date範圍之毫秒值給在opt.now、round之now、isDue之now: 視為未給(K3), 改用預設', async function() {
        let t0 = Date.parse('2026-11-29T04:00:00Z')
        let iso = (d) => d.toISOString()
        let old = [{ time: new Date(Date.now() - 3600000).toISOString() }]
        let fresh = [{ time: new Date().toISOString() }]
        for (let v of OUT) {
            assert.deepStrictEqual(judgeStale(old, { staleMin: 30, now: v }).map((r) => r.stale), [true], `judgeStale now=${v}用目前時間`)
            assert.deepStrictEqual(judgeStale(fresh, { staleMin: 30, now: v }).map((r) => r.stale), [false], `judgeStale now=${v}用目前時間(剛更新者不逾時)`)
        }
        let i = 0
        for (let v of OUT) {
            let al = WSysstateAlarm(`${T}/k3/al${i++}.json`, { now: () => t0, formatTime: iso })
            await al.round([{ key: 'k' }], { now: v })
            assert.strictEqual(al.read().lastRunAt, iso(new Date(t0)), `round now=${v}用opt.now`)
            let al2 = WSysstateAlarm(al.fp, { now: () => t0 + 120000 })
            assert.strictEqual(al2.isDue(60000, v), true, `isDue now=${v}用opt.now`)
            let al3 = WSysstateAlarm(al.fp, { now: () => t0 + 1000 })
            assert.strictEqual(al3.isDue(60000, v), false, `isDue now=${v}用opt.now(未到期)`)
        }
    })

    it('狀態檔內超出Date範圍之時間值(lastRunAt、lastFailAt)視為無紀錄: 到期且不受節流', async function() {
        let t0 = Date.parse('2026-11-29T04:00:00Z')
        fs.mkdirSync(`${T}/file`, { recursive: true })
        let i = 0
        for (let v of [1e20, 8.64e15 + 1]) {
            let fp = `${T}/file/al${i++}.json`
            fs.writeFileSync(fp, JSON.stringify({ lastRunAt: v, lastFailAt: v }))
            let al = WSysstateAlarm(fp, { now: () => t0 })
            assert.strictEqual(al.isDue(60000), true, `lastRunAt=${v}`)
            let r = await al.round([{ key: 'k' }], { send: async() => true })
            assert.strictEqual(r.reason, 'sent', `lastFailAt=${v}`)
        }
    })

    it('超出Date範圍之毫秒值作為項目時間: 不列入群組最新時間(時間無效不判)', function() {
        let now = Date.parse('2026-11-29T04:00:00Z')
        let old = '2026-11-29T01:00:00Z'
        for (let v of [1e20, 8.64e15 + 1]) {
            let rs = judgeStale([{ g: 'x', time: v }, { g: 'x', time: old }], { staleMin: 5, now, getGroup: (it) => it.g })
            assert.deepStrictEqual(rs.map((r) => r.stale), [true, true], `item time=${v}`)
            assert.deepStrictEqual(judgeStale([{ time: v }], { staleMin: 5, now }).map((r) => r.stale), [false])
        }
    })

    //mutating, 先以傳入之Date組出字串, 再改寫該Date(模擬呼叫端之formatTime就地改寫)
    let mutating = (mutate) => (d) => {
        let s = d.toISOString()
        mutate(d)
        return s
    }

    it('自訂formatTime收到副本: 回呼改寫傳入之Date不影響durationMs與歷程之開始時間(begin、end、fail)', function() {
        let t0 = Date.parse('2026-11-29T04:07:06.789Z')
        let t1 = Date.parse('2026-11-29T04:09:11.000Z')
        let iso = (v) => new Date(v).toISOString()
        let changed = []
        let formatTime = mutating((d) => {
            let v = d.getTime()
            d.setMinutes(0, 0, 0)
            changed.push(d.getTime() !== v)
        })
        for (let [name, finish] of [['end', (ss) => ss.end()], ['fail', (ss) => ss.fail('e')]]) {
            let ms = t0
            let ss = WSysstate(`${T}/mut_${name}`, { now: () => ms, formatTime, nHistory: 1 })
            ss.begin()
            ms = t1
            let s = finish(ss)
            assert.deepStrictEqual([s.durationMs, s.timeEnd, s.history[0].durationMs, s.history[0].timeStart], [t1 - t0, iso(t1), t1 - t0, iso(t0)], name)
        }
        //鑑別前提: 回呼每次都確實把Date改成了別的時刻
        assert.ok(changed.length > 0 && changed.every(Boolean), `${changed}`)
    })

    let throttleCases = [
        ['改早(整點)時, 已逾retryMs者照常重寄', (d) => d.setMinutes(0, 0, 0), 11 * 60000, 'sent'],
        ['改晚(加1小時)時, 未逾retryMs者仍節流', (d) => d.setTime(d.getTime() + 3600000), 1000, 'retry-wait'],
    ]
    for (let [i, [name, mutate, dt, exp]] of throttleCases.entries()) {
        it(`自訂formatTime收到副本: 回呼把傳入之Date${name}(告警之寄送節流不受影響)`, async function() {
            let t0 = Date.parse('2026-11-29T04:07:06.789Z')
            let al = WSysstateAlarm(`${T}/mutal${i}/state.json`, { formatTime: mutating(mutate), retryMs: 600000 })
            let r1 = await al.round([{ key: 'k' }], { now: t0, send: async() => false })
            assert.deepStrictEqual([r1.reason, al.read().lastFailAt], ['send-failed', new Date(t0).toISOString()])
            let r2 = await al.round([{ key: 'k' }], { now: t0 + dt, send: async() => true })
            assert.strictEqual(r2.reason, exp)
        })
    }

    it('範圍界上之毫秒值(±8.64e15)仍有效: 可作時鐘值(格式由自訂formatTime給)與項目時間', async function() {
        let now = Date.parse('2026-11-29T04:00:00Z')
        let iso = (d) => d.toISOString()
        for (let v of [8.64e15, -8.64e15]) {
            let s = WSysstate(`${T}/edge${v > 0 ? 'p' : 'n'}`, { now: () => v, formatTime: iso }).begin()
            assert.strictEqual(s.time, iso(new Date(v)))
        }
        let rs = judgeStale([{ g: 'x', time: 8.64e15 }, { g: 'x', time: '2026-11-29T01:00:00Z' }], { staleMin: 5, now, getGroup: (it) => it.g })
        assert.deepStrictEqual(rs.map((r) => r.stale), [false, false], '界上之值列入群組最新時間')
        assert.deepStrictEqual(judgeStale([{ time: now }], { staleMin: 5, now: 8.64e15 }).map((r) => r.stale), [true], 'now為界上之值照用')
        assert.deepStrictEqual(judgeStale([{ time: -8.64e15 }], { staleMin: 5, now }).map((r) => r.stale), [true])
    })

})
