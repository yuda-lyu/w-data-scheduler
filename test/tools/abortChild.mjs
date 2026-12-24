//子行程: 以使用端數據檔執行一輪, 於第n個寫檔點之前以離開碼7結束行程; 未到達該寫檔點者正常結束(離開碼0)
//用法: node test/tools/abortChild.mjs <案例資料夾> <使用端數據檔> <n> <時刻毫秒> <容許時間>
import fs from 'fs'
import { runRound } from './runScheduler.mjs'
import { withDate } from './mockEnv.mjs'
import { hookWrites, optOf } from './world.mjs'


let [, , fd, fpWorld, n, t, tol] = process.argv

//save, 使用端數據之儲存不計入寫檔點(資料檔位於案例資料夾之外)
let world = JSON.parse(fs.readFileSync(fpWorld, 'utf8'))
let save = () => {
    fs.writeFileSync(fpWorld, JSON.stringify(world), 'utf8')
}

hookWrites(fd, (i) => {
    if (i === Number(n)) {
        process.exit(7)
    }
})

await withDate(() => Number(t), () => runRound(fd, { ...optOf(world, save), timeToleranceRemove: Number(tol) }))
