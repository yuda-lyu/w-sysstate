import fs from 'fs'
import { chkPath, readJson, normState } from './_util.mjs'


/**
 * 讀取狀態檔(WSysstate所寫者): 不存在、讀不到、損毀或內容非物件時回{}; 保留欄位整理為合法值(計數非非負整數者為0, errMsg非字串者為'', history非陣列者移除), 其餘欄位原樣
 *
 * 檔首之BOM不算損毀(去除一個後解析)
 *
 * fp為必須參數, 非非空字串、含NUL字元、本身或任一段為純空白即同步拋錯(無效路徑不當成不存在, 輸入參數之檢測機制P4)
 *
 * @param {String} fp 輸入狀態檔路徑非空字串, 必須給定; 相對路徑依呼叫當下之工作目錄
 * @returns {Object} 回傳狀態物件
 * @throws {Error} fp無效時throw Error('invalid fp: must be a non-empty string')或('invalid fp: must not contain a NUL character'), 為純空白者'invalid fp: must be a non-blank string', 含純空白之段者'invalid fp: must not contain a blank path segment'
 * @example
 * need test in nodejs.
 *
 * import fs from 'fs'
 * import WSysstate from 'w-sysstate'
 * import readSysstate from 'w-sysstate/src/readSysstate.mjs' //或 import WSysstate from 'w-sysstate' 後用 WSysstate.readSysstate
 *
 * let fd = './_sysstate_read_example'
 * fs.rmSync(fd, { recursive: true, force: true })
 *
 * let ss = WSysstate(fd)
 * ss.begin()
 * ss.end()
 *
 * let s = readSysstate(`${fd}/state.json`)
 * console.log(s.state, s.nFail)
 * // => done 0
 *
 * console.log(readSysstate(`${fd}/none.json`))
 * // => {}
 *
 * fs.rmSync(fd, { recursive: true, force: true })
 *
 */
function readSysstate(fp) {
    chkPath(fp, 'fp')
    return normState(readJson(fp, fs)) //固定使用內建fs
}


export default readSysstate
