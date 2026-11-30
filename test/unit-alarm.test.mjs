//WSysstateAlarm(告警事項之狀態機): 去重、恢復(連續n次不成立)、靜默移除、寄送合併、失敗後之重試節流、寄送前先記失敗、無法寄送時保留、憑證遮罩、輸入之檢測(規則帳本R-SS-05、R-SS-07、R-SS-08)
//資料夾一律於test/_tmp/alarm, 測完刪除
import fs from 'fs'
import path from 'path'
import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'

let T = path.resolve('./test/_tmp/alarm')
let t0 = Date.parse('2026-11-29T04:00:00Z')
let min = (m) => t0 + m * 60000
let iso = (d) => d.toISOString()

//mk, 建立一組情境: send記錄每次呼叫, 回傳值依rets依序取(用完回true; Error則拋出)
let mk = (name, rets = [], opt = {}) => {
    let calls = []
    let al = WSysstateAlarm(`${T}/${name}/state.json`, { formatTime: iso, ...opt })
    let send = async(p) => {
        calls.push(JSON.parse(JSON.stringify(p)))
        let r = rets.length > 0 ? rets.shift() : true
        if (r instanceof Error) {
            throw r
        }
        return r
    }
    let raw = () => fs.readFileSync(al.fp)
    return { al, calls, send, raw, run: (m, issues, ropt = {}) => al.round(issues, { now: min(m), send, ...ropt }) }
}
let A = { key: 'fail:taskA', title: 'taskA 連續失敗 3 輪', detail: 'd-1' }
let B = { key: 'stale:taskB', title: 'taskB 逾時' }

//revoked, 已撤銷之Proxy
let revoked = (o = {}) => {
    let p = Proxy.revocable(o, {})
    p.revoke()
    return p.proxy
}

describe('WSysstateAlarm 告警事項之狀態機', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    it('同一事項只通知一次; 連續2次不成立才通知恢復, 恢復理由由resolveReason決定; 之後不再通知', async function() {
        let c = mk('dedupe')
        let r1 = await c.run(0, [A])
        assert.deepStrictEqual([r1.sent, r1.reason, c.calls.length], [true, 'sent', 1])
        assert.deepStrictEqual(c.calls[0].toNotify.map((v) => [v.key, v.title, v.detail, v.since]), [['fail:taskA', 'taskA 連續失敗 3 輪', 'd-1', iso(new Date(t0))]])
        //R-SS-05: 已通知者不重複通知; 成立期間更新欄位
        assert.deepStrictEqual((await c.run(1, [{ ...A, detail: 'd-2' }])).reason, 'nothing')
        assert.strictEqual(c.al.read().active['fail:taskA'].detail, 'd-2', '成立期間更新欄位')
        assert.strictEqual((await c.run(2, [])).reason, 'nothing')
        assert.strictEqual(c.al.read().active['fail:taskA'].nMiss, 1)
        let r4 = await c.run(3, [], { resolveReason: (k, a) => `ok:${k}:${a.detail}` })
        assert.deepStrictEqual([r4.sent, c.calls.length], [true, 2])
        assert.deepStrictEqual(c.calls[1], { toNotify: [], recovers: [{ key: 'fail:taskA', title: 'taskA 連續失敗 3 輪', reason: 'ok:fail:taskA:d-2', at: iso(new Date(min(3))) }] })
        assert.deepStrictEqual(c.al.read().active, {})
        assert.strictEqual((await c.run(4, [])).reason, 'nothing')
        assert.strictEqual(c.calls.length, 2)
    })

    it('不成立1次後又成立: 不通知恢復亦不重複通知; nMissRecover可調; resolveReason回空字串或拋錯時理由為recovered', async function() {
        let c = mk('flap')
        await c.run(0, [A])
        await c.run(1, [])
        await c.run(2, [A])
        await c.run(3, [A])
        assert.strictEqual(c.calls.length, 1)
        let d = mk('miss1', [], { nMissRecover: 1 })
        await d.run(0, [A, B])
        await d.run(1, [], {
            resolveReason: (k) => {
                if (k === A.key) {
                    return ''
                }
                throw new Error('x')
            }
        })
        assert.strictEqual(d.calls.length, 2, 'nMissRecover為1時不成立1次即恢復')
        assert.deepStrictEqual(d.calls[1].recovers.map((v) => v.reason), ['recovered', 'recovered'])
    })

    it('寄送失敗(回非true或拋錯)不標記已通知; retryMs內不重試, 之後重試; 成功即清除失敗時間, 其後之事項立即寄送', async function() {
        let c = mk('retry', [false, new Error('smtp-77')], { retryMs: 600000 })
        let r1 = await c.run(0, [A])
        assert.deepStrictEqual([r1.sent, r1.reason], [false, 'send-failed'])
        assert.strictEqual(c.al.read().active['fail:taskA'].notifiedAt, '')
        assert.strictEqual((await c.run(9, [A])).reason, 'retry-wait')
        let r3 = await c.run(10, [A])
        assert.deepStrictEqual([r3.reason, r3.err, c.calls.length], ['send-failed', 'smtp-77', 2])
        let r4 = await c.run(20, [A])
        assert.deepStrictEqual([r4.sent, c.calls.length, c.al.read().lastFailAt], [true, 3, ''])
        let r5 = await c.run(21, [A, B])
        assert.deepStrictEqual([r5.sent, c.calls.length], [true, 4])
        assert.deepStrictEqual(c.calls[3].toNotify.map((v) => v.key), ['stale:taskB'])
    })

    it('寄送前已寫入失敗時間: send卡住而被中止時, 下一輪依失敗時間節流', async function() {
        let c = mk('pre')
        let seen = null
        await c.al.round([A], {
            now: min(0),
            send: async() => {
                seen = JSON.parse(fs.readFileSync(c.al.fp, 'utf8'))
                return true
            },
        })
        assert.deepStrictEqual([seen.lastFailAt, seen.lastTryAt], [iso(new Date(t0)), iso(new Date(t0))])
        assert.strictEqual(c.al.read().lastFailAt, '')
        //模擬卡住: 寄送前之狀態留存(lastFailAt已寫)後程序被結束, 下一輪不重試
        let d = mk('hang')
        let seenHang = null
        let pHang = d.al.round([A], {
            now: min(0),
            send: () => {
                seenHang = JSON.parse(fs.readFileSync(d.al.fp, 'utf8'))
                return new Promise(() => {})
            },
        })
        assert.ok(pHang instanceof Promise)
        //round於第一個await(即await send)之前同步執行, 故round回傳時send已被呼叫且其前之寫入已完成
        assert.ok(seenHang !== null, 'send已被呼叫')
        assert.strictEqual(seenHang.lastFailAt, iso(new Date(t0)))
        assert.strictEqual((await d.run(1, [A])).reason, 'retry-wait')
    })

    it('無法寄送(send為null或非函數)時事項保留待通知; 告警前即不成立者靜默移除; 新增與恢復合併', async function() {
        let c = mk('nosend')
        assert.strictEqual((await c.al.round([A], { now: min(0), send: null })).reason, 'no-sender')
        assert.strictEqual((await c.al.round([A], { now: min(0), send: 'x' })).reason, 'no-sender', 'send非函數視為未給(K3)')
        await c.al.round([], { now: min(1), send: null })
        await c.al.round([], { now: min(2), send: null })
        let r = await c.run(3, [])
        assert.deepStrictEqual([r.reason, c.calls.length, c.al.read().pendingRecover], ['nothing', 0, []])

        let m = mk('merge')
        await m.run(0, [A])
        await m.run(1, [])
        let r2 = await m.run(2, [B])
        assert.deepStrictEqual([r2.toNotify.map((v) => v.key), r2.recovers.map((v) => [v.key, v.reason])], [['stale:taskB'], [['fail:taskA', 'recovered']]])
        assert.strictEqual(m.calls.length, 2)
    })

    it('isDue依前次評估時間(非預期之參數改用預設); 同key取最後一筆; 狀態檔損毀自空起算', async function() {
        let c = mk('due')
        assert.strictEqual(c.al.isDue(60000, min(0)), true)
        await c.run(0, [{ key: 'k1', title: 't-a' }, { key: 'k1', title: 't-b' }])
        assert.deepStrictEqual(Object.keys(c.al.read().active), ['k1'])
        assert.strictEqual(c.calls[0].toNotify[0].title, 't-b')
        assert.strictEqual(c.al.isDue(60000, min(0) + 59000), false)
        assert.strictEqual(c.al.isDue('60000', min(1)), true, '數字字串轉換後使用')
        assert.strictEqual(c.al.isDue(-5, min(0) + 1), true, 'minMs非預期改用預設0')
        assert.strictEqual(c.al.isDue(120000, new Date(min(1))), false, 'now可為Date')
        assert.strictEqual(c.al.isDue(revoked(), min(0) + 1), true, '不可讀之minMs改用預設0, 不拋錯')
        assert.strictEqual(c.al.isDue(120000, revoked()), true, '不可讀之now改用opt.now(目前時間), 不拋錯')
        fs.writeFileSync(c.al.fp, '{bad')
        assert.strictEqual(c.al.isDue(60000, min(0)), true)
        let r = await c.run(2, [A])
        assert.strictEqual(r.sent, true)
    })

    it('round之issues為必須參數: 非陣列或任一事項無效即reject且狀態檔不變; 漏傳issues不會誤報已恢復', async function() {
        let c = mk('k2')
        await c.run(0, [A])
        assert.strictEqual(c.calls.length, 1)
        let raw = c.raw()
        for (let v of [undefined, null, 'x', 5, {}, revoked([])]) {
            //R-SS-08: issues無效 → reject, 不讀寫狀態檔
            await assert.rejects(() => c.run(1, v), /^Error: invalid issues: must be an array$/)
        }
        for (let [v, i] of [[[A, null], 1], [[{ title: 'no-key' }], 0], [[A, { key: '' }], 1], [[A, { key: 5 }], 1], [[revoked()], 0], [['k'], 0]]) {
            await assert.rejects(() => c.run(1, v), new RegExp(`^Error: invalid issues\\[${i}\\]: must be an object with a non-empty string key$`))
        }
        assert.ok(c.raw().equals(raw), '狀態檔位元組不變')
        //原型之誤報情境: 寄出後連兩輪round(undefined), 該事項不得被判恢復
        await assert.rejects(() => c.run(2, undefined))
        await assert.rejects(() => c.run(3, undefined))
        assert.strictEqual(c.calls.length, 1, '未寄出恢復')
        assert.strictEqual(c.al.read().active[A.key].nMiss, 0)
        assert.strictEqual((await c.run(4, [A])).reason, 'nothing', '事項仍在且已通知')
    })

    it('opt本身非一般物件即無效(V4): 工廠同步拋錯、round之opt reject; fpState無效拋錯; opt各鍵非預期改用預設(K3)', async function() {
        for (let v of [undefined, '', null, 5, {}, 'a\0b', revoked()]) {
            assert.throws(() => WSysstateAlarm(v), /^Error: invalid fpState: must (be a non-empty string|not contain a NUL character)$/)
        }
        for (let v of [5, 'x', ['a'], new Date(), revoked()]) {
            assert.throws(() => WSysstateAlarm(`${T}/v4/state.json`, v), /^Error: invalid opt: must be an object$/)
        }
        let c = mk('v4r')
        await c.run(0, [A])
        let raw = c.raw()
        for (let v of [5, 'x', ['a'], revoked()]) {
            await assert.rejects(() => c.al.round([A], v), /^Error: invalid opt: must be an object$/)
        }
        assert.ok(c.raw().equals(raw), '狀態檔不變')
        assert.strictEqual(c.calls.length, 1)
        //各鍵非預期: nMissRecover、retryMs、nRecoverKeep改用預設; round之now非時間值改用opt.now
        getOptReader.resetWarned()
        let logs = []
        let d = mk('k3', [false], { nMissRecover: 0, retryMs: 'x', nRecoverKeep: -1, now: () => min(50), debug: true, funLog: (m) => logs.push(m) })
        let r1 = await d.al.round([A], { now: 'bad', send: d.send })
        assert.strictEqual(r1.reason, 'send-failed')
        assert.strictEqual(d.al.read().lastFailAt, iso(new Date(min(50))), 'round之now非預期改用opt.now')
        //retryMs預設10分: 9分後仍節流
        assert.strictEqual((await d.al.round([A], { now: min(59), send: d.send })).reason, 'retry-wait')
        //nMissRecover預設2: 不成立1次不恢復
        await d.al.round([], { now: min(61), send: d.send })
        assert.strictEqual(d.al.read().active[A.key].nMiss, 1)
        assert.deepStrictEqual(logs.map((m) => m.replace(/:.*/, '')), ['nMissRecover', 'retryMs', 'nRecoverKeep'].map((k) => `[w-sysstate WSysstateAlarm] invalid opt.${k}`))
    })

    it('憑證遮罩(D3): 事項之字串欄位(key除外)、恢復理由、round回傳之err遮憑證後才保存與回傳', async function() {
        let c = mk('mask', [new Error('smtp login smtp://mu:Mp7secret@mail.h failed')])
        let it = { key: 'fail:jobM', title: 'jobM: connect postgres://u1:Pt1secret@db/a', detail: 'token=Tk1secret', n: 3 }
        let r1 = await c.run(0, [it])
        //R-SS-07: round回傳之err已遮
        assert.strictEqual(r1.err, 'smtp login smtp://***@mail.h failed')
        assert.deepStrictEqual([r1.toNotify[0].title, r1.toNotify[0].detail, r1.toNotify[0].n], ['jobM: connect postgres://***@db/a', 'token=***', 3])
        let raw = c.raw().toString('utf8')
        assert.ok(!raw.includes('Pt1secret') && !raw.includes('Tk1secret'), '狀態檔不含密碼')
        assert.ok(raw.includes('fail:jobM'), 'key原樣')
        await c.run(20, [it])
        await c.run(21, [])
        let r4 = await c.run(22, [], { resolveReason: () => 'ok via ftp://ru:Rr1secret@h3' })
        assert.strictEqual(r4.recovers[0].reason, 'ok via ftp://***@h3')
        assert.strictEqual(c.calls[2].recovers[0].title, 'jobM: connect postgres://***@db/a')
        assert.ok(!c.raw().toString('utf8').includes('secret'), '狀態檔不含任何密碼')
    })

})
