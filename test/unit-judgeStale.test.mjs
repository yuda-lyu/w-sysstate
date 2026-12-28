//judgeStale(逾時判定): 門檻、群組以最新時間判定、界線、不判之項、時間無效、輸入之檢測(規則帳本R-SS-04、R-SS-08)
import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import judgeStale from '../src/judgeStale.mjs'

let now = Date.parse('2026-11-29T04:00:00Z')
let ago = (sec) => new Date(now - sec * 1000).toISOString()

describe('judgeStale 逾時判定', function() {

    it('門檻函數依項目給值; 超過才逾時(恰等於不算); null或非正數不判; 不改動輸入', function() {
        let items = [
            { id: 'a1', mod: 'm-two', time: ago(360) },
            { id: 'b2', mod: 'm-two', time: ago(361) },
            { id: 'c3', mod: 'm-none', time: ago(99999) },
            { id: 'd4', mod: 'm-zero', time: ago(99999) },
            { id: 'e5', mod: 'm-str', time: ago(301) },
        ]
        let kp = { 'm-two': 6, 'm-none': null, 'm-zero': 0, 'm-str': '5' }
        let rs = judgeStale(items, { staleMin: (it) => kp[it.mod], now })
        //R-SS-04: 恰等於門檻(360秒=6分)不算, 超過1秒才算; 門檻函數回數字字串轉換後使用
        assert.deepStrictEqual(rs.map((r) => [r.id, r.staleMin, r.stale]), [['a1', 6, false], ['b2', 6, true], ['c3', null, false], ['d4', null, false], ['e5', 5, true]])
        assert.strictEqual(items[0].stale, undefined, '不改動輸入')
    })

    it('同一群組以群組內最新之時間判定, 結果相同; 未給群組者逐項判定', function() {
        let items = [
            { id: 's1', g: 'plot', time: ago(20 * 60) },
            { id: 's2', g: 'plot', time: ago(3 * 60) },
            { id: 'q1', g: 'old', time: ago(16 * 60) },
            { id: 'q2', g: 'old', time: ago(40 * 60) },
        ]
        let rs = judgeStale(items, { staleMin: 15, getGroup: (it) => it.g, now: new Date(now) })
        assert.deepStrictEqual(rs.map((r) => r.stale), [false, false, true, true])
        let rs2 = judgeStale(items, { staleMin: '15', now: () => now })
        assert.deepStrictEqual(rs2.map((r) => r.stale), [true, false, true, true])
    })

    it('群組名與物件原型屬性同名(__proto__、constructor、toString)者照常以群組內最新時間判定', function() {
        for (let g of ['__proto__', 'constructor', 'toString']) {
            //R-SS-11: 群組名為呼叫端給之任意字串; 以群組內最新(3分前)判定, 皆未逾時
            let rs = judgeStale([{ g, time: ago(20 * 60) }, { g, time: ago(3 * 60) }, { time: ago(20 * 60) }], { staleMin: 15, getGroup: (it) => it.g, now })
            assert.deepStrictEqual(rs.map((r) => r.stale), [false, false, true], g)
        }
    })

    it('時間無效或群組內無有效時間者不判; getTime可自訂; 非物件之項以value輸出; 未給門檻全部不判', function() {
        let rs = judgeStale([{ time: 'bad' }, { t: now - 3600000 }, null], { staleMin: 1, getTime: (it) => (it && it.t !== undefined ? it.t : it && it.time), now })
        assert.deepStrictEqual(rs.map((r) => r.stale), [false, true, false])
        assert.deepStrictEqual(rs[2], { value: null, staleMin: 1, stale: false })
        assert.deepStrictEqual(judgeStale([{ time: ago(1e6) }], {}).map((r) => r.stale), [false], '未給門檻全部不判')
        assert.deepStrictEqual(judgeStale([], { staleMin: 1 }), [], '空陣列回空陣列')
    })

    it('一般參數items非陣列即同步拋錯(K2、P4, 不回[]); opt非一般物件即拋錯(V4)', function() {
        let p = Proxy.revocable([], {})
        p.revoke()
        for (let v of [undefined, null, 'x', 5, {}, { length: 1, 0: { time: 1 } }, p.proxy]) {
            assert.throws(() => judgeStale(v, {}), /^Error: invalid items: must be an array$/)
        }
        let po = Proxy.revocable({}, {})
        po.revoke()
        for (let v of [5, 'x', [1], new Date(), po.proxy]) {
            assert.throws(() => judgeStale([], v), /^Error: invalid opt: must be an object$/)
        }
        assert.deepStrictEqual(judgeStale([{ time: ago(10) }], null).map((r) => r.stale), [false], 'opt為null視為未給')
    })

    it('opt各鍵非預期者改用預設(K3): now非時間值用目前時間, staleMin非函數非正數為不判; now為函數而回傳無效即拋錯; debug警告不含值', function() {
        getOptReader.resetWarned()
        let logs = []
        //now為'bad'(非預期): 改用目前時間判定, 不拋錯
        let rs = judgeStale([{ time: new Date(Date.now() - 3600000).toISOString() }], { staleMin: 30, now: 'bad', debug: true, funLog: (m) => logs.push(m) })
        assert.deepStrictEqual(rs.map((r) => r.stale), [true])
        let rs2 = judgeStale([{ time: ago(1e6) }], { staleMin: -5, getGroup: 'x', getTime: 5, now, debug: true, funLog: (m) => logs.push(m) })
        assert.deepStrictEqual(rs2.map((r) => [r.staleMin, r.stale]), [[null, false]])
        assert.deepStrictEqual(logs.map((m) => m.replace(/:.*/, '')), ['now', 'staleMin', 'getGroup', 'getTime'].map((k) => `[w-sysstate judgeStale] invalid opt.${k}`))
        assert.ok(logs.every((m) => !m.includes('bad')), '警告不含傳入之值')
        assert.strictEqual(logs[3], '[w-sysstate judgeStale] invalid opt.getTime: must be a function, using default item.timeMs or item.time')
        assert.throws(() => judgeStale([], { now: () => 'bad' }), /^Error: invalid opt\.now: must return a valid Date or milliseconds$/)
    })

    //R-SS-08(V4、O1): opt須為一般物件; 類別實例與Object.create(原型)非一般物件(修前: 各鍵靜默全取預設, staleMin失效而全部不判)
    class Cfg {
        constructor() {
            this.staleMin = 15
            this.now = now
        }
    }
    it('opt為類別實例或Object.create(原型)者即無效(非一般物件): 同步拋錯(修前: staleMin失效, 一般物件為逾時而類別實例為未逾時); 無原型之物件與帶偽標籤之一般物件仍有效', function() {
        let items = [{ time: ago(20 * 60) }]
        assert.deepStrictEqual(judgeStale(items, { staleMin: 15, now }).map((r) => r.stale), [true], '一般物件為逾時')
        for (let [i, v] of [new Cfg(), Object.create({ staleMin: 15, now }), Object.create(new Cfg())].entries()) {
            assert.throws(() => judgeStale(items, v), /^Error: invalid opt: must be an object$/, `case ${i}`)
        }
        assert.deepStrictEqual(judgeStale(items, Object.assign(Object.create(null), { staleMin: 15, now })).map((r) => r.stale), [true])
        assert.deepStrictEqual(judgeStale(items, { [Symbol.toStringTag]: 'Array', staleMin: 15, now }).map((r) => r.stale), [true])
    })

})
