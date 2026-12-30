//狀態檔之毫秒欄(timeMs、lastRunMs、lastFailMs; 規則帳本R-SS-12): 節流、到期與逾時之判定不依賴時間字串能否解析, 舊版所寫(無毫秒欄)之檔照樣由字串判定
//資料夾一律於test/_tmp/ms, 測完刪除
import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import WSysstate from '../src/WSysstate.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'
import judgeStale from '../src/judgeStale.mjs'
import readSysstate from '../src/readSysstate.mjs'

let T = path.resolve('./test/_tmp/ms')
let t0 = Date.parse('2026-11-29T04:07:06.789Z')
let iso = (d) => d.toISOString()

//自訂格式: 不能解析者, 與可解析而為他時刻者(只到日)
let fmts = [
    ['不能解析', (d) => `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日${d.getUTCHours()}時`],
    ['可解析而只到日', (d) => iso(d).slice(0, 10)],
]

describe('狀態檔之毫秒欄', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    for (let [i, [name, formatTime]] of fmts.entries()) {

        it(`自訂formatTime${name}: 寄送失敗後retryMs內不再寄, 屆滿即重寄; 寄出後失敗時刻之兩種表示皆清除, 其後之事項立即寄送`, async function() {
            let al = WSysstateAlarm(`${T}/al${i}/state.json`, { formatTime, retryMs: 600000 })
            let n = 0
            let ret = false
            let send = async() => {
                n++
                return ret
            }
            let run = (dt, keys) => al.round(keys.map((key) => ({ key })), { now: t0 + dt, send })
            assert.equal((await run(0, ['k'])).reason, 'send-failed')
            assert.deepEqual([al.read().lastFailMs, al.read().lastFailAt], [t0, formatTime(new Date(t0))])
            assert.equal((await run(599999, ['k'])).reason, 'retry-wait')
            assert.equal(n, 1)
            ret = true
            assert.equal((await run(600000, ['k'])).reason, 'sent')
            assert.deepEqual([al.read().lastFailMs, al.read().lastFailAt], [null, ''])
            assert.equal((await run(600001, ['k', 'k2'])).reason, 'sent')
            assert.equal(n, 3)
        })

        it(`自訂formatTime${name}: isDue依前次評估之時刻; judgeStale依狀態檔之最後更新時刻`, async function() {
            let al = WSysstateAlarm(`${T}/due${i}/state.json`, { formatTime })
            await al.round([], { now: t0 })
            assert.equal(al.read().lastRunMs, t0)
            assert.deepEqual([al.isDue(60000, t0 + 59999), al.isDue(60000, t0 + 60000)], [false, true])

            let ss = WSysstate(`${T}/st${i}`, { now: () => t0, formatTime })
            ss.begin()
            let it = readSysstate(ss.fp)
            let at = (dt) => judgeStale([it], { staleMin: 10, now: t0 + dt })[0].stale
            assert.deepEqual([at(600000), at(600001)], [false, true])
        })
    }

    it('retryMs內之各輪(含無待寄者)不使失敗時刻遺失: 皆自該次失敗起算, 屆滿才重寄; 狀態檔之其他頂層欄位沿用', async function() {
        let al = WSysstateAlarm(`${T}/keepfail/state.json`, { retryMs: 60000 })
        fs.mkdirSync(path.dirname(al.fp), { recursive: true })
        fs.writeFileSync(al.fp, JSON.stringify({ other: { a: 1 } }))
        let n = 0
        let send = async() => {
            n++
            return false
        }
        let rs = []
        for (let [dt, issues] of [[0, [{ key: 'k' }]], [1000, [{ key: 'k' }]], [2000, []], [3000, []], [4000, [{ key: 'k' }]], [59999, [{ key: 'k' }]], [60000, [{ key: 'k' }]]]) {
            rs.push((await al.round(issues, { now: t0 + dt, send })).reason)
        }
        assert.deepEqual([rs, n], [['send-failed', 'retry-wait', 'retry-wait', 'nothing', 'retry-wait', 'retry-wait', 'send-failed'], 2])
        assert.deepEqual(al.read().other, { a: 1 })
    })

    it('預設時間格式只到秒, 到期與節流仍以毫秒計(不較設定之間隔短)', async function() {
        let al = WSysstateAlarm(`${T}/sub/state.json`, { retryMs: 60000 })
        let run = (dt) => al.round([{ key: 'k' }], { now: t0 + dt, send: async() => dt > 0 })
        assert.equal((await run(0)).reason, 'send-failed')
        assert.equal(Date.parse(al.read().lastFailAt), t0 - 789, '鑑別前提: 字串捨去789毫秒')
        assert.deepEqual([al.isDue(60000, t0 + 59500), al.isDue(60000, t0 + 60000)], [false, true])
        assert.equal((await run(59500)).reason, 'retry-wait')
        assert.equal((await run(60000)).reason, 'sent')
    })

    it('寄送前先記之失敗時刻亦含毫秒欄(send卡住而行程被結束時, 下一輪據以節流)', async function() {
        let al = WSysstateAlarm(`${T}/pre/state.json`, { formatTime: fmts[0][1] })
        let seen = null
        await al.round([{ key: 'k' }], {
            now: t0,
            send: async() => {
                seen = al.read()
                return true
            },
        })
        assert.deepEqual([seen.lastFailMs, seen.lastFailAt, seen.lastRunMs], [t0, fmts[0][1](new Date(t0)), t0])
    })

    it('附加欄位給了timeMs者忽略而不讀取其值: 寫出之內容與未給者逐字相同; keepExtras時檔內原有之timeMs不當成附加欄位, 其於檔內之位置不變', function() {
        for (let keepExtras of [false, true]) {
            let n = 0
            let extra = {
                a: 1,
                get timeMs() {
                    n++
                    return 1
                },
                b: 2,
            }
            let [given, none] = [extra, { a: 1, b: 2 }].map((inp, k) => {
                let ms = t0
                let ss = WSysstate(`${T}/reserved-${keepExtras}-${k}`, { now: () => ms, formatTime: iso, keepExtras })
                return [() => ss.begin(inp), () => ss.update(inp), () => ss.end(inp), () => ss.fail('e', inp), () => ss.skip('r', inp)].map((f) => {
                    ms += 1111
                    f()
                    return fs.readFileSync(ss.fp, 'utf8')
                })
            })
            assert.deepEqual(given, none)
            assert.equal(n, 0)
            for (let c of none) {
                let ks = Object.keys(JSON.parse(c))
                assert.equal(ks[ks.indexOf('time') + 1], 'timeMs', `keepExtras ${keepExtras}: ${ks.join()}`)
            }
        }
    })

    it('紀錄器每次寫入皆寫timeMs(與time同一時刻), 回傳值與檔案一致; 附加欄位給了timeMs者亦同', function() {
        let ms = t0
        let ss = WSysstate(`${T}/each`, { now: () => ms, formatTime: iso, keepExtras: true })
        let runs = [() => ss.begin({ timeMs: 1 }), () => ss.update({ timeMs: 1 }), () => ss.end({ timeMs: 1 }), () => ss.fail('e', { timeMs: 1 }), () => ss.skip('r', { timeMs: 1 })]
        for (let [i, f] of runs.entries()) {
            ms = t0 + i * 1111
            let s = f()
            let o = JSON.parse(fs.readFileSync(ss.fp, 'utf8'))
            assert.deepEqual([s.timeMs, o.timeMs, o.time], [ms, ms, iso(new Date(ms))], `第${i}個方法`)
        }
    })

    it('formatTime改寫傳入之Date不影響各毫秒欄', async function() {
        let formatTime = (d) => {
            let s = iso(d)
            d.setTime(0)
            return s
        }
        let ss = WSysstate(`${T}/mut`, { now: () => t0, formatTime })
        for (let f of [() => ss.begin(), () => ss.update(), () => ss.end(), () => ss.fail('e'), () => ss.skip('r')]) {
            assert.equal(f().timeMs, t0)
        }
        let al = WSysstateAlarm(`${T}/mut/al.json`, { formatTime })
        await al.round([{ key: 'k' }], { now: t0, send: async() => false })
        assert.deepEqual([al.read().lastRunMs, al.read().lastFailMs], [t0, t0])
    })

    //相容: 舊版之檔無毫秒欄; 毫秒欄非有效數字者(手動改檔等)亦由字串判定
    it('無毫秒欄或其值無效之狀態檔, 由時間字串判定節流、到期與逾時', async function() {
        let bads = [undefined, null, '', String(t0 - 9e9), true, 1e20, {}]
        for (let [i, v] of bads.entries()) {
            let fp = `${T}/old/al${i}.json`
            fs.mkdirSync(path.dirname(fp), { recursive: true })
            fs.writeFileSync(fp, JSON.stringify({ active: {}, pendingRecover: [], lastRunAt: iso(new Date(t0)), lastRunMs: v, lastFailAt: iso(new Date(t0)), lastFailMs: v }))
            let al = WSysstateAlarm(fp, { retryMs: 600000 })
            assert.deepEqual([al.isDue(60000, t0 + 59999), al.isDue(60000, t0 + 60000)], [false, true], `isDue ${i}`)
            let send = async() => true
            assert.equal((await al.round([{ key: 'k' }], { now: t0 + 599999, send })).reason, 'retry-wait', `節流 ${i}`)
            assert.equal((await al.round([{ key: 'k' }], { now: t0 + 600000, send })).reason, 'sent', `屆滿 ${i}`)
            let rs = [600000, 600001].map((dt) => judgeStale([{ time: iso(new Date(t0)), timeMs: v }], { staleMin: 10, now: t0 + dt })[0].stale)
            assert.deepEqual(rs, [false, true], `judgeStale ${i}`)
        }
    })

    it('毫秒欄與字串不一致者以毫秒欄為準(含0與負值); judgeStale給getTime者以其回傳為準', async function() {
        for (let ms of [t0, 0, -86400000]) {
            let it = { time: '2000-01-01T00:00:00Z', timeMs: ms }
            let at = (dt, opt = {}) => judgeStale([it], { staleMin: 10, now: ms + dt, ...opt })[0].stale
            assert.deepEqual([at(600000), at(600001)], [false, true], `${ms}`)
        }
        let now = Date.parse('2000-01-01T00:05:00Z')
        assert.equal(judgeStale([{ time: '2000-01-01T00:00:00Z', timeMs: 0 }], { staleMin: 10, now, getTime: (v) => v.time })[0].stale, false)
        let fp = `${T}/prefer/al.json`
        fs.mkdirSync(path.dirname(fp), { recursive: true })
        fs.writeFileSync(fp, JSON.stringify({ lastRunAt: '2000-01-01T00:00:00Z', lastRunMs: t0, lastFailAt: '2000-01-01T00:00:00Z', lastFailMs: t0 }))
        let al = WSysstateAlarm(fp)
        assert.equal(al.isDue(60000, t0 + 1000), false)
        assert.equal((await al.round([{ key: 'k' }], { now: t0 + 1000, send: async() => true })).reason, 'retry-wait')
    })

})
