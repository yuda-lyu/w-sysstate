//寫檔原子(規則帳本R-SS-03、R-SS-09): 改名遇占用類錯誤之重試、其餘立即停止、失敗不留暫存且目標維持原內容; opt.retries之各值(預設3)
//以注入fs版(WSysstateCore、WSysstateAlarmCore, 經wsemi fsWriteTextAtomicCore)注入占用類錯誤; 對外之WSysstate、WSysstateAlarm固定用內建fs(接線案不用替身)
//資料夾一律於test/_tmp/atomic, 測完刪除
import fs from 'fs'
import path from 'path'
import assert from 'assert'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WSysstate from '../src/WSysstate.mjs'
import WSysstateAlarm from '../src/WSysstateAlarm.mjs'
import WSysstateCore from '../src/WSysstateCore.mjs'
import WSysstateAlarmCore from '../src/WSysstateAlarmCore.mjs'

let T = path.resolve('./test/_tmp/atomic')

//mkFs, 注入之fs: renameSync前nBusy次拋code(預設EPERM), 其餘委派內建fs; count回傳renameSync被呼叫之次數
let mkFs = (nBusy, code = 'EPERM') => {
    let n = 0
    return {
        readFileSync: fs.readFileSync,
        writeFileSync: fs.writeFileSync,
        mkdirSync: fs.mkdirSync,
        unlinkSync: fs.unlinkSync,
        lstatSync: fs.lstatSync,
        renameSync: (a, b) => {
            n++
            if (n <= nBusy) {
                let e = new Error(`busy-${n}`)
                e.code = code
                throw e
            }
            return fs.renameSync(a, b)
        },
        count: () => n,
    }
}

//isFsErr, 寫檔失敗所拋之錯誤: wsemi fsWriteTextAtomicCore把帶code之錯誤改為固定詞彙加錯誤碼(輸入參數之檢測機制V20, 不帶路徑), code保留
let isFsErr = (code) => (e) => e instanceof Error && e.code === code && e.message === `operation failed (code ${code})`

describe('寫檔原子與opt.retries', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    it('對外之WSysstate、WSysstateAlarm以內建fs寫入: 不留暫存檔(接線, 不用替身)', async function() {
        let ss = WSysstate(`${T}/real`)
        ss.begin()
        ss.end()
        //R-SS-03: 暫存檔改名取代目標, 資料夾內只剩目標檔
        assert.deepStrictEqual(fs.readdirSync(`${T}/real`), ['state.json'])
        assert.strictEqual(ss.read().state, 'done')
        let al = WSysstateAlarm(`${T}/real-al/state.json`)
        await al.round([])
        assert.deepStrictEqual(fs.readdirSync(`${T}/real-al`), ['state.json'])
        assert.strictEqual(typeof al.read().lastRunAt, 'string')
    })

    it('紀錄器: 改名遇占用類錯誤(EPERM、EBUSY、EACCES)重試, 用盡仍失敗拋錯且目標維持原內容、不留暫存檔; 非占用類錯誤不重試', function() {
        let fd = `${T}/busy`
        let ok = WSysstate(fd)
        ok.begin({ v: 'orig' })
        let raw = fs.readFileSync(ok.fp)
        for (let code of ['EPERM', 'EBUSY', 'EACCES']) {
            //前2次占用: 第3次成功(retries 3)
            let f1 = mkFs(2, code)
            WSysstateCore(fd, { retries: 3 }, f1).update({ v: code })
            assert.strictEqual(f1.count(), 3, `${code}: 占用2次後成功`)
            assert.strictEqual(ok.read().v, code)
        }
        raw = fs.readFileSync(ok.fp)
        //占用5次, retries 3: 共嘗試4次後拋錯, 錯誤為最後一次之錯誤
        let f2 = mkFs(5)
        assert.throws(() => WSysstateCore(fd, { retries: 3 }, f2).update({ v: 'never' }), isFsErr('EPERM'))
        assert.strictEqual(f2.count(), 4)
        assert.ok(fs.readFileSync(ok.fp).equals(raw), '用盡仍失敗時目標維持原內容')
        assert.deepStrictEqual(fs.readdirSync(fd), ['state.json'], '失敗時清除暫存檔')
        //非占用類錯誤: 只嘗試1次
        let f3 = mkFs(1, 'ENOSPC')
        assert.throws(() => WSysstateCore(fd, { retries: 3 }, f3).end(), isFsErr('ENOSPC'))
        assert.strictEqual(f3.count(), 1, '非占用類錯誤不重試')
        assert.ok(fs.readFileSync(ok.fp).equals(raw))
        assert.deepStrictEqual(fs.readdirSync(fd), ['state.json'])
    })

    it('暫存檔無法清除時, 拋出之錯誤附leftovers(只含檔名與固定訊息, 不含路徑), 指向實際留下之檔; 能清除者不附(紀錄器與告警皆同)', async function() {
        //改名與刪除皆失敗: 暫存檔留在目標所在資料夾
        let mkStuck = () => ({
            ...mkFs(99, 'ENOSPC'),
            unlinkSync: (p) => {
                throw Object.assign(new Error(`EACCES: denied, unlink '${p}'`), { code: 'EACCES' })
            },
        })
        let cases = [
            ['left-rec', async(fd, f) => WSysstateCore(fd, { retries: 0 }, f).begin()],
            ['left-al', async(fd, f) => WSysstateAlarmCore(`${fd}/state.json`, { retries: 0 }, f).round([])],
        ]
        for (let [name, run] of cases) {
            let fd = `${T}/${name}`
            let e1 = await run(fd, mkStuck()).then(() => null, (err) => err)
            assert.ok(isFsErr('ENOSPC')(e1), '主錯誤不變')
            let fns = fs.readdirSync(fd)
            assert.strictEqual(fns.length, 1, '鑑別前提: 確有殘留')
            assert.deepStrictEqual(e1.leftovers, [{ fn: fns[0], msg: 'operation failed (code EACCES)' }], name)
            fs.unlinkSync(`${fd}/${fns[0]}`)
            let e2 = await run(fd, mkFs(99, 'ENOSPC')).then(() => null, (err) => err)
            assert.ok(isFsErr('ENOSPC')(e2))
            assert.strictEqual(Object.hasOwn(e2, 'leftovers'), false, '無殘留者不帶此屬性')
            assert.deepStrictEqual(fs.readdirSync(fd), [])
        }
    })

    it('紀錄器: 寫檔失敗時本輪之錯誤保留(可再呼叫end), 不留副作用', function() {
        let fd = `${T}/keep`
        let f = mkFs(1, 'ENOSPC')
        let ss = WSysstateCore(fd, {}, f)
        ss.error('e-keep')
        assert.throws(() => ss.end(), isFsErr('ENOSPC'))
        //寫檔失敗: 本輪之錯誤仍在, 再呼叫end即寫出
        assert.deepStrictEqual(ss.getRound().errMsgs, ['e-keep'])
        let s = ss.end()
        assert.deepStrictEqual([s.state, s.errMsg, WSysstate(fd).read().errMsg], ['error', 'e-keep', 'e-keep'])
    })

    it('opt.retries之各值: 未給、null與非預期者(-1、1.5、x、true、包裝物件)為預設3; 0不重試; 2與數字字串2重試2次(紀錄器與告警皆同)', async function() {
        getOptReader.resetWarned()
        let logs = []
        let cases = [
            [undefined, 4], [null, 4], [-1, 4], [1.5, 4], ['x', 4], [true, 4], [new Number(2), 4], // eslint-disable-line no-new-wrappers
            [0, 1], [2, 3], ['2', 3], [5, 6],
        ]
        for (let [retries, nExp] of cases) {
            let f = mkFs(99)
            let opt = retries === undefined ? {} : { retries }
            assert.throws(() => WSysstateCore(`${T}/r`, { ...opt, debug: true, funLog: (m) => logs.push(m) }, f).begin(), isFsErr('EPERM'))
            assert.strictEqual(f.count(), nExp, `紀錄器 retries=${String(retries)}`)
            let fa = mkFs(99)
            await assert.rejects(() => WSysstateAlarmCore(`${T}/ra/state.json`, opt, fa).round([]), isFsErr('EPERM'))
            assert.strictEqual(fa.count(), nExp, `告警 retries=${String(retries)}`)
        }
        //非預期之retries於opt.debug為true時警告(同鍵每行程一次), 不含傳入之值
        assert.deepStrictEqual(logs, ['[w-sysstate WSysstate] invalid opt.retries: must be a non-negative integer, using default 3'])
        assert.deepStrictEqual(fs.readdirSync(`${T}/r`), [], '失敗不留暫存檔')
    })

    it('告警: 寄送前之寫入失敗即reject且不呼叫send; 目標維持原內容', async function() {
        let fp = `${T}/al/state.json`
        let al = WSysstateAlarm(fp)
        await al.round([{ key: 'k1', title: 't1' }], { send: null })
        let raw = fs.readFileSync(fp)
        let nSend = 0
        let f = mkFs(1, 'EIO')
        let send = async() => {
            nSend++
            return true
        }
        await assert.rejects(() => WSysstateAlarmCore(fp, {}, f).round([{ key: 'k1', title: 't1' }], { send }), isFsErr('EIO'))
        assert.strictEqual(nSend, 0, '寄送前先寫入, 失敗即不寄')
        assert.ok(fs.readFileSync(fp).equals(raw))
        assert.deepStrictEqual(fs.readdirSync(path.dirname(fp)), ['state.json'])
    })

})
