//WSysstate(狀態紀錄器)之輪次生命週期、連續失敗輪數、錯誤摘要、中斷偵測、略過、附加欄位、歷程、憑證遮罩、輸入之檢測(規則帳本R-SS-01、R-SS-02、R-SS-07、R-SS-08)
//資料夾一律於test/_tmp/recorder, 測完刪除; 寫檔原子之行為見unit-atomic.test.mjs
import fs from 'fs'
import path from 'path'
import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import diagCases from 'wsemi/src/_diagCases.mjs'
import WSysstate from '../src/WSysstate.mjs'
import readSysstate from '../src/readSysstate.mjs'
import judgeStale from '../src/judgeStale.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'
import { collectUnhandled } from './tools/unhandled.mjs'

let T = path.resolve('./test/_tmp/recorder')
let iso = (d) => d.toISOString()
let t0 = Date.parse('2026-11-29T04:00:00Z')

//mk, 建立紀錄器: 時鐘可調(ctx.ms), 時間格式為UTC之ISO以免依執行機器之時區
let mk = (name, opt = {}) => {
    let ctx = { ms: t0 }
    ctx.ss = WSysstate(`${T}/${name}`, { now: () => ctx.ms, formatTime: iso, ...opt })
    ctx.file = () => JSON.parse(fs.readFileSync(ctx.ss.fp, 'utf8'))
    ctx.raw = () => fs.readFileSync(ctx.ss.fp)
    return ctx
}

//revoked, 已撤銷之Proxy(讀取即拋錯之輸入)
let revoked = () => {
    let p = Proxy.revocable({}, {})
    p.revoke()
    return p.proxy
}

//BLANKS, 本身或其中一段為純空白(含全形、不換行空白)之路徑與其訊息
let BLANKS = [[' ', 'must be a non-blank string'], ['\t', 'must be a non-blank string'], ['\u3000', 'must be a non-blank string'], ['\u00a0', 'must be a non-blank string'], ['./a/ /b.json', 'must not contain a blank path segment'], ['a/\u3000', 'must not contain a blank path segment']]


describe('WSysstate 狀態紀錄器', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    it('一輪之生命週期: begin寫running, update進度, 有錯誤之輪寫error並累加, 成功之輪寫done並歸零', function() {
        let c = mk('life')
        c.ss.begin({ who: 'w1' })
        let s0 = c.file()
        //R-SS-02: begin寫running與timeStart; 附加欄位置於頂層
        assert.deepStrictEqual([s0.state, s0.time, s0.timeStart, s0.who], ['running', iso(new Date(t0)), iso(new Date(t0)), 'w1'])

        c.ms += 1000
        c.ss.update({ fn: 'f-a.csv', mode: 'add' })
        let s1 = c.file()
        //附加欄位每次寫入以本次所給者為準(keepExtras預設false)
        assert.deepStrictEqual([s1.state, s1.fn, s1.mode, s1.who], ['running', 'f-a.csv', 'add', undefined])

        assert.strictEqual(c.ss.error('m-one'), 1)
        assert.strictEqual(c.ss.error(new Error('m-two')), 2)
        assert.deepStrictEqual(c.ss.getRound(), { nErr: 2, errMsgs: ['m-one', 'm-two'], running: true })
        c.ms += 4000
        c.ss.end({ fnLast: 'f-z.csv' })
        let s2 = c.file()
        //有錯誤之輪: nFail加1、errMsg為本輪摘要、durationMs為本輪耗時
        assert.deepStrictEqual(
            [s2.state, s2.nRun, s2.nFail, s2.nFailTotal, s2.errMsg, s2.durationMs, s2.timeEnd, s2.timeLastErr, s2.fnLast, s2.fn],
            ['error', 1, 1, 1, 'm-one; m-two', 5000, iso(new Date(t0 + 5000)), iso(new Date(t0 + 5000)), 'f-z.csv', undefined],
        )
        assert.deepStrictEqual(c.ss.getRound(), { nErr: 0, errMsgs: [], running: false })

        c.ms += 60000
        c.ss.begin()
        let s3 = c.file()
        //開始新一輪不清除上一輪之失敗紀錄
        assert.deepStrictEqual([s3.state, s3.nFail, s3.errMsg, s3.nRun], ['running', 1, 'm-one; m-two', 1])
        c.ms += 2000
        c.ss.end()
        let s4 = c.file()
        //成功之輪: nFail歸零、errMsg清空
        assert.deepStrictEqual([s4.state, s4.nRun, s4.nFail, s4.nFailTotal, s4.errMsg, s4.durationMs, s4.timeLastOk, s4.timeLastErr],
            ['done', 2, 0, 1, '', 2000, iso(new Date(t0 + 67000)), iso(new Date(t0 + 5000))])
    })

    it('錯誤摘要只留最後nErrKeep則並截斷至errMsgMaxLen(總長含...); fail以一則錯誤結束, 空訊息用預設字樣; error之空訊息亦用預設字樣', function() {
        let c = mk('errs', { nErrKeep: 2, errMsgMaxLen: 9, errSep: '|' })
        c.ss.begin()
        for (let s of ['a1', 'b22', 'c333']) {
            c.ss.error(s)
        }
        c.ss.end()
        //只留最後nErrKeep則, 以errSep連接
        assert.strictEqual(c.file().errMsg, 'b22|c333')
        c.ss.begin()
        c.ss.error('0123456789abc')
        c.ss.end()
        //超過errMsgMaxLen截斷並補'...', 總長含'...'不超過該值
        assert.strictEqual(c.file().errMsg, '012345...')
        assert.strictEqual(c.file().nFail, 2)
        c.ss.fail('abcdefghi') //恰為上限9字元: 不截斷
        assert.strictEqual(c.file().errMsg, 'abcdefghi')

        let d = mk('fail')
        d.ss.begin()
        d.ss.fail('', { k: 1 })
        assert.deepStrictEqual([d.file().state, d.file().errMsg, d.file().k], ['error', 'round failed (no message)', 1])
        d.ss.fail({ code: 7 })
        //非字串之訊息序列化
        assert.deepStrictEqual([d.file().errMsg, d.file().nFail], ['{"code":7}', 2])
        d.ss.begin()
        d.ss.error(undefined)
        d.ss.error('')
        d.ss.error(revoked()) //讀取即拋錯之值: 不拋錯, 取不到訊息即用預設字樣
        d.ss.end()
        //state為error者errMsg不為空: 空訊息之error以預設字樣記錄
        assert.deepStrictEqual([d.file().state, d.file().errMsg], ['error', 'error (no message); error (no message); error (no message)'])
    })

    it('保留欄位不得由inp覆寫; keepExtras為true時沿用前次之附加欄位', function() {
        let c = mk('reserved')
        c.ss.begin({ state: 'done', nFail: 99, errMsg: 'x', history: 5, who: 'w2' })
        let s = c.file()
        //R-SS-01: 保留欄位忽略; 初次寫入時計數與摘要一律帶出(0與空字串)
        assert.deepStrictEqual([s.state, s.nFail, s.nRun, s.nFailTotal, s.errMsg, s.history, s.who], ['running', 0, 0, 0, '', undefined, 'w2'])

        let k = mk('keep', { keepExtras: true })
        k.ss.begin({ a: 1 })
        k.ss.update({ b: 2 })
        k.ss.end({ c: 3 })
        let sk = k.file()
        assert.deepStrictEqual([sk.a, sk.b, sk.c], [1, 2, 3])
    })

    it('前次狀態仍為running(前一輪未結束即被終止)者, begin時計為失敗之一輪; detectInterrupted為false則不計', function() {
        let c = mk('intr')
        c.ss.begin()
        c.ms += 10000
        let c2 = WSysstate(`${T}/intr`, { now: () => c.ms, formatTime: iso })
        c2.begin()
        let s = c.file()
        //R-SS-02: 前一輪計為失敗(nRun、nFail、nFailTotal各加1), timeLastErr為前次最後寫入時間
        assert.deepStrictEqual([s.state, s.nRun, s.nFail, s.nFailTotal, s.timeLastErr], ['running', 1, 1, 1, iso(new Date(t0))])
        assert.ok(s.errMsg.includes('interrupted'), s.errMsg)

        let d = mk('intr-off', { detectInterrupted: false })
        d.ss.begin()
        WSysstate(`${T}/intr-off`, { now: () => d.ms, formatTime: iso, detectInterrupted: false }).begin()
        assert.deepStrictEqual([d.file().nRun, d.file().nFail], [0, 0])
    })

    it('skip寫略過之state與理由, 連續失敗輪數沿用、不計入nRun; stateSkip可改', function() {
        let c = mk('skip')
        c.ss.begin()
        c.ss.fail('e1')
        c.ss.skip('locked by other-job', { holder: 'h1' })
        let s = c.file()
        assert.deepStrictEqual([s.state, s.skipReason, s.nFail, s.nRun, s.errMsg, s.holder], ['skipped', 'locked by other-job', 1, 1, 'e1', 'h1'])
        let d = mk('skip-idle', { stateSkip: 'idle' })
        d.ss.skip('x')
        assert.strictEqual(d.file().state, 'idle')
        d.ss.skip()
        //理由未給為空字串
        assert.strictEqual(d.file().skipReason, '')
    })

    it('前次狀態檔損毀、為陣列或計數非非負整數時自0起算; read回整理後之值', function() {
        let c = mk('corrupt')
        for (let [txt, why] of [['{bad', '損毀'], ['[1,2]', '陣列'], ['{"nFail":-3,"nRun":1.5,"errMsg":5}', '計數無效']]) {
            fs.mkdirSync(path.dirname(c.ss.fp), { recursive: true })
            fs.writeFileSync(c.ss.fp, txt)
            if (why === '計數無效') {
                assert.deepStrictEqual(c.ss.read(), { nFail: 0, nRun: 0, errMsg: '' })
                assert.deepStrictEqual(readSysstate(c.ss.fp), { nFail: 0, nRun: 0, errMsg: '' }, 'readSysstate同一整理')
            }
            c.ss.begin()
            c.ss.fail(`m-${why}`)
            assert.deepStrictEqual([c.file().nFail, c.file().nRun, c.file().errMsg], [1, 1, `m-${why}`], why)
        }
        assert.deepStrictEqual(WSysstate(`${T}/nonexist`).read(), {})
        assert.deepStrictEqual(readSysstate(`${T}/nonexist/state.json`), {}, '不存在回{}')
    })

    it('nHistory保留最近幾輪之摘要; nHistory為0時不寫亦不沿用history', function() {
        let c = mk('hist', { nHistory: 2 })
        for (let i = 0; i < 3; i++) {
            c.ss.begin()
            c.ms += 1000 * (i + 1)
            if (i === 1) {
                c.ss.error(`e${i}`)
            }
            c.ss.end()
        }
        let h = c.file().history
        assert.deepStrictEqual(h.map((v) => [v.state, v.durationMs, v.errMsg]), [['error', 2000, 'e1'], ['done', 3000, '']])
        assert.strictEqual(mk('nohist').ss.begin().history, undefined)
        //同一資料夾改以nHistory為0寫入: 不沿用前次之history(README: history為nHistory>0時之摘要)
        let c0 = WSysstate(`${T}/hist`, { now: () => c.ms, formatTime: iso })
        assert.strictEqual(c0.begin().history, undefined)
        assert.strictEqual(c.file().history, undefined)
    })

    it('onChange於每次寫入後以(next, prev)呼叫, 其拋錯忽略', function() {
        let calls = []
        let c = mk('onchange', {
            onChange: (n, p) => {
                calls.push([n.state, p.state])
                throw new Error('ignored')
            }
        })
        c.ss.begin()
        c.ss.end()
        assert.deepStrictEqual(calls, [['running', undefined], ['done', 'running']])
    })

    it('預設匯出掛有readSysstate、judgeStale、WSysstateAlarm(只有預設匯出, dist為UMD)', async function() {
        assert.deepStrictEqual([WSysstate.readSysstate === readSysstate, WSysstate.judgeStale === judgeStale, WSysstate.WSysstateAlarm === WSysstateAlarm], [true, true, true])
        let m = await import('../src/WSysstate.mjs')
        assert.deepStrictEqual(Object.keys(m), ['default'], '無具名匯出')
    })

    it('預設時間格式為本地時間之ISO 8601含時區位移; opt.now回傳無效即拋錯', function() {
        let ms = Date.parse('2026-11-29T04:05:06.789Z')
        let ss = WSysstate(`${T}/fmt`, { now: () => new Date(ms) })
        let s = ss.begin()
        assert.ok(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d[+-]\d\d:\d\d$/.test(s.time), s.time)
        assert.strictEqual(Date.parse(s.time), Math.floor(ms / 1000) * 1000)
        //opt.now為函數而回傳無效: 使用時拋錯
        assert.throws(() => WSysstate(`${T}/badnow`, { now: () => 'xx' }).begin(), /^Error: invalid opt\.now: must return a valid Date or milliseconds$/)
        assert.strictEqual(fs.existsSync(`${T}/badnow`), false, '拋錯先於寫檔')
    })

    it('憑證遮罩(D3): error、fail、skip之訊息寫入前遮憑證, 檔內與getRound皆不含密碼; history[].errMsg同', function() {
        let c = mk('mask', { nHistory: 3 })
        c.ss.begin()
        c.ss.error(new Error('connect ftp://user9:Pw9secret@host9/p failed'))
        //getRound之errMsgs已遮
        assert.deepStrictEqual(c.ss.getRound().errMsgs, ['connect ftp://***@host9/p failed'])
        c.ss.end()
        let raw = c.raw().toString('utf8')
        //R-SS-07: scheme://帳:密@主機 寫入後檔內無密碼
        assert.ok(!raw.includes('Pw9secret'), '檔內不含密碼')
        assert.strictEqual(c.file().errMsg, 'connect ftp://***@host9/p failed')
        assert.strictEqual(c.file().history[0].errMsg, 'connect ftp://***@host9/p failed')

        c.ss.skip('lock held by sftp://a2:Sk2secret@h2')
        assert.strictEqual(c.file().skipReason, 'lock held by sftp://***@h2')
        c.ss.begin()
        c.ss.fail({ msg: 'login password=Pf3secret' })
        assert.ok(!c.raw().toString('utf8').includes('Pf3secret'), 'fail之非字串訊息序列化後亦遮')

        //D5: wsemi共用語料之接線案T07(Bearer、token=、"password":、authorization: Basic)經本套件之error與skip寫出
        let t07 = diagCases.cases.find((v) => v.id === 'T07')
        let ctx = diagCases.mkCtx({})
        let src = 'h Bearer abc.def t token=xyz123 j {"password":"qq"} a authorization: Basic dXNlcjpwdw=='
        assert.strictEqual(t07.make(ctx), src, '語料T07之輸入未變')
        let exp = 'h Bearer *** t token=*** j {"password":"***"} a authorization: ***'
        c.ss.begin()
        c.ss.error(src)
        c.ss.end()
        assert.strictEqual(c.file().errMsg, exp)
        assert.strictEqual(t07.expect.check(c.file().errMsg), true)
        c.ss.skip(src)
        assert.strictEqual(c.file().skipReason, exp)
    })

    it('一般參數無效即同步拋錯(K2、P4): fdState、inp; inp無效時不寫檔、fail不記錄錯誤; readSysstate之fp無效拋錯(不當成不存在)', function() {
        for (let v of [undefined, '', null, 5, {}, ['a'], 'a\0b', revoked()]) {
            assert.throws(() => WSysstate(v), /^Error: invalid fdState: must (be a non-empty string|not contain a NUL character)$/)
        }
        for (let [v, msg] of BLANKS) {
            assert.throws(() => WSysstate(v), { message: `invalid fdState: ${msg}` })
        }
        let c = mk('inp')
        c.ss.begin({ a: 1 })
        let before = c.raw()
        for (let v of [5, 'x', ['a'], true, new Date(), revoked()]) {
            for (let f of [() => c.ss.begin(v), () => c.ss.update(v), () => c.ss.end(v), () => c.ss.skip('r', v), () => c.ss.fail('e-inp', v)]) {
                assert.throws(f, /^Error: invalid inp: must be an object$/)
            }
        }
        //無效時狀態檔位元組不變(V17), 本輪未記錄錯誤
        assert.ok(c.raw().equals(before), '狀態檔不變')
        assert.deepStrictEqual(c.ss.getRound(), { nErr: 0, errMsgs: [], running: true })
        //null、undefined視為未給
        c.ss.update(null)
        c.ss.end(undefined)
        assert.strictEqual(c.file().state, 'done')

        for (let v of [undefined, '', null, 5, {}, 'a\0b', revoked()]) {
            assert.throws(() => readSysstate(v), /^Error: invalid fp: must (be a non-empty string|not contain a NUL character)$/)
        }
        for (let [v, msg] of BLANKS) {
            assert.throws(() => readSysstate(v), { message: `invalid fp: ${msg}` })
        }
    })

    it('opt本身非一般物件即無效(V4); opt各鍵非預期者改用預設(K3), opt.debug為true時警告不含傳入之值', function() {
        for (let v of [5, 'x', ['a'], true, new Date(), revoked()]) {
            assert.throws(() => WSysstate(`${T}/v4`, v), /^Error: invalid opt: must be an object$/)
        }
        assert.strictEqual(fs.existsSync(`${T}/v4`), false)
        //undefined、null視為未給
        assert.strictEqual(WSysstate(`${T}/v4n`, null).fp, path.join(`${T}/v4n`, 'state.json'))

        //各鍵非預期: nErrKeep、errSep、errMsgMaxLen、nHistory、detectInterrupted、stateSkip、keepExtras、pretty、onChange皆改用預設(fn為寫入目標, 給了而無效即拒絕, 見〈opt.fn〉案)
        getOptReader.resetWarned()
        let logs = []
        let bad = { nErrKeep: 'x9', errSep: 7, errMsgMaxLen: -1, nHistory: 1.5, detectInterrupted: 'n', stateSkip: '', keepExtras: 'y', pretty: 1, onChange: 'z' }
        let c = mk('k3', { ...bad, debug: true, funLog: (msg) => logs.push(msg) })
        assert.strictEqual(path.basename(c.ss.fp), 'state.json')
        c.ss.begin({ a: 1 })
        for (let i = 0; i < 4; i++) {
            c.ss.error(`e${i}`)
        }
        c.ss.end()
        let s = c.file()
        //nErrKeep預設3、errSep預設'; '、nHistory預設0、pretty預設false(單行)
        assert.deepStrictEqual([s.errMsg, s.history, s.a], ['e1; e2; e3', undefined, undefined])
        assert.ok(!c.raw().toString('utf8').includes('\n'), 'pretty預設false')
        c.ss.skip('r')
        assert.strictEqual(c.file().state, 'skipped', 'stateSkip預設')
        //debug警告: 每鍵一則, 只含鍵名、種類與預設(不含傳入之值)
        assert.deepStrictEqual(logs.map((m) => m.replace(/:.*/, '')), Object.keys(bad).map((k) => `[w-sysstate WSysstate] invalid opt.${k}`))
        assert.ok(logs.every((m) => !m.includes('x9')), '警告不含傳入之值')
        //數字字串轉換後使用(K4、K7)
        let n = mk('k3s', { nErrKeep: '2', errMsgMaxLen: ' 5 ' })
        n.ss.begin()
        n.ss.error('aaa')
        n.ss.error('bbbbbb')
        n.ss.error('cc')
        n.ss.end()
        assert.strictEqual(n.file().errMsg, 'bb...')
    })

    //R-SS-08(寫入目標之路徑opt, 輸入參數之檢測機制§11): opt.fn決定寫入之檔, 給了而無效即拒絕; 依K3改用預設會靜默改寫同夾他任務之state.json
    //訊息依原因分三種(wsemi chkPath): 非字串或空字串、含NUL、其餘不為單一檔名者
    let RE_FN = /^Error: invalid opt\.fn: must (be a non-empty string|not contain a NUL character|be a single file or folder name \(no path separators, not '\.' or '\.\.', no control characters or <>:"\|\?\*, no trailing dot or space, not a Windows reserved device name\))$/
    let badFn = ['', 5, true, [], {}, ['a.json'], () => 'a.json', 'a/b.json', 'a\\b.json', '..\\x.json', '../x.json', '.', '..', 'a\0b', 'CON', 'nul.json', 'x.json.', 'x.json ', 'a:b.json', 'a?.json', 'C:\\x.json']

    it('opt.fn為寫入目標之檔名: 給了而無效(空字串、非字串、含路徑分隔字元、.、..、保留裝置名、含NUL等)即同步拋錯, 先於寫檔, 訊息不含傳入之值', function() {
        for (let [i, v] of [...badFn, revoked()].entries()) {
            assert.throws(() => WSysstate(`${T}/fn-throw`, { fn: v }), RE_FN, `case ${i}`)
        }
        assert.strictEqual(fs.existsSync(`${T}/fn-throw`), false, '拋錯先於寫檔')
        //各原因之訊息
        for (let [v, msg] of [['', 'must be a non-empty string'], [5, 'must be a non-empty string'], ['a\0b', 'must not contain a NUL character'], ['a/b.json', 'must be a single file or folder name (']]) {
            assert.throws(() => WSysstate(`${T}/fn-throw`, { fn: v }), (err) => err.message.startsWith(`invalid opt.fn: ${msg}`))
        }
        //V20: 訊息不含傳入之值
        assert.throws(() => WSysstate(`${T}/fn-throw`, { fn: '..\\SECRET-x.json' }), (err) => {
            assert.ok(RE_FN.test(`${err.name}: ${err.message}`) && !err.message.includes('SECRET'), '訊息不含傳入之值')
            return true
        })
        //opt.debug為true時亦不警告(嚴格讀取不警告, 直接拋錯)
        let logs = []
        assert.throws(() => WSysstate(`${T}/fn-throw`, { fn: '', debug: true, funLog: (m) => logs.push(m) }), RE_FN)
        assert.deepStrictEqual(logs, [])
    })

    it('opt.fn無效時不改寫同夾他任務之state.json, 也不寫到資料夾外或子資料夾(修前: 空字串、非字串改用state.json, ..\\x.json寫到上一層)', function() {
        let fd = `${T}/fn-harm/in`
        fs.mkdirSync(fd, { recursive: true })
        let other = '{"state":"done","nRun":7,"owner":"other-task"}'
        fs.writeFileSync(`${fd}/state.json`, other)
        //只取不涉及裝置名或目錄本身之值(修前版會真的寫入)
        let vs = ['', 5, true, [], {}, ['a.json'], () => 'a.json', 'a\0b', '..\\x.json', '../x.json', 'a/b.json', 'a\\b.json']
        for (let [i, v] of vs.entries()) {
            try {
                WSysstate(fd, { fn: v, now: () => t0, formatTime: iso }).begin({ by: 'm1' })
            }
            catch (err) {}
            assert.strictEqual(fs.readFileSync(`${fd}/state.json`, 'utf8'), other, `case ${i}: 同夾他任務之state.json不得被改寫`)
        }
        assert.deepStrictEqual(fs.readdirSync(fd), ['state.json'], '資料夾內無他檔、無子資料夾')
        assert.deepStrictEqual(fs.readdirSync(`${T}/fn-harm`), ['in'], '資料夾外無檔')
    })

    it('opt.fn為單一檔名(含中文、空白、無副檔名、點開頭)照常寫入該檔; null、undefined為未給(預設state.json)', function() {
        let fd = `${T}/fn-ok`
        let names = ['job-1.json', 'a b.json', '狀態.json', 'state', '.state.json', 'x.json.bak']
        for (let n of names) {
            let ss = WSysstate(fd, { fn: n, now: () => t0, formatTime: iso })
            assert.strictEqual(path.basename(ss.fp), n)
            ss.begin({ n })
        }
        for (let v of [undefined, null]) {
            assert.strictEqual(path.basename(WSysstate(fd, { fn: v }).fp), 'state.json')
        }
        assert.deepStrictEqual(fs.readdirSync(fd).sort(), [...names].sort())
        assert.strictEqual(JSON.parse(fs.readFileSync(`${fd}/狀態.json`, 'utf8')).n, '狀態.json')
    })

    //R-SS-08(V4、O1): opt與inp須為一般物件; 類別實例與Object.create(原型)非一般物件, 修前過檢測後各鍵靜默全取預設(opt)或附加欄位被丟棄(inp)
    class Cfg {
        constructor() {
            this.fn = 'x.json'
            this.nHistory = 2
        }
    }
    class Extra {
        constructor() {
            this.a = 1
        }
    }
    it('opt為類別實例或Object.create(原型)者即無效(非一般物件): 同步拋錯且不寫檔(修前: 各鍵靜默全取預設, 寫到state.json)', function() {
        for (let [i, v] of [new Cfg(), Object.create({ fn: 'x.json' }), Object.create(new Cfg())].entries()) {
            assert.throws(() => WSysstate(`${T}/m2`, v), /^Error: invalid opt: must be an object$/, `case ${i}`)
        }
        assert.strictEqual(fs.existsSync(`${T}/m2`), false)
        //無原型之物件與帶偽標籤(Symbol.toStringTag)之一般物件仍為一般物件
        assert.strictEqual(path.basename(WSysstate(`${T}/m2`, Object.create(null)).fp), 'state.json')
        assert.strictEqual(path.basename(WSysstate(`${T}/m2`, { [Symbol.toStringTag]: 'Array', fn: 'y.json' }).fp), 'y.json')
    })

    it('inp為類別實例或Object.create(原型)者即無效: 同步拋錯, 不寫檔, fail不記錄錯誤(修前: 附加欄位被丟棄而回成功)', function() {
        let c = mk('m2inp')
        c.ss.begin({ a: 1 })
        let before = c.raw()
        for (let v of [new Extra(), Object.create({ a: 1 }), Object.create(new Extra())]) {
            for (let f of [() => c.ss.begin(v), () => c.ss.update(v), () => c.ss.end(v), () => c.ss.skip('r', v), () => c.ss.fail('e-inp', v)]) {
                assert.throws(f, /^Error: invalid inp: must be an object$/)
            }
        }
        assert.ok(c.raw().equals(before), '狀態檔不變')
        assert.deepStrictEqual(c.ss.getRound(), { nErr: 0, errMsgs: [], running: true })
        //無原型之物件與帶偽標籤之一般物件仍有效, 附加欄位寫入
        c.ss.update(Object.assign(Object.create(null), { b: 2 }))
        assert.strictEqual(c.file().b, 2)
        c.ss.update({ [Symbol.toStringTag]: 'Array', c: 3 })
        assert.strictEqual(c.file().c, 3)
    })

    //M8: onChange之回傳為Promise而reject時, 不得成為未處理之rejection(JSDoc載其拋錯忽略)
    it('onChange為async函數或回傳Promise而reject(含延後reject、reject為null): 不成為未處理之rejection, 寫入與回呼之引數照常', async function() {
        let nCall = 0
        let types = [] //回呼內之斷言會被本套件之錯誤忽略而無法使測試失敗, 故只記錄, 回呼外再斷言
        let sigs = [] //延後reject者之完成訊號: 以事件(而非固定時間)確定reject已發生才收集
        let mkOn = (f) => (n, p) => {
            nCall++
            types.push([typeof n, typeof p]) //(next, prev)之副本
            return f(n, p)
        }
        let fs1 = [
            async() => {
                throw new Error('a-rej')
            },
            () => Promise.reject(new Error('p-rej')),
            () => Promise.reject(null),
            () => new Promise((_resolve, reject) => {
                sigs.push(new Promise((resolve) => {
                    setTimeout(() => {
                        reject(new Error('late-rej'))
                        resolve()
                    }, 1)
                }))
            }),
        ]
        let got = await collectUnhandled(async() => {
            for (let [i, f] of fs1.entries()) {
                let c = mk(`oc${i}`, { onChange: mkOn(f) })
                c.ss.begin()
                c.ss.end()
                assert.strictEqual(c.file().state, 'done')
                await Promise.all(sigs)
            }
        })
        assert.deepStrictEqual(got, [], '不得有未處理之rejection')
        assert.strictEqual(nCall, 8, '每次寫入皆呼叫onChange')
        assert.deepStrictEqual(types, Array(8).fill(['object', 'object']), '回呼收到(next, prev)兩個物件')
    })

    //M8: 自訂formatTime回傳非字串或空字串, 其值寫入時間欄(告警之since、notifiedAt、lastFailAt亦同; notifiedAt非字串即永被視為未通知而每輪重寄、無恢復通知)
    it('自訂formatTime回傳非非空字串(數字、空字串、null、undefined、Date、物件、布林)即於使用時拋錯, 先於寫檔; 自訂函數之拋錯照原樣傳出', function() {
        for (let [i, v] of [12345, '', null, undefined, new Date(t0), {}, true].entries()) {
            let c = mk(`ft${i}`, { formatTime: () => v })
            for (let f of [() => c.ss.begin(), () => c.ss.update(), () => c.ss.end(), () => c.ss.skip('r'), () => c.ss.fail('e')]) {
                assert.throws(f, /^Error: invalid opt\.formatTime: must return a non-empty string$/, `case ${i}`)
            }
            assert.strictEqual(fs.existsSync(c.ss.fp), false, '拋錯先於寫檔')
        }
        let c = mk('ft-own', {
            formatTime: () => {
                throw new Error('mine')
            },
        })
        assert.throws(() => c.ss.begin(), /^Error: mine$/)
    })

    //ST4: 整數類opt(rd.int)與舊寫法Number(rd(...iseint...))之結果相同(只差-0, 不可觀察); 預期值取自修前版之實測
    it('整數類opt之各種值(數字字串、前後空白、科學記號、非整數、進位字首、全形與阿拉伯數字、包裝物件等): 有效者轉換後使用、其餘改用預設(K3、K4、K7)', function() {
        let valid5 = [5, '5', ' 5 ', '+5', '5.0', '5e0', '0005', '\t5\n', '5.']
        let invalid = [undefined, null, 0, -0, '0', '-0', 5.5, -5, '0x5', '0b101', '', ' ', 'Infinity', '٥', '５', '5_0', true, false, [5], ['5'], {}, new Number(5), 5n, () => 5, Symbol('s'), '1e400', '.5', '--5', 2 ** 53, 1e21, '9007199254740993', NaN, Infinity] // eslint-disable-line no-new-wrappers
        let cases = [...valid5.map((v) => [v, 5]), ['1e1', 10], [1e1, 10], ...invalid.map((v) => [v, 3])]
        let nValid = 0
        for (let [i, [v, nExp]] of cases.entries()) {
            let c = mk('k4', { nErrKeep: v })
            c.ss.begin()
            for (let k = 0; k < 12; k++) {
                c.ss.error(`e${k}`)
            }
            c.ss.end()
            assert.strictEqual(c.file().errMsg.split('; ').length, nExp, `case ${i}`)
            nValid += nExp === 3 ? 0 : 1
        }
        assert.strictEqual(nValid, valid5.length + 2, '有效者(轉換結果不同於預設3)之案數')
        //min為0之鍵(nHistory): 0與'0'有效(不保留), 其餘如上
        let h = mk('k4h', { nHistory: '2' })
        for (let k = 0; k < 4; k++) {
            h.ss.begin()
            h.ss.end()
        }
        assert.strictEqual(h.file().history.length, 2)
    })

    //ST2: stateSkip(非空字串且不含NUL)之判定同wsemi chkPath基本款; 另不得為本套件自行寫入之狀態名
    it('stateSkip: 非空字串(含空白字串)有效, 空字串、含NUL、非字串、與保留狀態名(running、done、error)相同者改用預設skipped', function() {
        for (let [v, exp] of [[' ', ' '], ['x', 'x'], ['跳過', '跳過'], ['Done', 'Done'], ['running ', 'running '], ['', 'skipped'], ['a\0b', 'skipped'], [5, 'skipped'], [null, 'skipped'], [revoked(), 'skipped'], ['running', 'skipped'], ['done', 'skipped'], ['error', 'skipped']]) {
            let c = mk('st2', { stateSkip: v })
            c.ss.skip('r')
            assert.strictEqual(c.file().state, exp)
        }
    })

    it('stateSkip給保留狀態名: opt.debug為true時警告(不含傳入之值); 略過之後再begin不計為中斷(修前: 給running者下一輪多計一次失敗)', function() {
        getOptReader.resetWarned()
        let logs = []
        let c = mk('st2-running', { stateSkip: 'running', debug: true, funLog: (m) => logs.push(m) })
        c.ss.skip('locked')
        c.ss.begin()
        c.ss.end()
        assert.deepStrictEqual([c.file().nRun, c.file().nFail, c.file().nFailTotal], [1, 0, 0])
        assert.deepStrictEqual(logs, ['[w-sysstate WSysstate] invalid opt.stateSkip: must be a non-empty string other than running, done, error, using default \'skipped\''])
    })

    it('pretty: true時狀態檔縮排2格, 預設單行; 五個寫入方法皆同', function() {
        for (let pretty of [true, false]) {
            let c = mk(`pretty-${pretty}`, { pretty })
            for (let f of [(ss) => ss.begin(), (ss) => ss.update({ a: { b: 1 } }), (ss) => ss.end(), (ss) => ss.fail('e'), (ss) => ss.skip('r')]) {
                let o = f(c.ss)
                assert.strictEqual(c.raw().toString('utf8'), pretty ? JSON.stringify(o, null, 2) : JSON.stringify(o))
            }
        }
    })

    //R-SS-01: 函數不能寫入json; 名為toJSON者置於頂層會使整個狀態檔被其回傳值取代
    it('附加欄位之值為函數者(含名為toJSON者)不寫入, 其他欄位與保留欄位照常; 五個寫入方法與keepExtras皆同', function() {
        let inp = () => ({ a: 1, toJSON: () => ({ hijacked: true }), f: () => 1, b: { c: 2 } })
        let runs = [['begin', (ss) => ss.begin(inp()), 'running'], ['update', (ss) => ss.update(inp()), 'running'], ['end', (ss) => ss.end(inp()), 'done'], ['fail', (ss) => ss.fail('e', inp()), 'error'], ['skip', (ss) => ss.skip('r', inp()), 'skipped']]
        for (let keepExtras of [false, true]) {
            for (let [name, f, state] of runs) {
                let c = mk(`fnval-${name}-${keepExtras}`, { keepExtras })
                let s = f(c.ss)
                let o = c.file()
                assert.deepStrictEqual([o.state, o.a, o.b, Object.hasOwn(o, 'toJSON'), Object.hasOwn(o, 'f'), Object.hasOwn(o, 'hijacked')], [state, 1, { c: 2 }, false, false, false], name)
                assert.deepStrictEqual([s.state, Object.hasOwn(s, 'toJSON'), Object.hasOwn(s, 'f')], [state, false, false], `${name}之回傳值與檔案一致`)
            }
        }
    })

    it('附加欄位內巢狀物件自帶toJSON者依JSON標準(Date為字串、自訂者取其回傳值); 循環與BigInt拋錯而不更動原檔', function() {
        let c = mk('nested-json')
        c.ss.begin({ d: new Date(t0), n: { toJSON: () => 'nj' }, l: [{ toJSON: () => 7 }] })
        let o = c.file()
        assert.deepStrictEqual([o.d, o.n, o.l], [iso(new Date(t0)), 'nj', [7]])
        let raw = c.raw()
        let circ = { a: 1 }
        circ.self = circ
        for (let v of [{ x: circ }, { x: 5n }]) {
            for (let f of [() => c.ss.update(v), () => c.ss.end(v), () => c.ss.skip('r', v)]) {
                assert.throws(f, TypeError)
            }
        }
        assert.ok(c.raw().equals(raw), '狀態檔不變')
        assert.deepStrictEqual(fs.readdirSync(path.dirname(c.ss.fp)), ['state.json'], '不留暫存檔')
        assert.deepStrictEqual(c.ss.getRound(), { nErr: 0, errMsgs: [], running: true }, '本輪之內部狀態不變')
    })

    it('附加欄位之各鍵只讀一次(存取器每次回傳不同值者, 寫入者即判定時所讀者)', function() {
        let n = 0
        let inp = Object.defineProperty({}, 'v', {
            enumerable: true,
            get: () => {
                n++
                return n === 1 ? 'first' : () => 'x'
            }
        })
        let c = mk('read-once')
        c.ss.begin(inp)
        assert.deepStrictEqual([c.file().v, n], ['first', 1])
    })

})
