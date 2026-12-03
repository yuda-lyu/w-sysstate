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

    it('位移欄位取至分, 不捨入至15分(歷史之地方平時)', function() {
        let [v] = runTZ('Asia/Kathmandu', -345, ['1900-01-01T00:00:00.000Z'])
        //鑑別前提: 該時刻之位移非15分之倍數
        assert.ok(v.offset % 15 !== 0, `offset=${v.offset}`)
        let a = Math.abs(v.offset)
        let p = (n) => String(n).padStart(2, '0')
        assert.strictEqual(v.time.slice(-6), `${v.offset <= 0 ? '+' : '-'}${p(Math.floor(a / 60))}:${p(a % 60)}`)
        //位移欄只到分(含秒之地方平時捨去秒), 回讀與原時刻差不足1分
        assert.ok(Math.abs(Date.parse(v.time) - Date.parse('1900-01-01T00:00:00.000Z')) < 60000, v.time)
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

    it('範圍界上之毫秒值(±8.64e15)仍有效: 可作時鐘值與項目時間', async function() {
        let now = Date.parse('2026-11-29T04:00:00Z')
        for (let v of [8.64e15, -8.64e15]) {
            let s = WSysstate(`${T}/edge${v > 0 ? 'p' : 'n'}`, { now: () => v }).begin()
            assert.ok(typeof s.time === 'string' && !s.time.includes('NaN'), s.time)
        }
        let rs = judgeStale([{ g: 'x', time: 8.64e15 }, { g: 'x', time: '2026-11-29T01:00:00Z' }], { staleMin: 5, now, getGroup: (it) => it.g })
        assert.deepStrictEqual(rs.map((r) => r.stale), [false, false], '界上之值列入群組最新時間')
        assert.deepStrictEqual(judgeStale([{ time: now }], { staleMin: 5, now: 8.64e15 }).map((r) => r.stale), [true], 'now為界上之值照用')
        assert.deepStrictEqual(judgeStale([{ time: -8.64e15 }], { staleMin: 5, now }).map((r) => r.stale), [true])
    })

})
