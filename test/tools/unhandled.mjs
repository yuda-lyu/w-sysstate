//測試輔助: 收集案內產生之unhandledRejection(mocha不把它判為失敗, 須自行收集; 規範見skill role-coder-for-test §10第7點)
//同一拒絕可能被收到2次(mocha之處理器重發), 故回傳去重之拒絕值陣列; 斷言前須先讓出事件迴圈(連續2次setImmediate), 否則收集器必空而假綠


/**
 * 執行fn(可為async), 回傳其間產生之未處理拒絕值(去重)
 *
 * @param {Function} fn 輸入要執行之函數(可為async)
 * @returns {Promise<Array>} 回傳未處理之拒絕值(去重)陣列
 */
let collectUnhandled = async(fn) => {
    let got = []
    let h = (reason) => {
        got.push(reason)
    }
    process.on('unhandledRejection', h)
    try {
        await fn()
        await new Promise((resolve) => setImmediate(resolve))
        await new Promise((resolve) => setImmediate(resolve))
    }
    finally {
        process.off('unhandledRejection', h)
    }
    return [...new Set(got)]
}


export { collectUnhandled }
