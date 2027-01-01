//相對路徑於建立當下定案(規則帳本R-SS-13): 建立後切換工作目錄者, 讀寫仍在建立當下所指之檔, 他處同名檔不變
//切換工作目錄只在子行程(test/tools/cwdRunner.mjs)內; 資料夾一律於test/_tmp/cwd, 測完刪除
import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import assert from 'assert/strict'
import * as util from '../src/_util.mjs'

let { toAbsPath } = util
let T = path.resolve('./test/_tmp/cwd')
let fpRunner = path.resolve('./test/tools/cwdRunner.mjs')
let t0 = Date.parse('2026-11-29T04:00:00Z')

//stA, stB, 甲乙兩夾同名狀態檔之初始內容: 計數、上次評估時間與事項皆不同, 讀到哪一份看得出來
let stA = { state: 'done', nRun: 5, lastRunMs: t0, active: { old: { since: 'a', notifiedAt: 'a', nMiss: 0 } } }
let stB = { state: 'done', nRun: 50, lastRunMs: t0 - 86400000, active: { other: { since: 'b', notifiedAt: 'b', nMiss: 0 } } }

//run, 建甲乙兩夾(bB為false者乙夾為空)後於甲夾起子行程執行情境, 回傳{ res, a(甲夾之狀態檔內容) }, 並斷言乙夾前後不變
let nRun = 0
let run = (name, { mode = '', bB = true } = {}) => {
    let fdA = `${T}/${nRun}/a`
    let fdB = `${T}/${nRun}/b`
    nRun++
    fs.mkdirSync(`${fdA}/job`, { recursive: true })
    fs.mkdirSync(fdB, { recursive: true })
    fs.writeFileSync(`${fdA}/job/state.json`, JSON.stringify(stA))
    if (bB) {
        fs.mkdirSync(`${fdB}/job`)
        fs.writeFileSync(`${fdB}/job/state.json`, JSON.stringify(stB))
    }
    let r = spawnSync(process.execPath, [fpRunner, name, fdB, mode], { cwd: fdA, encoding: 'utf8', windowsHide: true, timeout: 30000 })
    assert.equal(r.status, 0, r.stderr)
    if (bB) {
        assert.equal(fs.readFileSync(`${fdB}/job/state.json`, 'utf8'), JSON.stringify(stB), '乙夾之同名檔不變')
        assert.deepEqual(fs.readdirSync(`${fdB}/job`), ['state.json'], '乙夾沒有多出之檔')
    }
    else {
        assert.deepEqual(fs.readdirSync(fdB), [], '乙夾沒有多出之檔')
    }
    return { res: JSON.parse(r.stdout), a: JSON.parse(fs.readFileSync(`${fdA}/job/state.json`, 'utf8')), fdA }
}

describe('相對路徑於建立當下定案', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    })

    for (let bB of [true, false]) {
        let s = bB ? '他處有同名檔' : '他處沒有同名檔'

        it(`紀錄器: 建立後切換工作目錄, 各寫入方法與read仍用建立當下所指之檔(${s}); fp為所給之原字串`, function() {
            let { res, a } = run('recorder', { bB })
            assert.deepEqual(res, { fp: path.join('job', 'state.json'), nRun0: 5, nRuns: [6, 7, 7], read: 'skipped' })
            assert.deepEqual([a.state, a.nRun, a.nFail, a.skipReason], ['skipped', 7, 2, 'lock'])
        })

        it(`告警: 建立後切換工作目錄, read、isDue與各輪round仍用建立當下所指之檔(${s}); fp為所給之原字串`, function() {
            let { res, a } = run('alarm', { bB })
            assert.deepEqual(res, { fp: 'job/state.json', active0: ['old'], due: [false, true], sent: ['new'], reasons: ['sent', 'nothing'] })
            assert.deepEqual([Object.keys(a.active), a.lastRunMs], [['old', 'new'], t0 + 2])
        })

        it(`告警: 排隊期間切換工作目錄, 輪到時仍寫入建立當下所指之檔(${s})`, function() {
            let { res, a } = run('queued', { bB })
            assert.deepEqual(res, { reasons: ['no-sender', 'no-sender'] })
            assert.deepEqual([Object.keys(a.active), a.lastRunMs], [['first', 'second'], t0 + 2]) //old連續兩輪不成立而移出
        })

        it(`告警: 寄送期間切換工作目錄, 已通知之標記仍寫入建立當下所指之檔(${s})`, function() {
            let { res, a } = run('sending', { bB })
            assert.deepEqual(res, { reason: 'sent' })
            assert.ok(a.active.new.notifiedAt !== '', '已標記通知')
            assert.equal(a.lastFailMs, null)
        })
    }

    it('告警: 切換工作目錄後, 以相對與絕對路徑建立之兩實例仍為同一檔而依序, 同一事項只寄一次', function() {
        let { res } = run('sameKey')
        assert.deepEqual(res, { n: 1, reasons: ['sent', 'nothing'] })
    })

    it('給絕對路徑者不受工作目錄影響, fp仍為所給之字串', function() {
        let r1 = run('recorder', { mode: 'abs' })
        assert.deepEqual([path.relative(r1.fdA, r1.res.fp), r1.res.nRuns], [path.join('job', 'state.json'), [6, 7, 7]])
        let r2 = run('alarm', { mode: 'abs' })
        assert.deepEqual([path.relative(r2.fdA, r2.res.fp), r2.res.reasons], [path.join('job', 'state.json'), ['sent', 'nothing']])
    })

    it('readSysstate為單次讀取: 各次呼叫取當下之工作目錄, 絕對路徑者不變', function() {
        assert.deepEqual(run('readOnce').res, { nRuns: [5, 50] })
        assert.deepEqual(run('readOnce', { mode: 'abs' }).res, { nRuns: [5, 5] })
    })

    it('toAbsPath: 完整路徑原樣交回; Windows之其餘者(含只給根或磁碟代號)補上磁碟與工作目錄, 其他平台之相對路徑只接於工作目錄之後而保留..', function() {
        let w = path.win32
        for (let fp of ['C:\\a\\..\\b.json', 'C:/a/b.json', '\\\\srv\\share\\b.json', '//srv/share/b.json', '\\\\?\\C:\\a\\b.json']) {
            assert.equal(toAbsPath(fp, w), fp)
        }
        for (let fp of ['a\\..\\b.json', 'b.json', '\\a\\b.json', '/a/b.json', 'C:b.json', 'x/C:/c.json']) {
            let r = toAbsPath(fp, w)
            assert.equal(r, w.resolve(fp))
            assert.match(r, /^[A-Za-z]:\\/)
        }
        let p = path.posix
        assert.equal(toAbsPath('/a/../b.json', p), '/a/../b.json')
        assert.equal(toAbsPath('a/../b.json', p), `${p.resolve()}/a/../b.json`)
        assert.equal(toAbsPath('b.json', p), `${p.resolve()}/b.json`)
    })

    it('toAbsPath: 取不到工作目錄(如該資料夾已被刪除)時不拋錯, 交回原字串; 絕對路徑不取工作目錄', function() {
        let bad = {
            ...path.posix,
            resolve: () => {
                throw new Error('ENOENT: uv_cwd')
            },
        }
        assert.equal(toAbsPath('a/b.json', bad), 'a/b.json')
        assert.equal(toAbsPath('/a/b.json', bad), '/a/b.json')
        assert.equal(toAbsPath('a\\b.json', { ...bad, sep: '\\' }), 'a\\b.json')
    })

})
