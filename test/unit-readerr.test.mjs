//狀態檔讀取之暫時錯誤(非ENOENT)不得當成「不存在」而覆寫(規則帳本R-SS-08〈讀取失敗〉): 寫入類之方法(紀錄器begin、update、end、fail、skip, 告警round)拋錯、不寫檔; 讀取類(read、isDue)仍回{}
//以注入fs版(WSysstateCore、WSysstateAlarmCore)注入讀檔錯誤; 資料夾一律於test/_tmp/readerr, 測完刪除
import fs from 'fs'
import path from 'path'
import assert from 'assert'
import WSysstate from '../src/WSysstate.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'
import readSysstate from '../src/readSysstate.mjs'
import WSysstateCore from '../src/WSysstateCore.mjs'
import WSysstateAlarmCore from '../src/WSysstateAlarmCore.mjs'

let T = path.resolve('./test/_tmp/readerr')
let t0 = Date.parse('2026-11-29T04:00:00Z')
let iso = (d) => d.toISOString()

//mkErr, 帶code之讀檔錯誤(訊息含路徑, 以驗證對外之錯誤已遮)
let mkErr = (code, fp) => Object.assign(new Error(`${code}: operation failed, open '${fp}'`), { code })

//mkFs, 注入之fs: readFileSync對目標檔(fp)於st.on為true時拋出thrown, 其餘委派內建fs; st.nWrite記寫入類方法(writeFileSync、mkdirSync、renameSync)之呼叫次數
let mkFs = (fp, thrown) => {
    let st = { on: true, nRead: 0, nWrite: 0 }
    return {
        st,
        readFileSync: (p, ...a) => {
            if (p === fp) {
                st.nRead++
                if (st.on) {
                    throw thrown
                }
            }
            return fs.readFileSync(p, ...a)
        },
        writeFileSync: (...a) => {
            st.nWrite++
            return fs.writeFileSync(...a)
        },
        mkdirSync: (...a) => {
            st.nWrite++
            return fs.mkdirSync(...a)
        },
        renameSync: (...a) => {
            st.nWrite++
            return fs.renameSync(...a)
        },
        unlinkSync: fs.unlinkSync,
        lstatSync: fs.lstatSync,
    }
}

//isReadErr, 讀檔失敗所拋之錯誤: wsemi把帶code之錯誤改為固定詞彙加錯誤碼(不帶路徑), code保留
let isReadErr = (code) => (e) => e instanceof Error && e.code === code && e.message === `operation failed (code ${code})` && !e.message.includes(T)

let CODES = ['EBUSY', 'EACCES', 'EPERM', 'EIO', 'EISDIR', 'EMFILE', 'ENOTDIR']

describe('讀狀態檔遇非ENOENT之錯誤', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    it('紀錄器: begin、update、end、fail、skip遇非ENOENT之讀檔錯誤即拋錯(已遮), 不寫檔、狀態檔不變、本輪之錯誤保留; 恢復後接續原計數(不歸零)', function() {
        let fd = `${T}/rec`
        let fp = path.join(fd, 'state.json')
        fs.mkdirSync(fd, { recursive: true })
        let orig = '{"state":"error","nRun":5,"nFail":2,"nFailTotal":4,"errMsg":"prev","timeLastErr":"2026-11-29T03:00:00.000Z"}'
        for (let code of CODES) {
            fs.writeFileSync(fp, orig)
            let f = mkFs(fp, mkErr(code, fp))
            let ss = WSysstateCore(fd, { now: () => t0, formatTime: iso }, f)
            assert.strictEqual(ss.error('keep-1'), 1)
            for (let fn of [() => ss.begin({ a: 1 }), () => ss.update({ a: 1 }), () => ss.end({ a: 1 }), () => ss.fail('e-2', { a: 1 }), () => ss.skip('r', { a: 1 })]) {
                assert.throws(fn, isReadErr(code), code)
            }
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), orig, `${code}: 狀態檔不變`)
            assert.strictEqual(f.st.nWrite, 0, `${code}: 不嘗試寫入`)
            assert.deepStrictEqual(fs.readdirSync(fd), ['state.json'], `${code}: 不留暫存檔`)
            //本輪之錯誤保留(fail之錯誤已記入, 同寫檔失敗之處置)
            assert.deepStrictEqual(ss.getRound().errMsgs, ['keep-1', 'e-2'], `${code}: 本輪之錯誤保留`)
            //read()為讀取類: 讀不到回{}, 不拋錯
            assert.deepStrictEqual(ss.read(), {}, `${code}: read()回{}`)
            //恢復後接續原計數
            f.st.on = false
            let s = ss.end({ a: 2 })
            assert.deepStrictEqual([s.state, s.nRun, s.nFail, s.nFailTotal, s.errMsg, s.a], ['error', 6, 3, 5, 'keep-1; e-2', 2], `${code}: 接續原計數`)
            assert.deepStrictEqual(JSON.parse(fs.readFileSync(fp, 'utf8')).nRun, 6)
        }
    })

    it('紀錄器: 讀檔拋出非Error之值(字串、null)亦非ENOENT, 照樣拋錯而不覆寫; 拋出之錯誤無code者(如TypeError)亦然', function() {
        let fd = `${T}/rec-odd`
        let fp = path.join(fd, 'state.json')
        fs.mkdirSync(fd, { recursive: true })
        let orig = '{"state":"done","nRun":9}'
        //讀取其code即拋錯之錯誤(存取器拋錯、已撤銷之Proxy、get陷阱拋錯)亦非ENOENT: 判定不得拋出非預期之錯誤、不得當成不存在
        let codeGetterThrows = () => {
            let e = new Error('g')
            Object.defineProperty(e, 'code', {
                get() {
                    throw new Error('getter boom')
                },
            })
            return e
        }
        let revoked = () => {
            let p = Proxy.revocable(new Error('r'), {})
            p.revoke()
            return p.proxy
        }
        let trapThrows = () => new Proxy(new Error('t'), {
            get() {
                throw new Error('trap boom')
            },
        })
        let cases = [
            ['string', 'boom-string'], ['null', null], ['undefined', undefined], ['TypeError', new TypeError('type-err')],
            ['code=5', Object.assign(new Error('x'), { code: 5 })], ['code=enoent(小寫)', Object.assign(new Error('y'), { code: 'enoent' })],
            ['code存取器拋錯', codeGetterThrows()], ['已撤銷之Proxy', revoked()], ['get陷阱拋錯之Proxy', trapThrows()],
        ]
        for (let [name, thrown] of cases) {
            fs.writeFileSync(fp, orig)
            let f = mkFs(fp, thrown)
            let ss = WSysstateCore(fd, { now: () => t0, formatTime: iso }, f)
            assert.throws(() => ss.begin(), (e) => e instanceof Error, name)
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), orig, name)
            assert.strictEqual(f.st.nWrite, 0, name)
        }
    })

    it('紀錄器: ENOENT(目標不存在)視為不存在, 自空狀態起算; 損毀之內容仍自0起算(載明行為不變)', function() {
        let fd = `${T}/rec-enoent`
        let fp = path.join(fd, 'state.json')
        let f = mkFs(fp, mkErr('ENOENT', fp))
        let ss = WSysstateCore(fd, { now: () => t0, formatTime: iso }, f)
        ss.begin()
        let s = ss.end()
        assert.deepStrictEqual([s.state, s.nRun, s.nFail], ['done', 1, 0])
        assert.ok(f.st.nWrite > 0)
        //損毀
        let fd2 = `${T}/rec-bad`
        fs.mkdirSync(fd2, { recursive: true })
        fs.writeFileSync(path.join(fd2, 'state.json'), '{bad')
        let ss2 = WSysstate(fd2, { now: () => t0, formatTime: iso })
        ss2.begin()
        assert.strictEqual(ss2.end().nRun, 1)
    })

    it('告警: round遇非ENOENT之讀檔錯誤即reject(已遮), 不寫檔、不呼叫send、狀態檔不變(修前: 當成空狀態, 已通知之事項被重複通知並覆寫); read()回{}、isDue()視為到期; 恢復後照常', async function() {
        let fp = `${T}/al/state.json`
        let al0 = WSysstateAlarm(fp, { formatTime: iso })
        let n0 = 0
        let send0 = async() => {
            n0++
            return true
        }
        await al0.round([{ key: 'k1', title: 't1' }], { now: t0, send: send0 })
        assert.strictEqual(n0, 1)
        let orig = fs.readFileSync(fp, 'utf8')
        for (let code of CODES) {
            fs.writeFileSync(fp, orig)
            let f = mkFs(fp, mkErr(code, fp))
            let al = WSysstateAlarmCore(fp, { formatTime: iso }, f)
            let nSend = 0
            let send = async() => {
                nSend++
                return true
            }
            await assert.rejects(() => al.round([{ key: 'k1', title: 't1' }], { now: t0 + 60000, send }), isReadErr(code), code)
            assert.strictEqual(nSend, 0, `${code}: 不呼叫send`)
            assert.strictEqual(fs.readFileSync(fp, 'utf8'), orig, `${code}: 狀態檔不變`)
            assert.strictEqual(f.st.nWrite, 0, `${code}: 不嘗試寫入`)
            assert.deepStrictEqual(al.read(), {}, `${code}: read()回{}`)
            assert.strictEqual(al.isDue(1000, t0 + 60000), true, `${code}: isDue視為到期`)
            //恢復後: 已通知之事項不重複通知
            f.st.on = false
            let r = await al.round([{ key: 'k1', title: 't1' }], { now: t0 + 60000, send })
            assert.deepStrictEqual([r.reason, nSend], ['nothing', 0], `${code}: 恢復後照常`)
        }
        assert.deepStrictEqual(fs.readdirSync(path.dirname(fp)), ['state.json'])
    })

    it('告警: ENOENT視為不存在, 自空狀態起算; 損毀之內容仍自空起算(載明行為不變)', async function() {
        let fp = `${T}/al-enoent/state.json`
        let f = mkFs(fp, mkErr('ENOENT', fp))
        let al = WSysstateAlarmCore(fp, { formatTime: iso }, f)
        let r = await al.round([{ key: 'k1' }], { now: t0, send: async() => true })
        assert.deepStrictEqual([r.reason, r.sent], ['sent', true])
        fs.writeFileSync(fp, '{bad')
        let r2 = await WSysstateAlarm(fp, { formatTime: iso }).round([{ key: 'k1' }], { now: t0, send: async() => true })
        assert.deepStrictEqual([r2.reason, r2.sent], ['sent', true])
    })

    //R-SS-08: 編輯器或其他工具另存時加上之檔首BOM不是損毀
    it('狀態檔帶檔首BOM者照常讀取: 紀錄器之計數與告警之已通知狀態不歸零, read、readSysstate、isDue一致; 兩個BOM仍為損毀', async function() {
        let BOM = '\ufeff'
        let fd = `${T}/bom`
        let ss = WSysstate(fd, { now: () => t0, formatTime: iso })
        for (let i = 0; i < 3; i++) {
            ss.begin()
            ss.fail(`e${i}`)
        }
        let txt = fs.readFileSync(ss.fp, 'utf8')
        fs.writeFileSync(ss.fp, BOM + txt)
        assert.deepStrictEqual(readSysstate(ss.fp), JSON.parse(txt))
        assert.deepStrictEqual(ss.read(), JSON.parse(txt))
        ss.begin()
        let s = ss.fail('e3')
        assert.deepStrictEqual([s.nRun, s.nFail, s.nFailTotal], [4, 4, 4])
        assert.strictEqual(fs.readFileSync(ss.fp, 'utf8').startsWith(BOM), false, '寫出者不帶BOM')

        let fp = `${fd}/al.json`
        let al = WSysstateAlarm(fp, { formatTime: iso })
        let n = 0
        let send = async() => {
            n++
            return true
        }
        await al.round([{ key: 'k1' }], { now: t0, send })
        let txtAl = fs.readFileSync(fp, 'utf8')
        fs.writeFileSync(fp, BOM + txtAl)
        assert.deepStrictEqual(al.read(), JSON.parse(txtAl))
        assert.strictEqual(al.isDue(60000, t0 + 1000), false, '前次評估之時間讀得到')
        assert.deepStrictEqual([(await al.round([{ key: 'k1' }], { now: t0 + 1000, send })).reason, n], ['nothing', 1], '已通知者不重複通知')

        fs.writeFileSync(ss.fp, BOM + BOM + txt)
        assert.deepStrictEqual(readSysstate(ss.fp), {}, '只去除一個')
    })

    //R-SS-05: 狀態檔之事項或待寄恢復遭外部改壞者只略去壞的那幾項; 修前每輪皆拋錯(TypeError), 告警自此失效
    it('告警: 狀態檔之active或pendingRecover含非物件之項、項內自帶異值key者, round照常評估並寫回, 完好之項不受影響', async function() {
        for (let [name, active, pend, expKeys, expRec] of [
            ['active之項為null、字串、陣列', { a: null, b: 'x', c: [1], ok: { title: 't', since: 's', notifiedAt: 'n', nMiss: 0 } }, [], ['ok'], []],
            ['項內自帶異值key', { ok: { key: 'other', title: 't', since: 's', notifiedAt: '', nMiss: 0 } }, [], ['ok'], []],
            ['pendingRecover含null、字串', { ok: { title: 't', since: 's', notifiedAt: 'n', nMiss: 0 } }, [null, 'x', { key: 'r', title: 'tr', reason: 'recovered', at: 'a' }], ['ok'], ['r']],
            ['active為陣列', [1], {}, ['ok'], []],
        ]) {
            let fp = `${T}/broken-item/state.json`
            fs.mkdirSync(path.dirname(fp), { recursive: true })
            fs.writeFileSync(fp, JSON.stringify({ active, pendingRecover: pend }))
            let al = WSysstateAlarm(fp, { formatTime: iso, nMissRecover: 3 })
            let got = []
            let send = async({ toNotify, recovers }) => {
                got.push(recovers.map((v) => v.key))
                return [...toNotify, ...recovers].every((v) => v.title !== '')
            }
            let r = await al.round([{ key: 'ok', title: 't2' }], { now: t0, send })
            assert.ok(['nothing', 'sent'].includes(r.reason), `${name}: ${r.reason}`)
            assert.deepStrictEqual(Object.keys(al.read().active), expKeys, name)
            assert.ok(!('key' in al.read().active.ok), name)
            assert.deepStrictEqual(got.flat(), expRec, name)
            assert.strictEqual((await al.round([], { now: t0 + 1, send })).nActive, 1, `${name}: 其後之輪照常`)
        }
    })

    //讀取類(readSysstate)不變: 讀不到(不存在、目錄(EISDIR)、損毀)回{}而不拋錯; 若誤改為嚴格讀取(拋錯)此案轉紅
    it('readSysstate(讀取類): 不存在、路徑為目錄、損毀皆回{}, 不拋錯', function() {
        let fd = `${T}/rs`
        fs.mkdirSync(`${fd}/isdir`, { recursive: true })
        fs.writeFileSync(`${fd}/bad.json`, '{bad')
        fs.writeFileSync(`${fd}/ok.json`, '{"state":"done","nRun":3}')
        assert.deepStrictEqual(readSysstate(`${fd}/none.json`), {})
        assert.deepStrictEqual(readSysstate(`${fd}/isdir`), {})
        assert.deepStrictEqual(readSysstate(`${fd}/bad.json`), {})
        assert.strictEqual(readSysstate(`${fd}/ok.json`).nRun, 3)
    })

})
