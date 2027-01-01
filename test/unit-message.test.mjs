//呼叫端訊息之轉換、遮罩與截長(規則帳本R-SS-07): 各型別如何轉為文字、超過20000字元者不自行截短、errMsgMaxLen之總長與有效範圍
//資料夾一律於test/_tmp/message, 測完刪除
import fs from 'fs'
import path from 'path'
import vm from 'vm'
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WSysstate from '../src/WSysstate.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'

let T = path.resolve('./test/_tmp/message')
let t0 = Date.parse('2026-11-29T04:00:00Z')

//rec, 以一則錯誤結束一輪, 回傳狀態檔之errMsg
let nRec = 0
let rec = (v, opt = {}, how = 'error') => {
    let ss = WSysstate(`${T}/r${nRec++}`, { now: () => t0, ...opt })
    ss.begin()
    if (how === 'error') {
        ss.error(v)
        ss.end()
    }
    else {
        ss.fail(v)
    }
    return JSON.parse(fs.readFileSync(ss.fp, 'utf8')).errMsg
}

//mkErr, message為任意值之Error(opt同Error之第二引數, 可給cause)
let mkErr = (message, opt) => {
    let e = new Error('x', opt)
    e.message = message
    return e
}

//bad, 讀取某鍵即拋錯
let bad = (o, k) => Object.defineProperty(o, k, {
    enumerable: true,
    get: () => {
        throw new Error('getter')
    },
})

describe('呼叫端訊息之轉換、遮罩與截長', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    //README: Error取其message(為空者取其cause或errors之文字), 字串原樣, 其餘序列化, 空訊息為預設字樣
    let NO = null //預設字樣
    let circ = { a: 1 }
    circ.self = circ
    class Cls {
        constructor() {
            this.message = 'cls-m'
            this.v = 1
        }
    }
    let revoked = Proxy.revocable({}, {})
    revoked.revoke()
    //PrvErr, 其cause存於私有欄位者: 須以原錯誤為讀取對象才取得到
    class PrvErr extends Error {
        #c = new Error('root')
        get cause() {
            return this.#c
        }
    }
    let prv = new PrvErr('x')
    prv.message = undefined
    //loop, 訊息為空而cause鏈繞回自身者: 自身之errors不重複列入
    let loop = Object.assign(new Error(''), { errors: [new Error('e1')] })
    loop.cause = new Error('mid', { cause: loop })
    let cases = [
        ['字串', 'abc', 'abc'],
        ['空字串', '', NO],
        ['數字', 5, '5'],
        ['布林', false, 'false'],
        ['null', null, NO],
        ['undefined', undefined, NO],
        ['Error', new Error('m'), 'm'],
        ['Error帶cause', new Error('m', { cause: new Error('root') }), 'm'],
        ['Error之訊息為空', new Error(''), NO],
        ['Error之訊息為空而有cause', new Error('', { cause: new Error('root') }), 'root'],
        ['Error之訊息為空而cause之訊息含憑證', new Error('', { cause: new Error('ftp://u1:Pw1secret@h1/p') }), 'ftp://***@h1/p'],
        ['他領域之Error', vm.runInNewContext('new Error(\'vm\')'), 'vm'],
        ['他領域之Error訊息為空而有cause', vm.runInNewContext('new Error(\'\', { cause: new Error(\'vroot\') })'), 'vroot'],
        ['AggregateError', new AggregateError([new Error('e1'), new Error('e2')], 'agg'), 'agg'],
        ['AggregateError之訊息為空(Node.js連線至有多個位址之主機而全部失敗者)', Object.assign(new AggregateError([new Error('connect ECONNREFUSED ::1:1'), new Error('connect ECONNREFUSED 127.0.0.1:1')]), { code: 'ECONNREFUSED' }), 'connect ECONNREFUSED ::1:1; connect ECONNREFUSED 127.0.0.1:1'],
        ['AggregateError之訊息與errors皆為空', new AggregateError([]), NO],
        ['Error之message為物件', mkErr({ a: 1, message: 'in' }), '{"a":1,"message":"in"}'],
        ['Error之message為undefined', mkErr(undefined), NO],
        ['Error之message讀取即拋錯', bad(new Error('x'), 'message'), NO],
        ['Error之message為undefined而有cause', mkErr(undefined, { cause: new Error('root') }), 'root'],
        ['Error之message為null而有cause', mkErr(null, { cause: new Error('root') }), 'root'],
        ['Error之message讀取即拋錯而有cause', bad(new Error('x', { cause: new Error('root') }), 'message'), 'root'],
        ['Error之message為undefined而cause與errors皆讀取即拋錯', bad(bad(mkErr(undefined), 'cause'), 'errors'), NO],
        ['Error之message為undefined而cause之訊息含憑證', mkErr(undefined, { cause: new Error('ftp://u1:Pw1secret@h1/p') }), 'ftp://***@h1/p'],
        ['AggregateError之message為undefined', Object.assign(new AggregateError([new Error('e1'), new Error('e2')]), { message: undefined }), 'e1; e2'],
        ['Error之訊息為空而cause存於私有欄位', new PrvErr(''), 'root'],
        ['Error之message為undefined而cause存於私有欄位', prv, 'root'],
        ['Error之訊息為空而cause鏈繞回自身', loop, 'mid'],
        ['Error之message為物件而有cause', mkErr({ a: 1 }, { cause: new Error('root') }), '{"a":1}'],
        ['Error之message為數字而有cause', mkErr(0, { cause: new Error('root') }), '0'],
        ['帶message之一般物件', { message: 'boom', code: 7 }, '{"message":"boom","code":7}'],
        ['message為空字串之一般物件', { message: '' }, '{"message":""}'],
        ['帶cause之一般物件', { cause: 'c' }, '{"cause":"c"}'],
        ['仿Error之一般物件', { name: 'Error', message: 'fake' }, '{"name":"Error","message":"fake"}'],
        ['帶message之類別實例', new Cls(), '{"message":"cls-m","v":1}'],
        ['陣列', [1, { message: 'm' }], '[1,{"message":"m"}]'],
        ['Date', new Date(0), '1970-01-01T00:00:00.000Z'],
        ['循環物件', circ, '{"a":1,"self":"[Circular]"}'],
        ['含BigInt之物件', { n: 5n }, '{"n":"5"}'],
        ['讀取即拋錯之物件', bad({ b: 2 }, 'a'), NO],
        ['已撤銷之Proxy', revoked.proxy, NO],
        ['含憑證之物件', { message: 'x', password: 'Pw1secret' }, '{"message":"x","password":"***"}'],
        ['含憑證之Error', new Error('ftp://u1:Pw1secret@h1/p'), 'ftp://***@h1/p'],
    ]
    for (let [name, v, exp] of cases) {
        it(`訊息之轉換〈${name}〉: error、fail、skip與告警send之拋錯一致, 永不因訊息本身拋錯`, async function() {
            assert.equal(rec(v), exp ?? 'error (no message)', 'error')
            assert.equal(rec(v, {}, 'fail'), exp ?? 'round failed (no message)', 'fail')
            let ss = WSysstate(`${T}/r${nRec++}`)
            assert.equal(ss.skip(v).skipReason, exp ?? '', 'skip: 理由為空者不補字樣')
            let al = WSysstateAlarm(`${T}/r${nRec++}/al.json`)
            let r = await al.round([{ key: 'k' }], {
                send: async() => {
                    throw v
                },
            })
            assert.deepEqual([r.reason, r.err], ['send-failed', exp ?? 'send failed (no message)'], 'send拋錯')
        })
    }

    it('send回傳非true者err為空字串(未拋錯); 恢復理由為空(含空訊息之Error)者為recovered', async function() {
        let al = WSysstateAlarm(`${T}/al-err/state.json`, { nMissRecover: 1, retryMs: 0 })
        let r1 = await al.round([{ key: 'k' }], { now: t0, send: async() => false })
        assert.deepEqual([r1.reason, r1.err], ['send-failed', ''])
        await al.round([{ key: 'k' }], { now: t0, send: async() => true })
        let r2 = await al.round([], { now: t0, send: async() => true, resolveReason: () => new Error('') })
        assert.deepEqual(r2.recovers.map((v) => v.reason), ['recovered'])
    })

    //R-SS-07: 遮罩不截短; 截長只由errMsgMaxLen決定
    it('超過20000字元之訊息與事項欄位不被截短, 其後段之憑證照樣遮', async function() {
        for (let n of [19999, 20000, 20001, 60000]) {
            let s = `${'a'.repeat(n - 24)} ftp://u1:Pw1secret@h1/p`
            let exp = `${'a'.repeat(n - 24)} ftp://***@h1/p`
            assert.ok(rec(s, { errMsgMaxLen: 1000000 }) === exp, `errMsg ${n}`)
            let ss = WSysstate(`${T}/long${n}`)
            assert.ok(ss.skip(s).skipReason === exp, `skipReason ${n}`)
            let al = WSysstateAlarm(`${T}/long${n}/al.json`)
            await al.round([{ key: 'k', title: s, detail: s }], { send: null })
            let a = al.read().active.k
            assert.ok(a.title === exp && a.detail === exp, `title、detail ${n}`)
        }
    })

    it('2000000字元以內不截短, 逾此者留前2000000字元並註明原長度', function() {
        for (let n of [2000000, 2000001]) {
            let s = 'a'.repeat(n)
            let r = WSysstate(`${T}/max${n}`).skip(s).skipReason
            assert.ok(r === (n === 2000000 ? s : `${s.slice(0, 2000000)}…(len=2000001)`), `${n}字元: 得${r.length}`)
        }
    })

    it('errMsgMaxLen為總長(含...): 恰為上限者不截, 超過者總長等於上限; 3以下者直接截斷不接...', function() {
        let s = '0123456789'
        let exps = [[1, '0'], [2, '01'], [3, '012'], [4, '0...'], [5, '01...'], [9, '012345...'], [10, s], [11, s], [1000, s]]
        for (let [n, exp] of exps) {
            assert.equal(rec(s, { errMsgMaxLen: n }), exp, `errMsgMaxLen ${n}`)
        }
        //不切開代理對: 切點落在表情符號中間者整個不取
        assert.equal(rec('ab😀cdefg', { errMsgMaxLen: 6 }), 'ab...')
        assert.equal(rec('ab😀cdefg', { errMsgMaxLen: 7 }), 'ab😀...')
        assert.equal(rec('ab😀cdefg', { errMsgMaxLen: 3 }), 'ab')
    })

    it('errMsgMaxLen於遮罩之後套用: 截點落在憑證內者不露出其前段', function() {
        let s = 'aa ftp://user1:Pw1secret@h1/p tail'
        for (let n = 1; n <= s.length; n++) {
            assert.ok(!rec(s, { errMsgMaxLen: n }).includes('Pw1'), `errMsgMaxLen ${n}`)
        }
    })

    it('errMsgMaxLen之有效範圍為1~4294967295之整數: 上限照用, 超出者視為無效改用預設1000, end與fail皆寫得出', function() {
        let s = 'b'.repeat(1500)
        let cut = `${'b'.repeat(997)}...`
        for (let [n, exp] of [[4294967295, s], ['4294967295', s], [4294967296, cut], [Number.MAX_SAFE_INTEGER, cut], [0, cut], [-1, cut], [1.5, cut]]) {
            assert.equal(rec(s, { errMsgMaxLen: n }), exp, `error ${n}`)
            assert.equal(rec(s, { errMsgMaxLen: n }, 'fail'), exp, `fail ${n}`)
        }
        getOptReader.resetWarned()
        let logs = []
        rec(s, { errMsgMaxLen: 4294967296, debug: true, funLog: (m) => logs.push(m) })
        assert.deepEqual(logs, ['[w-sysstate WSysstate] invalid opt.errMsgMaxLen: must be an integer from 1 to 4294967295, using default 1000'])
    })

})
