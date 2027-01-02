//WSysstateAlarm(告警事項之狀態機): 去重、恢復(連續n次不成立)、靜默移除、寄送合併、失敗後之重試節流、寄送前先記失敗、無法寄送時保留、憑證遮罩、輸入之檢測(規則帳本R-SS-05、R-SS-07、R-SS-08)
//資料夾一律於test/_tmp/alarm, 測完刪除
import fs from 'fs'
import path from 'path'
import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'
import { collectUnhandled } from './tools/unhandled.mjs'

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

//BLANKS, 本身或其中一段為純空白(含全形、不換行空白)之路徑與其訊息
let BLANKS = [[' ', 'must be a non-blank string'], ['\t', 'must be a non-blank string'], ['\u3000', 'must be a non-blank string'], ['\u00a0', 'must be a non-blank string'], ['./a/ /b.json', 'must not contain a blank path segment'], ['a/\u3000', 'must not contain a blank path segment']]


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
        //同一行程內對同一檔之下一輪會排在卡住者之後, 故把當時之狀態檔複製到另一處, 模擬程序被結束後由新行程接續
        let e = mk('hang2')
        fs.mkdirSync(path.dirname(e.al.fp), { recursive: true })
        fs.copyFileSync(d.al.fp, e.al.fp)
        assert.strictEqual((await e.run(1, [A])).reason, 'retry-wait')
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
        for (let [v, msg] of BLANKS) {
            assert.throws(() => WSysstateAlarm(v), { message: `invalid fpState: ${msg}` })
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

    //R-SS-11: 事項之key為呼叫端給之任意字串; 與物件原型屬性同名者(成員取自執行環境)各階段之行為與一般key相同
    let keysProto = [...Object.getOwnPropertyNames(Object.prototype), 'prototype']
    keysProto.forEach((key, i) => {
        it(`事項之key為原型屬性名「${key}」: 成立、通知、再次成立、不成立、恢復與狀態檔往返皆同一般key`, async function() {
            let c = mk(`proto${i}`)
            let since = iso(new Date(t0))
            let r0 = await c.run(0, [{ key, title: 't-k', detail: 'd-1' }])
            assert.deepStrictEqual([r0.sent, r0.reason, r0.nActive, c.calls.length], [true, 'sent', 1, 1], '成立: 通知')
            assert.deepStrictEqual(c.calls[0].toNotify, [{ key, title: 't-k', detail: 'd-1', since, notifiedAt: '', nMiss: 0 }], '待通知帶since')
            let act0 = c.al.read().active
            assert.deepStrictEqual(Object.keys(act0), [key], '狀態檔往返: 事項在active')
            assert.deepStrictEqual(act0[key], { title: 't-k', detail: 'd-1', since, notifiedAt: since, nMiss: 0 }, '寄出後標記已通知')
            assert.strictEqual((await c.run(1, [{ key, title: 't-k', detail: 'd-2' }])).reason, 'nothing', '再次成立: 不重複通知')
            assert.deepStrictEqual(c.al.read().active[key], { title: 't-k', detail: 'd-2', since, notifiedAt: since, nMiss: 0 }, '欄位更新, since不變')
            assert.strictEqual((await c.run(2, [])).reason, 'nothing', '不成立1次')
            assert.strictEqual(c.al.read().active[key].nMiss, 1)
            let r3 = await c.run(3, [])
            assert.deepStrictEqual([r3.sent, r3.reason, r3.nActive], [true, 'sent', 0], '連續2次不成立: 恢復')
            assert.deepStrictEqual(c.calls[1], { toNotify: [], recovers: [{ key, title: 't-k', detail: 'd-2', since, notifiedAt: since, reason: 'recovered', at: iso(new Date(min(3))) }] })
            assert.deepStrictEqual(c.al.read().active, {})
            assert.strictEqual((await c.run(4, [])).reason, 'nothing')
            assert.strictEqual(c.calls.length, 2)
        })
    })

    it('多個原型屬性名之key並存(與一般key混合): 寄送失敗保留、重寄、標記已通知、全部恢復; Object.prototype不受影響', async function() {
        let c = mk('protomix', [false], { nMissRecover: 1 })
        let keys = ['constructor', '__proto__', 'toString', 'fail:job', 'hasOwnProperty', 'valueOf']
        let iss = keys.map((key, i) => ({ key, title: `t-${i}` }))
        assert.deepStrictEqual((await c.run(0, iss)).reason, 'send-failed')
        let r1 = await c.run(20, iss)
        assert.deepStrictEqual([r1.reason, r1.nActive], ['sent', keys.length])
        assert.deepStrictEqual(c.calls[1].toNotify.map((v) => [v.key, v.title, v.since]), keys.map((key, i) => [key, `t-${i}`, iso(new Date(min(0)))]), '重寄: 順序與since')
        let act = c.al.read().active
        assert.deepStrictEqual(Object.keys(act), keys)
        assert.deepStrictEqual(keys.map((k) => act[k].notifiedAt), keys.map(() => iso(new Date(min(20)))), '寄出者皆標記已通知')
        assert.strictEqual((await c.run(21, iss)).reason, 'nothing')
        let r3 = await c.run(22, [])
        assert.deepStrictEqual([r3.reason, r3.nActive, r3.recovers.map((v) => [v.key, v.since])], ['sent', 0, keys.map((key) => [key, iso(new Date(min(0)))])])
        //寫入狀態時只改事項本身, 不得改到Object.prototype之屬性
        assert.deepStrictEqual([({}).notifiedAt, Object.prototype.title, Object.prototype.since], [undefined, undefined, undefined])
    })

    it('原型屬性名之key其他階段: 缺席1次後重新成立即歸零且不重複通知; 未通知者靜默移除; 寄送失敗之節流與恢復重寄; 順序與讀回之原型同一般物件', async function() {
        let keys = ['constructor', '__proto__', 'toString', 'valueOf']
        let iss = keys.map((key) => ({ key }))
        let c = mk('protoflap', [true, false, true])
        await c.run(0, iss)
        await c.run(1, [])
        assert.deepStrictEqual(keys.map((k) => c.al.read().active[k].nMiss), [1, 1, 1, 1])
        //R-SS-05: 重新成立即歸零且不重複通知
        assert.strictEqual((await c.run(2, iss)).reason, 'nothing')
        assert.deepStrictEqual(keys.map((k) => c.al.read().active[k].nMiss), [0, 0, 0, 0])
        await c.run(3, [])
        //恢復寄送失敗: 保存於狀態檔, retryMs內不重試, 之後原樣重寄
        assert.strictEqual((await c.run(4, [])).reason, 'send-failed')
        let pend = c.al.read().pendingRecover
        assert.deepStrictEqual(pend.map((v) => [v.key, v.since, v.at]), keys.map((k) => [k, iso(new Date(t0)), iso(new Date(min(4)))]))
        assert.strictEqual((await c.run(5, [])).reason, 'retry-wait')
        assert.strictEqual((await c.run(14, [])).reason, 'sent')
        assert.deepStrictEqual(c.calls[2].recovers, pend)

        //R-SS-05: 未通知者(無法寄送)不成立達門檻即靜默移除
        let d = mk('protosilent')
        await d.al.round(iss, { now: min(0), send: null })
        await d.al.round([], { now: min(1), send: null })
        let r = await d.al.round([], { now: min(2), send: null })
        assert.deepStrictEqual([r.recovers, r.nActive, d.al.read().active], [[], 0, {}])

        //順序同一般物件(數字字串排前); read()之active仍為一般物件
        let e = mk('protoorder')
        let r0 = await e.run(0, [{ key: '__proto__' }, { key: '10' }, { key: 'fail:z' }, { key: '2' }, { key: 'constructor' }])
        assert.deepStrictEqual(r0.toNotify.map((v) => v.key), ['2', '10', '__proto__', 'fail:z', 'constructor'])
        assert.strictEqual(Object.getPrototypeOf(e.al.read().active), Object.prototype)
        assert.deepStrictEqual(r0.toNotify.map((v) => Object.getPrototypeOf(v) === Object.prototype), [true, true, true, true, true])
    })

    it('key為__proto__之事項其欄位名不影響他事項之判定; 同key取最後一筆', async function() {
        let c = mk('protofield', [], { nMissRecover: 1 })
        await c.run(0, [{ key: 'title', title: 'a' }, { key: 'detail', title: 'b' }])
        //R-SS-05: 'title'、'detail'本輪不成立即恢復, 不因另一事項帶同名欄位而視為仍成立
        let r = await c.run(1, [{ key: '__proto__', title: 'x', detail: 'y' }])
        assert.deepStrictEqual([r.recovers.map((v) => v.key), r.toNotify.map((v) => v.key), r.nActive], [['title', 'detail'], ['__proto__'], 1])
        for (let key of ['__proto__', 'constructor']) {
            let d = mk(`dup${key.replace(/_/g, '')}`)
            await d.run(0, [{ key, title: 't-a' }, { key, title: 't-b' }])
            assert.deepStrictEqual([Object.keys(d.al.read().active), d.calls[0].toNotify.map((v) => v.title)], [[key], ['t-b']], key)
        }
    })

    it('升版前以原型屬性名寫下之未通知條目(無since): 仍成立者列入待通知(since仍缺), 不成立者靜默移除', async function() {
        let c = mk('protolegacy0')
        fs.mkdirSync(path.dirname(c.al.fp), { recursive: true })
        fs.writeFileSync(c.al.fp, JSON.stringify({ active: { constructor: { title: 't-c', nMiss: 0 }, toString: { title: 't-s', nMiss: 0 } } }))
        await c.al.round([{ key: 'constructor', title: 't-c2' }], { now: min(0), send: null })
        let r = await c.al.round([{ key: 'constructor', title: 't-c2' }], { now: min(1), send: null })
        //R-SS-05: toString未曾通知, 不成立2次即靜默移除; constructor保留待通知
        assert.deepStrictEqual([r.recovers, r.toNotify.map((v) => [v.key, v.title, v.since]), Object.keys(c.al.read().active)], [[], [['constructor', 't-c2', undefined]], ['constructor']])
        assert.strictEqual(Object.hasOwn(c.al.read().active.constructor, 'since'), false, 'since不補造')
    })

    it('升版前以原型屬性名寫下之已通知條目(無since): 仍成立者不重複通知; 不成立者照常累計並恢復; since不補造', async function() {
        let c = mk('protolegacy')
        let ts = '2026-11-28T01:00:00.000Z'
        fs.mkdirSync(path.dirname(c.al.fp), { recursive: true })
        //1.0.8以前對constructor、toString寫下之條目: 缺since, nMiss恆為0(永不恢復)
        fs.writeFileSync(c.al.fp, JSON.stringify({ active: { constructor: { title: 't-c', notifiedAt: ts, nMiss: 0 }, toString: { title: 't-s', notifiedAt: ts, nMiss: 0 } } }))
        assert.strictEqual((await c.run(0, [{ key: 'constructor', title: 't-c2' }])).reason, 'nothing', '已通知者不重複通知')
        let act = c.al.read().active
        assert.deepStrictEqual(act.constructor, { title: 't-c2', notifiedAt: ts, nMiss: 0 })
        assert.strictEqual(act.toString.nMiss, 1, '不成立者累計')
        let r1 = await c.run(1, [{ key: 'constructor', title: 't-c2' }])
        //R-SS-05: 卡住之toString於升版後累計達門檻即恢復; 缺since不補造
        assert.deepStrictEqual([r1.recovers, Object.keys(c.al.read().active)], [[{ key: 'toString', title: 't-s', notifiedAt: ts, reason: 'recovered', at: iso(new Date(min(1))) }], ['constructor']])
        await c.run(2, [])
        let r3 = await c.run(3, [])
        assert.deepStrictEqual(r3.recovers, [{ key: 'constructor', title: 't-c2', notifiedAt: ts, reason: 'recovered', at: iso(new Date(min(3))) }])
        assert.deepStrictEqual(c.al.read().active, {})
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

    //R-SS-08(V4、O1): opt、round之opt與事項須為一般物件; 類別實例與Object.create(原型)非一般物件
    class Cfg {
        constructor() {
            this.nMissRecover = 1
        }
    }
    class Item {
        constructor() {
            this.key = 'k-inst'
            this.title = 't-inst'
        }
    }
    it('opt、round之opt為類別實例或Object.create(原型)者即無效: 工廠同步拋錯、round reject且狀態檔不變(修前: 各鍵靜默全取預設)', async function() {
        for (let v of [new Cfg(), Object.create({ nMissRecover: 1 }), Object.create(new Cfg())]) {
            assert.throws(() => WSysstateAlarm(`${T}/m2/state.json`, v), /^Error: invalid opt: must be an object$/)
        }
        assert.strictEqual(fs.existsSync(`${T}/m2`), false)
        let c = mk('m2r')
        await c.run(0, [A])
        let raw = c.raw()
        for (let v of [new Cfg(), Object.create({ send: c.send }), Object.create(new Cfg())]) {
            await assert.rejects(() => c.al.round([A], v), /^Error: invalid opt: must be an object$/)
        }
        assert.ok(c.raw().equals(raw), '狀態檔不變')
        assert.strictEqual(c.calls.length, 1)
        //無原型之物件與帶偽標籤之一般物件仍為一般物件
        assert.strictEqual((await c.al.round([A], Object.assign(Object.create(null), { now: min(1), send: c.send }))).reason, 'nothing')
        assert.strictEqual((await c.al.round([A], { [Symbol.toStringTag]: 'Array', now: min(2), send: c.send })).reason, 'nothing')
    })

    it('事項為類別實例或Object.create(原型)者即無效(須為一般物件): round reject, 不讀寫狀態檔(修前: 繼承之key與原型存取器之欄位被靜默略去)', async function() {
        let c = mk('m2i')
        for (let [i, v] of [new Item(), Object.create({ key: 'k-proto', title: 't' }), Object.create(new Item())].entries()) {
            await assert.rejects(() => c.run(0, [A, v]), /^Error: invalid issues\[1\]: must be an object with a non-empty string key$/, `case ${i}`)
        }
        assert.strictEqual(fs.existsSync(c.al.fp), false, '不寫狀態檔')
        assert.strictEqual(c.calls.length, 0)
        //無原型之物件仍有效
        let r = await c.run(0, [Object.assign(Object.create(null), { key: 'k-null', title: 't-null' })])
        assert.deepStrictEqual(r.toNotify.map((v) => [v.key, v.title]), [['k-null', 't-null']])
    })

    //M8之延伸: resolveReason回傳Promise(async函數)時理由曾成'[object Promise]', reject時為未處理之rejection
    it('resolveReason回傳Promise(async函數)者等其完成: 理由取其值並遮憑證; reject、resolve空字串或拋錯時為recovered; 不產生未處理之rejection', async function() {
        let c = mk('rr', [], { nMissRecover: 1 })
        await c.run(0, [A, B, { key: 'k3' }, { key: 'k4' }, { key: 'k5' }])
        let nCall = 0
        let got = await collectUnhandled(async() => {
            let r = await c.run(1, [], {
                resolveReason: (k) => {
                    nCall++
                    if (k === A.key) {
                        return new Promise((resolve) => setImmediate(() => resolve('gone-a ftp://u:Zz1secret@h'))) //延後完成
                    }
                    if (k === B.key) {
                        return Promise.reject(new Error('b-rej'))
                    }
                    if (k === 'k3') {
                        return Promise.resolve('')
                    }
                    if (k === 'k4') {
                        return (async() => {
                            throw new Error('k4-rej')
                        })()
                    }
                    return Promise.reject(null)
                }
            })
            assert.deepStrictEqual(r.recovers.map((v) => [v.key, v.reason]), [[A.key, 'gone-a ftp://***@h'], [B.key, 'recovered'], ['k3', 'recovered'], ['k4', 'recovered'], ['k5', 'recovered']])
        })
        assert.deepStrictEqual(got, [], '不得有未處理之rejection')
        assert.strictEqual(nCall, 5)
        assert.deepStrictEqual(c.calls[1].recovers.map((v) => v.reason), ['gone-a ftp://***@h', 'recovered', 'recovered', 'recovered', 'recovered'])
        assert.ok(!c.raw().toString('utf8').includes('secret'))
        assert.deepStrictEqual(c.al.read().pendingRecover, [], '寄出後清空')
        assert.strictEqual(c.al.read().lastFailAt, '')
    })

    it('resolveReason為同步函數時不經await: 無寄送時round於呼叫當下即已同步寫入(寫入之時點同修前, 只有回傳Promise者才等待)', async function() {
        let c = mk('rr-sync', [], { nMissRecover: 1 })
        await c.run(0, [A])
        let p = c.al.round([], { now: min(1), send: null, resolveReason: () => 'sync-why' })
        //round尚未被await: 同步路徑已寫入狀態檔(lastRunAt為本輪時間)並把恢復列入待寄
        let st = JSON.parse(c.raw().toString('utf8'))
        assert.strictEqual(st.lastRunAt, iso(new Date(min(1))))
        assert.deepStrictEqual(st.pendingRecover.map((v) => v.reason), ['sync-why'])
        assert.strictEqual((await p).reason, 'no-sender')
    })

    it('resolveReason回傳Promise者: round於呼叫當下尚未寫入, 等其完成之後才寫(修前: 不等待而把Promise字串化)', async function() {
        let c2 = mk('rr-async', [], { nMissRecover: 1 })
        await c2.run(0, [A])
        let p2 = c2.al.round([], { now: min(1), send: null, resolveReason: async() => 'async-why' })
        assert.strictEqual(JSON.parse(c2.raw().toString('utf8')).lastRunAt, iso(new Date(min(0))), '等待其完成前不寫入')
        assert.deepStrictEqual((await p2).recovers.map((v) => v.reason), ['async-why'])
        assert.strictEqual(JSON.parse(c2.raw().toString('utf8')).lastRunAt, iso(new Date(min(1))))
    })

    //M8之延伸: 自訂formatTime回傳非字串或空字串(sNow寫入since、notifiedAt、lastFailAt、lastRunAt; notifiedAt非字串即永被視為未通知: 每輪重寄且無恢復通知)
    it('自訂formatTime回傳非非空字串(數字、空字串、null、undefined、Date、物件、布林)即round reject, 先於讀寫狀態檔與send', async function() {
        for (let [i, v] of [12345, '', null, undefined, new Date(t0), {}, true].entries()) {
            let c = mk(`ft${i}`, [], { formatTime: () => v })
            await assert.rejects(() => c.run(0, [A]), /^Error: invalid opt\.formatTime: must return a non-empty string$/, `case ${i}`)
            assert.strictEqual(fs.existsSync(c.al.fp), false, '拋錯先於寫檔')
            assert.strictEqual(c.calls.length, 0)
        }
        let c = mk('ft-own', [], {
            formatTime: () => {
                throw new Error('mine')
            },
        })
        await assert.rejects(() => c.run(0, [A]), /^Error: mine$/)
    })

    //ST5: isDue之minMs(rd.num)與舊寫法Number(rd(...isenum...))之結果相同(只差-0, 不可觀察); 預期值取自修前版之實測(lastRunAt為t0, now為t0+60000)
    it('isDue之minMs各種值(數字字串、前後空白、科學記號、非整數、進位字首、全形與阿拉伯數字、包裝物件等): 有效者轉換後使用、其餘改用預設0(K2、K3)', async function() {
        let c = mk('st5')
        await c.run(0, [A])
        let notDue = [61000, '61000', ' 61000 ', '+61000', '6.1e4', '0061000', 61000.5, '\t61000\n', '61000.']
        let dueByDefault = [-61000, '-1', 'x', '', ' ', '0x10000', '0b1111', 'Infinity', Infinity, NaN, true, [61000], ['61000'], {}, new Number(61000), 61000n, () => 61000, '٦١٠٠٠', '６１０００', '61_000', '1e400', '--61000', undefined, null] // eslint-disable-line no-new-wrappers
        for (let [i, v] of notDue.entries()) {
            assert.strictEqual(c.al.isDue(v, min(1)), false, `有效者(${i})`)
        }
        for (let [i, v] of dueByDefault.entries()) {
            assert.strictEqual(c.al.isDue(v, min(1)), true, `非預期者(${i})改用預設0`)
        }
        //恰等於間隔者到期(>=)
        for (let v of [60000, '60000', '6e4']) {
            assert.strictEqual(c.al.isDue(v, min(1)), true)
        }
    })

    //ST5: 0之邊界(預設0與有效下界0): 預設與非預期者用0, 故距前次評估恰0毫秒到期、早於前次評估(時鐘倒退)1毫秒不到期; 0與小數(0.5)為有效值照用; 負數非預期(即使-1恰等於倒退之毫秒數)
    it('isDue之minMs於0之邊界: 預設0、有效下界0與小數; 負數非預期改用預設0(時鐘倒退1毫秒不到期)', async function() {
        let c = mk('st5-zero')
        await c.run(0, [A])
        let t = min(0)
        for (let v of [undefined, null, 0, '0', -1, '-1', -0.5, 'x']) {
            assert.strictEqual(c.al.isDue(v, t), true, `minMs=${String(v)}: 距前次評估0毫秒(0以上即到期)`)
            assert.strictEqual(c.al.isDue(v, t - 1), false, `minMs=${String(v)}: 早於前次評估1毫秒(<0)不到期`)
            assert.strictEqual(c.al.isDue(v, t + 1), true, `minMs=${String(v)}: 晚於前次評估1毫秒到期`)
        }
        //0.5為有效之非負數: 距前次0毫秒未達、1毫秒已達
        assert.strictEqual(c.al.isDue(0.5, t), false, '0.5有效: 距前次0毫秒未達')
        assert.strictEqual(c.al.isDue('0.5', t), false, '數字字串0.5有效')
        assert.strictEqual(c.al.isDue(0.5, t + 1), true, '0.5有效: 距前次1毫秒已達')
    })

})
