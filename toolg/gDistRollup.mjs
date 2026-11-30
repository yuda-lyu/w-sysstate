import rollupFiles from 'w-package-tools/src/rollupFiles.mjs'


let fdSrc = './src'
let fdTar = './dist'


//單一入口WSysstate.mjs(含readSysstate、judgeStale、WSysstateAlarm之具名匯出), 產出dist/w-sysstate.umd.js; Node專用, node內建模組列external並給globals
rollupFiles({
    fns: 'WSysstate.mjs',
    fdSrc,
    fdTar,
    nameDistType: 'kebabCase',
    globals: {
        'path': 'path',
        'fs': 'fs',
    },
    external: [
        'path',
        'fs',
    ],
})
