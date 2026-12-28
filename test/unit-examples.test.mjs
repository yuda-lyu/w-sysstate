//公開文件之範例照抄即可執行(規則帳本R-SS-10): 抽出src各檔JSDoc之@example與README之js片段, 各於子行程執行, 輸出須恰為範例內所註者
//資料夾一律於test/_tmp/examples(子行程之工作目錄), 測完刪除
import fs from 'fs'
import path from 'path'
import { pathToFileURL } from 'url'
import { spawnSync } from 'child_process'
import assert from 'assert/strict'

let T = path.resolve('./test/_tmp/examples')
let SRC = pathToFileURL(path.resolve('./src')).href

//readText, 讀文字檔(行尾一律視為\n, 不受版控之換行轉換影響)
let readText = (fp) => fs.readFileSync(fp, 'utf8').replaceAll('\r\n', '\n')

//getExamples, 回傳[{ name, code }]: JSDoc之@example自第一個import起至註解結束; README之```js與```alias片段含import者
let getExamples = () => {
    let r = []
    for (let fn of fs.readdirSync('./src').filter((v) => v.endsWith('.mjs')).sort()) {
        let t = readText(`./src/${fn}`)
        for (let m of t.matchAll(/^ \* @example\n([\s\S]*?)^ \*\/$/gm)) {
            let code = m[1].split('\n').map((v) => v.replace(/^ \* ?/, '')).join('\n')
            r.push({ name: `src/${fn}`, code: code.slice(code.indexOf('import ')) })
        }
    }
    let i = 0
    for (let m of readText('./README.md').matchAll(/^```(?:js|alias)\n([\s\S]*?)^```$/gm)) {
        if (/^import /m.test(m[1])) {
            r.push({ name: `README片段${++i}`, code: m[1] })
        }
    }
    return r
}

//getExpected, 各console.log之次一行須為註明輸出之註解(// => 或 //), 依序回傳
let getExpected = (code) => {
    let ls = code.split('\n')
    let r = []
    ls.forEach((v, i) => {
        if (/^\s*console\.log\(/.test(v)) {
            let m = /^\s*\/\/ (?:=> )?(.*)$/.exec(ls[i + 1])
            assert.ok(m, `未註明輸出: ${v}`)
            r.push(m[1])
        }
    })
    return r
}

describe('公開文件之範例', function() {

    before(function() {
        fs.rmSync(T, { recursive: true, force: true })
        fs.mkdirSync(T, { recursive: true })
    })
    after(function() {
        fs.rmSync(T, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
    })

    let exs = getExamples()

    it('抽出之範例涵蓋四個對外函數之JSDoc與README各片段', function() {
        assert.deepEqual(exs.map((v) => v.name), ['src/WSysstate.mjs', 'src/WSysstateAlarm.mjs', 'src/judgeStale.mjs', 'src/readSysstate.mjs', 'README片段1', 'README片段2', 'README片段3', 'README片段4', 'README片段5'])
    })

    for (let [i, { name, code }] of exs.entries()) {
        it(`${name}: 照抄執行, 輸出同所註, 不留檔案`, function() {
            let exp = getExpected(code)
            assert.ok(exp.length > 0, '範例須註明輸出')
            let cwd = `${T}/${i}`
            fs.mkdirSync(cwd)
            //套件名改指本倉庫之src
            let c = code.replace(/from '(?:w-sysstate|\.)\/src\/(\w+\.mjs)'/g, `from '${SRC}/$1'`).replaceAll(`from 'w-sysstate'`, `from '${SRC}/WSysstate.mjs'`)
            fs.writeFileSync(`${cwd}/ex.mjs`, c)
            let r = spawnSync(process.execPath, ['ex.mjs'], { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000 })
            assert.equal(r.status, 0, r.stderr)
            assert.deepEqual(r.stdout.trimEnd().split('\n'), exp)
            assert.deepEqual(fs.readdirSync(cwd), ['ex.mjs'])
        })
    }

})
