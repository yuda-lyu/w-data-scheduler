//子行程: 執行一輪新增(主鍵於最新數據而不在既有數據), 其tag檔於完整任務紀錄寫入前之刪除皆被拒(收斂步驟之第1次刪除), 於寫入後之刪除前以離開碼7結束行程, 模擬行程於寫入任務紀錄之後、刪除tag之前中止
//用法: node test/tools/exitChild.mjs <案例資料夾>
import fs from 'fs'
import path from 'path'
import { recordsOf } from './runScheduler.mjs'
import { fpTagOf, keyCell, pending, round } from './tagCell.mjs'


let fd = process.argv[2]
let fp = path.resolve(fpTagOf(fd))

for (let name of ['unlinkSync', 'rmSync']) {
    let ori = fs[name]
    fs[name] = function(...args) {
        if (path.resolve(String(args[0])) === fp) {
            if (['', pending].includes(recordsOf(fd).actual.get(keyCell))) {
                throw Object.assign(new Error('mock'), { code: 'EPERM' })
            }
            process.exit(7)
        }
        return ori.apply(this, args)
    }
}

await round(fd, 'add')
