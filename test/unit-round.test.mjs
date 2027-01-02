//告警round之重疊呼叫與資料隔離(規則帳本R-SS-05): 同一行程內對同一狀態檔依序執行, 引數於呼叫當下取定, 交給send者為複本, 無title之事項不帶此鍵
//資料夾一律於test/_tmp/round, 測完刪除; 時序以閘門控制, 不用固定等待
import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import { mock } from 'node:test'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'
import WSysstateAlarmCore from '../src/WSysstateAlarmCore.mjs'
import { collectUnhandled } from './tools/unhandled.mjs'

let T = path.resolve('./test/_tmp/round')
let t0 = Date.parse('2026-11-29T04:00:00Z')
let iso = (d) => d.toISOString()

//gate, 閘門: pm於open(v)時resolve
let gate = () => {
    let open
    let pm = new Promise((resolve) => {
        open = resolve
    })
    return { pm, open }
}

//turn, 讓出事件迴圈數次, 使已可執行者執行完(只用於「尚未發生」之斷言)
let turn = async() => {
    for (let i = 0; i < 5; i++) {
        await new Promise((resolve) => setImmediate(resolve))
    }
}

describe('告警round之重疊呼叫與資料隔離', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    it('同一檔重疊之兩輪依呼叫順序執行: 前一輪寄送中時後一輪不開始, 其後以前一輪之結果為準(不重複通知、不遺失)', async function() {
        let al = WSysstateAlarm(`${T}/two/state.json`, { formatTime: iso })
        let g = gate()
        let sent = []
        let send = (name, pm) => async({ toNotify }) => {
            sent.push([name, toNotify.map((v) => v.key)])
            await pm
            return true
        }
        let p1 = al.round([{ key: 'A' }, { key: 'B' }], { now: t0, send: send('r1', g.pm) })
        let p2 = al.round([{ key: 'A' }, { key: 'C' }], { now: t0 + 1000, send: send('r2') })
        await turn()
        assert.deepEqual(sent, [['r1', ['A', 'B']]])
        g.open()
        let [r1, r2] = await Promise.all([p1, p2])
        assert.deepEqual(sent, [['r1', ['A', 'B']], ['r2', ['C']]])
        assert.deepEqual([r1.reason, r2.reason, r2.nActive], ['sent', 'sent', 3])
        let act = al.read().active
        assert.deepEqual(Object.keys(act).map((k) => [k, act[k].notifiedAt, act[k].nMiss]), [['A', iso(new Date(t0)), 0], ['B', iso(new Date(t0)), 1], ['C', iso(new Date(t0 + 1000)), 0]])
    })

    it('不同實例以不同寫法(相對路徑、多餘之.與..、Windows之大小寫)指同一檔者亦依序; 狀態檔先存在或不存在皆同', async function() {
        let fp = `${T}/Alias/state.json`
        let fps = [fp, path.relative(process.cwd(), fp), `${T}/Alias/../Alias/./state.json`]
        if (process.platform === 'win32') {
            fps.push(`${T}/ALIAS/STATE.json`)
        }
        for (let [bExist, bRev] of [[false, false], [true, false], [false, true], [true, true]]) { //bRev: 由最後一種寫法先呼叫(Windows為大小寫不同者, 檔案由其建立)
            let ns = bRev ? [...fps].reverse() : fps
            fs.rmSync(path.dirname(fp), { recursive: true, force: true })
            if (bExist) {
                fs.mkdirSync(path.dirname(fp), { recursive: true })
                fs.writeFileSync(fp, '{}')
            }
            let n = 0
            let send = async() => {
                n++
                await turn()
                return true
            }
            let rs = await Promise.all(ns.map((v) => WSysstateAlarm(v).round([{ key: 'A' }], { now: t0, send })))
            assert.deepEqual([n, rs.map((r) => r.reason)], [1, ['sent', ...ns.slice(1).map(() => 'nothing')]], `狀態檔先存在: ${bExist}, 倒序: ${bRev}`)
        }
    })

    it('寄送期間狀態檔被外部移除, 其後以只差大小寫(含位於字尾之希臘字母Σ)之寫法再呼叫者, 於Windows仍為同一檔而依序', async function() {
        if (process.platform !== 'win32') {
            this.skip()
        }
        for (let ns of [['State.json', 'STATE.json'], ['ασ_x.json', 'ΑΣ_x.json'], ['ΑΣ', 'ασ']]) { //狀態檔不存在時取不到磁碟上之寫法, 只能以所給之寫法比對
            let g = gate()
            let n = 0
            let send = (pm) => async() => {
                n++
                await pm
                return true
            }
            let p1 = WSysstateAlarm(`${T}/gone/${ns[0]}`).round([{ key: 'A' }], { now: t0, send: send(g.pm) })
            fs.unlinkSync(`${T}/gone/${ns[0]}`)
            let p2 = WSysstateAlarm(`${T}/gone/${ns[1]}`).round([{ key: 'A' }], { now: t0, send: send() })
            await turn()
            g.open()
            let rs = await Promise.all([p1, p2])
            assert.deepEqual([n, rs.map((r) => r.reason)], [1, ['sent', 'nothing']], ns[0])
        }
    })

    it('不同狀態檔互不等待', async function() {
        let g = gate()
        let p1 = WSysstateAlarm(`${T}/sep/a.json`).round([{ key: 'A' }], { now: t0, send: () => g.pm })
        let r2 = await WSysstateAlarm(`${T}/sep/b.json`).round([{ key: 'A' }], { now: t0, send: async() => true })
        assert.equal(r2.reason, 'sent')
        g.open(true)
        assert.equal((await p1).reason, 'sent')
    })

    it('前一輪失敗(send拋錯、狀態無法寫入而reject)不影響後一輪; 各輪只得自己之結果, 無未處理之rejection', async function() {
        let al = WSysstateAlarm(`${T}/fail/state.json`, { retryMs: 0 })
        let rs = null
        let got = await collectUnhandled(async() => {
            rs = await Promise.allSettled([
                al.round([{ key: 'A' }], { now: t0, send: () => Promise.reject(new Error('smtp-1')) }),
                al.round([{ key: 'A', v: 5n }], { now: t0, send: async() => true }), //BigInt不能寫入json
                al.round([{ key: 'A' }], { now: t0, send: async() => true }),
            ])
        })
        assert.deepEqual(got, [])
        assert.deepEqual(rs.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled'])
        assert.deepEqual([rs[0].value.err, rs[2].value.reason], ['smtp-1', 'sent'])
        assert.ok(rs[1].reason instanceof TypeError)
    })

    it('多輪排隊依序執行; 全部結束後不留排隊紀錄: 再呼叫者於呼叫當下即寫入(無寄送時)', async function() {
        let al = WSysstateAlarm(`${T}/many/state.json`, { retryMs: 0 })
        let order = []
        let ps = []
        for (let i = 0; i < 6; i++) {
            ps.push(al.round([{ key: `k${i}` }], {
                now: t0 + i,
                send: async({ toNotify }) => {
                    order.push(toNotify.map((v) => v.key).join())
                    await turn()
                    return true
                },
            }))
        }
        await Promise.all(ps)
        assert.deepEqual(order, ['k0', 'k1', 'k2', 'k3', 'k4', 'k5'])
        for (let i = 0; i < 2; i++) {
            let p = al.round([{ key: 'k5' }], { now: t0 + 100 + i })
            assert.equal(al.read().lastRunMs, t0 + 100 + i, '尚未await即已寫入')
            await p
        }
    })

    it('前一輪已結束而後一輪仍在寄送時, 再呼叫者仍排在其後, 不提早開始', async function() {
        let al = WSysstateAlarm(`${T}/late/state.json`, { retryMs: 0 })
        let order = []
        let gs = [0, 1, 2, 3].map(() => gate())
        let call = (i) => al.round([{ key: `k${i}` }], {
            now: t0 + i,
            send: async() => {
                order.push(`start${i}`)
                await gs[i].pm
                order.push(`end${i}`)
                return true
            },
        })
        let ps = [call(0), call(1)]
        let exp = ['start0']
        for (let i = 0; i < 2; i++) {
            gs[i].open()
            await ps[i]
            ps.push(call(i + 2)) //此時第i+1輪已開始而未結束
            await turn()
            exp.push(`end${i}`, `start${i + 1}`)
            assert.deepEqual(order, exp)
        }
        gs[2].open()
        gs[3].open()
        await Promise.all(ps)
        assert.deepEqual(order, [...exp, 'end2', 'start3', 'end3'])
    })

    for (let where of ['send', 'resolveReason']) {

        it(`於${where}內不等待地再呼叫同一檔之round: 該輪排在本輪之後, 兩輪之結果皆保留, lastRunMs不倒退`, async function() {
            let al = WSysstateAlarm(`${T}/inner-${where}/state.json`, { formatTime: iso, nMissRecover: 1, retryMs: 0 })
            await al.round([{ key: 'R' }], { now: t0, send: async() => true }) //R已通知, 於本輪不成立而恢復
            let keys = (vs) => vs.map((v) => v.key)
            let g = gate()
            let order = []
            let p2 = null
            let callInner = () => {
                order.push('呼叫後一輪')
                p2 = al.round([{ key: 'A' }, { key: 'B' }], {
                    now: t0 + 2000,
                    send: async() => {
                        order.push('後一輪寄送')
                        return true
                    },
                })
                return g.pm
            }
            let p1 = al.round([{ key: 'A' }], {
                now: t0 + 1000,
                send: where === 'send' ? callInner : async() => true,
                resolveReason: where === 'send' ? () => 'why' : callInner,
            })
            await turn()
            assert.deepEqual(order, ['呼叫後一輪'], '本輪未結束時後一輪不開始')
            g.open(where === 'send' ? true : 'why')
            let [r1, r2] = await Promise.all([p1, p2])
            assert.deepEqual(order, ['呼叫後一輪', '後一輪寄送'])
            assert.deepEqual([r1.reason, keys(r1.toNotify), r1.recovers.map((v) => [v.key, v.reason])], ['sent', ['A'], [['R', 'why']]])
            assert.deepEqual([r2.reason, keys(r2.toNotify), keys(r2.recovers), r2.nActive], ['sent', ['B'], [], 2])
            let o = al.read()
            assert.deepEqual(Object.keys(o.active).map((k) => [k, o.active[k].notifiedAt]), [['A', iso(new Date(t0 + 1000))], ['B', iso(new Date(t0 + 2000))]])
            assert.deepEqual([o.pendingRecover, o.lastRunMs], [[], t0 + 2000])
        })

    }

    it('於send內再呼叫同一檔之round, 而本輪其後寫檔失敗: 只有本輪reject, 後一輪與再其後者照常執行, 無未處理之rejection', async function() {
        let bFail = false
        let f = {
            ...fs,
            writeFileSync: (fp, c, ...rest) => {
                if (bFail && String(c).includes(`"lastRunMs": ${t0},`)) {
                    throw Object.assign(new Error('no space'), { code: 'ENOSPC' })
                }
                return fs.writeFileSync(fp, c, ...rest)
            },
        }
        let al = WSysstateAlarmCore(`${T}/inner-fail/state.json`, { retries: 0, retryMs: 0 }, f)
        let issues = [{ key: 'A' }, { key: 'B' }]
        let g = gate()
        let rs = null
        let got = await collectUnhandled(async() => {
            let p2 = null
            let p1 = al.round([{ key: 'A' }], {
                now: t0,
                send: async() => {
                    bFail = true
                    p2 = al.round(issues, { now: t0 + 1000, send: () => g.pm })
                    return true
                },
            })
            p1.catch(() => {}) //p1於下方turn期間即reject, 先由本案接住, 使收集到者只會是套件內部漏接者
            let p3 = al.round(issues, { now: t0 + 2000 })
            await turn() //本輪已失敗, 後一輪仍在寄送
            g.open(true)
            rs = await Promise.allSettled([p1, p2, p3])
        })
        assert.deepEqual(got, [])
        assert.equal(rs[0].reason?.code, 'ENOSPC')
        assert.deepEqual(rs.map((r) => r.value?.reason), [undefined, 'sent', 'nothing'])
        assert.deepEqual([Object.keys(al.read().active), al.read().lastRunMs], [['A', 'B'], t0 + 2000])
    })

    it('各輪結束後不留該檔之排隊紀錄(不隨檔案數累積)', async function() {
        let mark = 'round-no-leak'
        let has = (k) => typeof k === 'string' && k.toLowerCase().includes(mark)
        let maps = new Set()
        let setOri = Map.prototype.set
        let mk = mock.method(Map.prototype, 'set', function(k, v) {
            if (has(k)) {
                maps.add(this)
            }
            return setOri.call(this, k, v)
        })
        let left = () => [...maps].flatMap((m) => [...m.keys()].filter(has))
        let nMid = 0
        try {
            let ps = []
            for (let i = 0; i < 3; i++) {
                let al = WSysstateAlarm(`${T}/${mark}-${i}/state.json`)
                ps.push(al.round([], { now: t0 }), al.round([], { now: t0 + 1 }))
            }
            nMid = new Set(left()).size
            await Promise.all(ps)
        }
        finally {
            mk.mock.restore()
        }
        assert.equal(nMid, 3, '鑑別前提: 執行中各檔皆有紀錄')
        assert.deepEqual(left(), [])
    })

    it('狀態檔之實體位置無法取得者(循環之資料夾連結): 以讀寫檔本身之錯誤reject, 重疊之兩輪皆然', async function() {
        fs.mkdirSync(`${T}/loop`, { recursive: true })
        let [a, b] = [`${T}/loop/a`, `${T}/loop/b`]
        fs.symlinkSync(b, a, 'junction')
        fs.symlinkSync(a, b, 'junction')
        try {
            let al = WSysstateAlarm(`${a}/state.json`, { retries: 0 })
            let rs = await Promise.allSettled([al.round([{ key: 'A' }], { now: t0 }), al.round([{ key: 'A' }], { now: t0 })])
            assert.deepEqual(rs.map((r) => r.status), ['rejected', 'rejected'])
            for (let r of rs) {
                assert.ok(['ELOOP', 'ENOENT', 'UNKNOWN', 'EPERM', 'EINVAL'].includes(r.reason.code), String(r.reason.code))
            }
        }
        finally {
            fs.unlinkSync(a)
            fs.unlinkSync(b)
        }
    })

    it('排隊等待期間改寫傳入之issues(陣列、事項、巢狀欄位)、round之opt與其now(Date)不影響該輪', async function() {
        let al = WSysstateAlarm(`${T}/snap/state.json`, { formatTime: iso, retryMs: 0 })
        let g = gate()
        let p1 = al.round([], { now: t0 })
        let p2 = al.round([{ key: 'Z' }], { now: t0, send: () => g.pm })
        let got = []
        let issues = [{ key: 'A', title: 't-a', detail: { n: [1], d: new Date(t0) } }, { key: 'Z' }]
        let now = new Date(t0 + 5000)
        let ropt = {
            now,
            send: async(p) => {
                got.push(p)
                return true
            },
        }
        let p3 = al.round(issues, ropt)
        issues[0].title = 'changed'
        issues[0].detail.n.push(2)
        issues[0].detail.d.setTime(0)
        issues.length = 1
        now.setTime(0)
        ropt.send = null
        g.open(true)
        await Promise.all([p1, p2, p3])
        assert.equal(got.length, 1)
        assert.deepEqual(got[0].toNotify, [{ key: 'A', title: 't-a', detail: { n: [1], d: new Date(t0) }, since: iso(new Date(t0 + 5000)), notifiedAt: '', nMiss: 0 }])
        let o = al.read()
        assert.deepEqual([o.active.A.detail, o.active.Z.nMiss, o.lastRunMs], [{ n: [1], d: iso(new Date(t0)) }, 0, t0 + 5000])
    })

    it('send內改寫收到之toNotify與recovers(含巢狀欄位)不影響標記已通知、狀態檔與回傳值', async function() {
        let al = WSysstateAlarm(`${T}/mutsend/state.json`, { formatTime: iso, nMissRecover: 1, retryMs: 0 })
        await al.round([{ key: 'R', detail: { a: 1 } }], { now: t0, send: async() => true })
        let ret = false
        let send = async(p) => {
            p.toNotify[0].key = 'other'
            p.toNotify[0].detail.a = 99
            p.toNotify.length = 0
            p.recovers[0].reason = 'x'
            p.recovers[0].detail.a = 99
            p.recovers.length = 0
            return ret
        }
        for (ret of [false, true]) {
            let r = await al.round([{ key: 'A', detail: { a: 1 } }], { now: t0 + 1000, send })
            assert.equal(r.reason, ret ? 'sent' : 'send-failed')
            assert.deepEqual([r.toNotify.map((v) => [v.key, v.detail]), r.recovers.map((v) => [v.key, v.reason, v.detail])], [[['A', { a: 1 }]], [['R', 'recovered', { a: 1 }]]])
            let o = al.read()
            assert.deepEqual([Object.keys(o.active), o.active.A.detail, o.active.A.notifiedAt, o.pendingRecover.map((v) => v.key)], [['A'], { a: 1 }, ret ? iso(new Date(t0 + 1000)) : '', ret ? [] : ['R']])
        }
    })

    it('沒有title之事項其恢復不帶title鍵(回傳值、交給send者、狀態檔一致); resolveReason補上title者帶出', async function() {
        let al = WSysstateAlarm(`${T}/notitle/state.json`, { nMissRecover: 1, retryMs: 0 })
        let seen = []
        let send = async({ recovers }) => {
            seen.push(recovers)
            return seen.length !== 2 //恢復之寄送失敗, 使其留在狀態檔
        }
        await al.round([{ key: 'a' }, { key: 'b' }, { key: 'c', title: '' }], { now: t0, send })
        let r = await al.round([], {
            now: t0,
            send,
            resolveReason: (key, item) => {
                if (key === 'b') {
                    item.title = 't-b'
                }
                return 'ok'
            },
        })
        for (let [name, vs] of [['回傳值', r.recovers], ['交給send者', seen[1]], ['狀態檔', al.read().pendingRecover]]) {
            assert.deepEqual(vs.map((v) => [v.key, Object.hasOwn(v, 'title'), v.title]), [['a', false, undefined], ['b', true, 't-b'], ['c', true, '']], name)
        }
    })

    it('事項帶名為toJSON之函數者不影響去重: 寄出後不再重寄, 其餘欄位照常保存; 巢狀物件自帶toJSON者依JSON標準', async function() {
        let al = WSysstateAlarm(`${T}/tojson/state.json`, { formatTime: iso })
        let n = 0
        let send = async() => {
            n++
            return true
        }
        let mkIss = () => [{ key: 'A', title: 't', toJSON: () => ({ hijacked: true }), o: { toJSON: () => 'nested' } }]
        let rs = []
        for (let i = 0; i < 3; i++) {
            rs.push((await al.round(mkIss(), { now: t0, send })).reason)
        }
        assert.deepEqual([rs, n], [['sent', 'nothing', 'nothing'], 1])
        assert.deepEqual(al.read().active, { A: { title: 't', o: 'nested', since: iso(new Date(t0)), notifiedAt: iso(new Date(t0)), nMiss: 0 } })
    })

    it('事項之名為toJSON而非函數之欄位照常保存; 其他函數欄位照樣交給send', async function() {
        let al = WSysstateAlarm(`${T}/tojson-str/state.json`)
        let got = null
        let f = () => 7
        await al.round([{ key: 'A', toJSON: 'text', f }], {
            now: t0,
            send: async({ toNotify }) => {
                got = toNotify[0]
                return true
            },
        })
        assert.deepEqual([got.toJSON, got.f === f], ['text', true])
        assert.equal(al.read().active.A.toJSON, 'text')
    })

    it('事項欄位為類別實例(含私有欄位與toJSON)者原樣交給send並依其toJSON寫入; 循環與BigInt使round reject而不更動原檔', async function() {
        class Money {
            #v = 0

            constructor(v) {
                this.#v = v
            }

            toJSON() {
                return `$${this.#v}`
            }
        }
        let al = WSysstateAlarm(`${T}/inst/state.json`)
        let got = null
        let send = async({ toNotify }) => {
            got = toNotify[0].amt
            return true
        }
        let amt = new Money(7)
        await al.round([{ key: 'A', amt }], { now: t0, send })
        assert.equal(got === amt, true)
        assert.equal(al.read().active.A.amt, '$7')
        let raw = fs.readFileSync(al.fp)
        let circ = {}
        circ.self = circ
        for (let v of [circ, 5n]) {
            await assert.rejects(al.round([{ key: 'A', v }], { now: t0, send }), TypeError)
        }
        assert.ok(fs.readFileSync(al.fp).equals(raw))
    })

})
