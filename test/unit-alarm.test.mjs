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
        //R-SS-05: 恢復通知保留事項之欄位(since、notifiedAt與成立期間最後之detail)
        assert.deepStrictEqual(c.calls[1], { toNotify: [], recovers: [{ key: 'fail:taskA', title: 'taskA 連續失敗 3 輪', detail: 'd-2', since: iso(new Date(t0)), notifiedAt: iso(new Date(t0)), reason: 'ok:fail:taskA:d-2', at: iso(new Date(min(3))) }] })
        assert.deepStrictEqual(c.al.read().active, {})
        assert.strictEqual((await c.run(4, [])).reason, 'nothing')
        assert.strictEqual(c.calls.length, 2)
    })

    it('恢復通知保留事項之欄位(since、notifiedAt、成立期間最後之值與呼叫端自訂欄位), 不含nMiss; 事項自有之同名欄位以本套件之值為準; 寄送失敗時連同欄位存於狀態檔並原樣重寄', async function() {
        let c = mk('keep', [true, false])
        let X = { key: 'fail:taskX', title: 'taskX 連續失敗 3 輪', detail: 'e-1', kind: 'fail', n: 3, extra: { a: 1 }, seenAt: new Date(min(0)), reason: 'caller-reason', at: 'caller-at', since: 'caller-since', notifiedAt: 'caller-notifiedAt', nMiss: 99 }
        assert.strictEqual((await c.run(0, [X])).reason, 'sent')
        assert.strictEqual((await c.run(1, [{ ...X, detail: 'e-2', n: 4, seenAt: new Date(min(1)) }])).reason, 'nothing')
        await c.run(2, [])
        let r4 = await c.run(3, [])
        assert.strictEqual(r4.reason, 'send-failed')
        //R-SS-05: { key, ...事項之欄位, reason, at }; 欄位取狀態檔保存之JSON值(Date為字串); 不含nMiss
        let exp = { key: 'fail:taskX', title: 'taskX 連續失敗 3 輪', detail: 'e-2', kind: 'fail', n: 4, extra: { a: 1 }, seenAt: new Date(min(1)).toISOString(), since: iso(new Date(t0)), notifiedAt: iso(new Date(t0)), reason: 'recovered', at: iso(new Date(min(3))) }
        assert.deepStrictEqual(r4.recovers, [exp], 'round回傳之恢復含事項之欄位')
        assert.deepStrictEqual(c.calls[1].recovers, [exp], '交給send之恢復含事項之欄位')
        assert.deepStrictEqual(c.al.read().pendingRecover, [exp], '寄送失敗時狀態檔之待寄恢復含事項之欄位')
        //retryMs(預設10分)後重寄: 內容與首次相同(at為移入恢復之時間)
        assert.strictEqual((await c.run(13, [])).reason, 'sent')
        assert.deepStrictEqual(c.calls[2].recovers, [exp])
        assert.deepStrictEqual(c.al.read().pendingRecover, [])
    })

    it('resolveReason於item上之增改不帶入恢復通知與狀態檔(欄位於呼叫前複製; title之取值時點不變); 回呼放入不可序列化之值不使round失敗', async function() {
        let c = mk('cbmut', [true, false])
        await c.run(0, [{ key: 'fail:m', title: 't-m', detail: 'd-m', extra: { a: 1 } }])
        await c.run(1, [])
        let seen = null
        let r = await c.run(2, [], {
            resolveReason: (k, item) => {
                seen = JSON.parse(JSON.stringify(item))
                item.note = 'password=Lk1secret'
                item.detail = 'password=Lk2secret'
                item.extra.note = 'password=Lk3secret'
                item.big = 1n
                item.title = 't-changed'
                return 'ok'
            }
        })
        assert.strictEqual(r.reason, 'send-failed')
        //介面不變: resolveReason收到之item仍為狀態中之事項(含since、notifiedAt與nMiss), 同1.0.7
        assert.deepStrictEqual(seen, { title: 't-m', detail: 'd-m', extra: { a: 1 }, since: iso(new Date(t0)), notifiedAt: iso(new Date(t0)), nMiss: 1 })
        //R-SS-07: 恢復通知保留之欄位只取已遮之狀態; title沿用1.0.7之取值時點(既有欄位之值不變)
        assert.deepStrictEqual(r.recovers, [{ key: 'fail:m', title: 't-changed', detail: 'd-m', extra: { a: 1 }, since: iso(new Date(t0)), notifiedAt: iso(new Date(t0)), reason: 'ok', at: iso(new Date(min(2))) }])
        assert.ok(!c.raw().toString('utf8').includes('secret'), '狀態檔不含回呼放入之值')
    })

    it('升版前留下之狀態: 待寄恢復(只有key、title、reason、at)原樣寄出; 成立事項恢復時帶since; key以狀態之事項鍵為準', async function() {
        let c = mk('legacy')
        let old = { key: 'fail:old', title: 't-old', reason: 'recovered', at: '2026-11-28T00:00:00.000Z' }
        let act = { key: 'fail:other', title: 't-cur', since: '2026-11-28T01:00:00.000Z', notifiedAt: '2026-11-28T01:00:00.000Z', nMiss: 1 }
        fs.mkdirSync(path.dirname(c.al.fp), { recursive: true })
        fs.writeFileSync(c.al.fp, JSON.stringify({ active: { 'fail:cur': act }, pendingRecover: [old] }))
        assert.strictEqual((await c.run(0, [])).reason, 'sent')
        assert.deepStrictEqual(c.calls[0].recovers, [old, { key: 'fail:cur', title: 't-cur', since: '2026-11-28T01:00:00.000Z', notifiedAt: '2026-11-28T01:00:00.000Z', reason: 'recovered', at: iso(new Date(t0)) }])
    })

    it('待寄之恢復只保留最近nRecoverKeep則(含事項之欄位)', async function() {
        let c = mk('keepn', [], { nRecoverKeep: 1, nMissRecover: 1 })
        await c.run(0, [A, B])
        await c.al.round([A], { now: min(1), send: null })
        let r = await c.al.round([], { now: min(2), send: null })
        //R-SS-05: 超過上限者丟最舊者(回傳與狀態檔一致)
        let exp = [{ ...A, since: iso(new Date(t0)), notifiedAt: iso(new Date(t0)), reason: 'recovered', at: iso(new Date(min(2))) }]
        assert.deepStrictEqual(r.recovers, exp)
        assert.deepStrictEqual(c.al.read().pendingRecover, exp)
    })

    it('事項缺title或title為空字串時, 恢復通知之title同1.0.7(缺者不補值)', async function() {
        let c = mk('notitle', [true, false], { nMissRecover: 1 })
        await c.run(0, [{ key: 'k1', detail: 'd' }, { key: 'k2', title: '' }])
        await c.run(1, [])
        let base = { since: iso(new Date(t0)), notifiedAt: iso(new Date(t0)), reason: 'recovered', at: iso(new Date(min(1))) }
        //既有欄位之值不變: 狀態檔(JSON)中缺title者仍無title鍵, 空字串原樣
        assert.deepStrictEqual(c.al.read().pendingRecover, [{ key: 'k1', detail: 'd', ...base }, { key: 'k2', title: '', ...base }])
    })

    it('恢復待寄時同一事項又成立: 待寄之恢復保留前次之since, 新事項之since為重新成立之時間', async function() {
        let c = mk('reactivate', [true, false], { nMissRecover: 1 })
        await c.run(0, [A])
        assert.strictEqual((await c.run(1, [])).reason, 'send-failed')
        assert.strictEqual((await c.run(2, [A])).reason, 'retry-wait')
        assert.strictEqual((await c.run(11, [A])).reason, 'sent')
        //R-SS-05: since為該次成立之首次時間; 新增與恢復合併寄送
        assert.deepStrictEqual(c.calls[2].toNotify.map((v) => [v.key, v.since]), [['fail:taskA', iso(new Date(min(2)))]])
        assert.deepStrictEqual(c.calls[2].recovers.map((v) => [v.key, v.since, v.at]), [['fail:taskA', iso(new Date(t0)), iso(new Date(min(1)))]])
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
        let it = { key: 'fail:jobM', title: 'jobM: connect postgres://u1:Pt1secret@db/a', detail: 'token=Tk1secret', n: 3, note: 'password=Nt1secret' }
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
        assert.deepStrictEqual([c.calls[2].recovers[0].detail, c.calls[2].recovers[0].n, c.calls[2].recovers[0].note], ['token=***', 3, 'password=***'], '恢復通知保留之欄位為已遮者(含呼叫端自訂欄位)')
        assert.ok(!c.raw().toString('utf8').includes('secret'), '狀態檔不含任何密碼')
    })

})
