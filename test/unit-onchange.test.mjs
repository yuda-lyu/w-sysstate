//onChange內再呼叫同一紀錄器之各方法(規則帳本R-SS-03): 檔案、內層回傳值、外層回傳值、getRound四者一致, 通知依寫入先後
//資料夾一律於test/_tmp/onchange, 測完刪除
import fs from 'fs'
import path from 'path'
import assert from 'assert/strict'
import WSysstate from '../src/WSysstate.mjs'
import WSysstateCore from '../src/WSysstateCore.mjs'

let T = path.resolve('./test/_tmp/onchange')
let t0 = Date.parse('2026-11-29T04:00:00Z')
let iso = (d) => d.toISOString()

let outers = {
    begin: (ss) => ss.begin({ by: 'outer' }),
    update: (ss) => ss.update({ by: 'outer' }),
    end: (ss) => ss.end({ by: 'outer' }),
    fail: (ss) => ss.fail('e-outer', { by: 'outer' }),
    skip: (ss) => ss.skip('r-outer', { by: 'outer' }),
}
let inners = {
    begin: (ss) => ss.begin({ by: 'inner' }),
    update: (ss) => ss.update({ by: 'inner' }),
    error: (ss) => ss.error('e-inner'),
    end: (ss) => ss.end({ by: 'inner' }),
    fail: (ss) => ss.fail('e-inner', { by: 'inner' }),
    skip: (ss) => ss.skip('r-inner', { by: 'inner' }),
    getRound: (ss) => ss.getRound(),
    read: (ss) => ss.read(),
}

//應然: 前提為已begin且記一則錯誤e0; 各格為外層寫入後, 於其onChange內呼叫內層一次之後之[檔案state, nRun, nFail, getRound之nErr, running]
//外層已完成換輪, 故內層一律在新狀態上執行: 等同於外層返回後才呼叫內層
let table = {
    begin: { //前次為running, 外層先計一輪中斷
        begin: ['running', 2, 2, 0, true],
        update: ['running', 1, 1, 0, true],
        error: ['running', 1, 1, 1, true],
        end: ['done', 2, 0, 0, false],
        fail: ['error', 2, 2, 0, false],
        skip: ['skipped', 1, 1, 0, false],
        getRound: ['running', 1, 1, 0, true],
        read: ['running', 1, 1, 0, true],
    },
    update: { //仍在輪中, e0保留
        begin: ['running', 1, 1, 0, true],
        update: ['running', 0, 0, 1, true],
        error: ['running', 0, 0, 2, true],
        end: ['error', 1, 1, 0, false],
        fail: ['error', 1, 1, 0, false],
        skip: ['skipped', 0, 0, 0, false],
        getRound: ['running', 0, 0, 1, true],
        read: ['running', 0, 0, 1, true],
    },
    end: { //e0已計入外層, 不得再計入內層
        begin: ['running', 1, 1, 0, true],
        update: ['running', 1, 1, 0, false],
        error: ['error', 1, 1, 1, false],
        end: ['done', 2, 0, 0, false],
        fail: ['error', 2, 2, 0, false],
        skip: ['skipped', 1, 1, 0, false],
        getRound: ['error', 1, 1, 0, false],
        read: ['error', 1, 1, 0, false],
    },
    fail: {
        begin: ['running', 1, 1, 0, true],
        update: ['running', 1, 1, 0, false],
        error: ['error', 1, 1, 1, false],
        end: ['done', 2, 0, 0, false],
        fail: ['error', 2, 2, 0, false],
        skip: ['skipped', 1, 1, 0, false],
        getRound: ['error', 1, 1, 0, false],
        read: ['error', 1, 1, 0, false],
    },
    skip: { //不計入nRun, 本輪之錯誤清空
        begin: ['running', 0, 0, 0, true],
        update: ['running', 0, 0, 0, false],
        error: ['skipped', 0, 0, 1, false],
        end: ['done', 1, 0, 0, false],
        fail: ['error', 1, 1, 0, false],
        skip: ['skipped', 0, 0, 0, false],
        getRound: ['skipped', 0, 0, 0, false],
        read: ['skipped', 0, 0, 0, false],
    },
}

//run, 前提: 已begin(t0)且記一則錯誤; nested為true者於外層之onChange內呼叫內層, 否則外層返回後才呼叫
let run = (name, o, i, nested) => {
    let ms = t0
    let on = null
    let ss = WSysstate(`${T}/${name}`, { now: () => ms, formatTime: iso, nHistory: 5, onChange: () => on !== null && on() })
    ss.begin()
    ss.error('e0')
    ms = t0 + 1000
    let rInner = null
    let inner = () => {
        on = null //只呼叫一次
        ms = t0 + 1500
        rInner = inners[i](ss)
    }
    if (nested) {
        on = inner
    }
    let rOuter = outers[o](ss)
    if (!nested) {
        inner()
    }
    return { file: JSON.parse(fs.readFileSync(ss.fp, 'utf8')), rOuter, rInner, round: ss.getRound() }
}

describe('onChange內再呼叫同一紀錄器', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })

    for (let o of Object.keys(outers)) {
        for (let i of Object.keys(inners)) {
            it(`${o}之onChange內呼叫${i}: 結果同外層返回後才呼叫`, function() {
                let a = run(`${o}-${i}-n`, o, i, true)
                assert.deepEqual([a.file.state, a.file.nRun, a.file.nFail, a.round.nErr, a.round.running], table[o][i])
                assert.deepEqual(a, run(`${o}-${i}-s`, o, i, false), '檔案、外層回傳值、內層回傳值、getRound')
                //外層回傳其自己所寫者; 內層為寫入類者其回傳即檔案之內容
                assert.equal(a.rOuter.by, 'outer')
                if (!['error', 'getRound'].includes(i)) {
                    assert.deepEqual(a.rInner, a.file)
                }
            })
        }
    }

    it('通知依寫入先後: 內層寫入之通知排在外層之通知完成之後, 不插入其中; 各則之前次狀態相接', function() {
        let logs = []
        let ss = WSysstate(`${T}/order`, {
            now: () => t0,
            formatTime: iso,
            onChange: (next, prev) => {
                logs.push(`${prev.state}>${next.state} 起`)
                if (next.state === 'running' && next.step === undefined) {
                    ss.update({ step: 1 })
                    ss.end()
                }
                logs.push(`${prev.state}>${next.state} 訖`)
            },
        })
        ss.begin()
        assert.deepEqual(logs, ['undefined>running 起', 'undefined>running 訖', 'running>running 起', 'running>running 訖', 'running>done 起', 'running>done 訖'])
    })

    it('五個寫入方法之通知皆帶寫入後與寫入前之完整狀態', function() {
        for (let k of Object.keys(outers)) {
            let got = []
            let ss = WSysstate(`${T}/both-${k}`, { now: () => t0, formatTime: iso, onChange: (...v) => got.push(v) })
            ss.fail('e0', { by: 'before' })
            let prev = ss.read()
            let r = outers[k](ss)
            assert.deepEqual(got.slice(1), [[r, prev]], k)
        }
    })

    it('onChange收到之兩份為複本: 改寫不影響檔案、回傳值、後續各則之通知與下一次寫入', function() {
        let got = []
        let ss = WSysstate(`${T}/copy`, {
            now: () => t0,
            formatTime: iso,
            keepExtras: true,
            onChange: (next, prev) => {
                got.push([next.state, next.o.a, prev.state])
                if (got.length === 1) {
                    ss.update()
                }
                next.state = 'x'
                next.o.a = 99
                prev.state = 'y'
            },
        })
        let r = ss.begin({ o: { a: 1 } })
        assert.deepEqual([r.state, r.o.a, ss.read().state, ss.read().o.a], ['running', 1, 'running', 1])
        ss.end()
        assert.deepEqual(got, [['running', 1, undefined], ['running', 1, 'running'], ['done', 1, 'running']])
    })

    it('onChange拋錯不影響其內已寫入者之通知, 亦不影響其後之寫入與通知', function() {
        let states = []
        let ss = WSysstate(`${T}/throw`, {
            onChange: (next) => {
                states.push(next.state)
                if (next.state === 'running') {
                    ss.end()
                }
                throw new Error('ignored')
            },
        })
        ss.begin()
        assert.deepEqual(states, ['running', 'done'])
        ss.skip('r')
        assert.deepEqual(states, ['running', 'done', 'skipped'])
    })

    it('寫檔失敗者不換內部狀態亦不通知; onChange內之寫入失敗不影響外層', function() {
        let bFail = false
        let f = {
            readFileSync: fs.readFileSync,
            writeFileSync: fs.writeFileSync,
            mkdirSync: fs.mkdirSync,
            unlinkSync: fs.unlinkSync,
            lstatSync: fs.lstatSync,
            renameSync: (a, b) => {
                if (bFail) {
                    throw Object.assign(new Error('full'), { code: 'ENOSPC' })
                }
                return fs.renameSync(a, b)
            },
        }
        let states = []
        let errs = []
        let ss = WSysstateCore(`${T}/fail`, {
            now: () => t0,
            onChange: (next) => {
                states.push(next.state)
                bFail = next.state === 'error'
                if (bFail) {
                    try {
                        ss.begin()
                    }
                    catch (err) {
                        errs.push(err.code)
                    }
                    bFail = false
                }
            },
        }, f)
        ss.begin()
        ss.error('e1')
        bFail = true
        assert.throws(() => ss.end(), (err) => err.code === 'ENOSPC')
        assert.deepEqual([ss.getRound(), states], [{ nErr: 1, errMsgs: ['e1'], running: true }, ['running']])
        bFail = false
        let r = ss.end()
        assert.deepEqual([r.state, ss.read().state, ss.getRound(), states, errs], ['error', 'error', { nErr: 0, errMsgs: [], running: false }, ['running', 'error'], ['ENOSPC']])
    })

})
