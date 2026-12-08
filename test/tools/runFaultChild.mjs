import { spawn } from 'child_process'
import assert from 'assert'


let fpChild = './test/tools/faultChild.mjs'


//spawnFaultChild, 執行faultChild子行程, 回傳離開碼與輸出; 逾時即結束子行程
export let spawnFaultChild = (sc) => {
    return new Promise((resolve) => {
        let cp = spawn(process.execPath, [fpChild, JSON.stringify(sc)], {
            windowsHide: true,
            env: { ...process.env, NODE_OPTIONS: '' },
        })
        let out = ''
        let err = ''
        let timer = setTimeout(() => cp.kill(), 30000)
        cp.stdout.on('data', (d) => {
            out += d
        })
        cp.stderr.on('data', (d) => {
            err += d
        })
        cp.on('close', (code) => {
            clearTimeout(timer)
            resolve({ code, out, err })
        })
    })
}


//runFaultChild, 執行情境並解析結果, 另附子行程之stderr全文; 離開碼非0(行程被未處理之錯誤結束)即失敗
export let runFaultChild = async (fdBase, tag, sc) => {
    let r = await spawnFaultChild({ fd: `${fdBase}/${tag}`, kind: 'ok', level: 'all', useShowLog: true, ...sc })
    assert.strict.equal(r.code, 0, `child exit code ${r.code}: ${r.err.split('\n').slice(0, 6).join(' | ')}`)
    assert.ok(r.out !== '', 'child must report its result')
    return { ...JSON.parse(r.out), stderr: r.err }
}
