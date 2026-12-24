import fs from 'fs'
import path from 'path'
import assert from 'assert'


//暫換執行環境(時鐘、fs、console)與目錄連結之共用工具; 皆於fun結束後還原


//withDate, 暫換globalThis.Date, 取現在時間(無引數之new Date()與Date.now())一律改由fnNow(n, now)供給, n為第幾次(自1起), now為實際時間; fnNow拋錯即為該次取時間拋錯
export let withDate = async (fnNow, fun) => {
    let Ori = globalThis.Date
    let n = 0
    let read = () => {
        n++
        return fnNow(n, Ori.now())
    }
    class DateMock extends Ori {

        constructor(...args) {
            if (args.length === 0) {
                super(read())
            }
            else {
                super(...args)
            }
        }

        static now() {
            return read()
        }

    }
    globalThis.Date = DateMock
    try {
        return await fun()
    }
    finally {
        globalThis.Date = Ori
    }
}


//withDateFail, 第1次取現在時間拋出err; 單輪之第1次為主階段記錄開始時間處(早於建立任務紀錄), 使該輪於建立紀錄前即失敗
export let withDateFail = async (err, fun) => {
    return withDate((n, now) => {
        if (n === 1) {
            throw err
        }
        return now
    }, fun)
}


//withTimerLog, 記錄fun執行期間所排之計時器毫秒數(setTimeout與setInterval, 照常執行); 供斷言流程內無固定等待, 不量實際耗時(主機忙碌時實際耗時不可靠)
export let withTimerLog = async (fun) => {
    let log = []
    let oris = {}
    for (let name of ['setTimeout', 'setInterval']) {
        let ori = globalThis[name]
        oris[name] = ori
        globalThis[name] = Object.assign(function(fn, ms, ...args) {
            log.push(Number(ms) || 0)
            return ori(fn, ms, ...args)
        }, ori)
    }
    try {
        let r = await fun()
        return { r, log }
    }
    finally {
        Object.assign(globalThis, oris)
    }
}


//withFsFail, 暫換fs[name], 對路徑fpTarget拋出err
export let withFsFail = async (name, fpTarget, err, fun) => {
    let ori = fs[name]
    fs[name] = function(...args) {
        if (path.resolve(String(args[0])) === path.resolve(fpTarget)) {
            throw err
        }
        return ori.apply(this, args)
    }
    try {
        return await fun()
    }
    finally {
        fs[name] = ori
    }
}


//withConsole, 暫換console.log
export let withConsole = async (fnLog, fun) => {
    let ori = console.log
    console.log = fnLog
    try {
        return await fun()
    }
    finally {
        console.log = ori
    }
}


//unlinkDir, 只拆除目錄連結本身(不動目標)
let unlinkDir = (fpLink) => {
    if (process.platform === 'win32') {
        fs.rmdirSync(fpLink)
    }
    else {
        fs.unlinkSync(fpLink)
    }
}


//withLinks, 依links(各項為[連結位置, 目標資料夾])建立目錄連結後執行fun; 結束時先拆除全部連結, 並確認各目標之識別檔仍在, 其後才可刪除上層資料夾
//目標於fun內被移走者, 以該項第3個元素給移走後之位置
export let withLinks = async (links, fun) => {
    let nameMark = 'mark'
    for (let [fpLink, fdTarget] of links) {
        fs.mkdirSync(`${fdTarget}/sub`, { recursive: true })
        fs.writeFileSync(`${fdTarget}/sub/${nameMark}`, 'mark', 'utf8')
        fs.symlinkSync(path.resolve(fdTarget), fpLink, 'junction')
    }
    try {
        return await fun()
    }
    finally {
        for (let [fpLink] of links) {
            unlinkDir(fpLink)
        }
        for (let [, fdTarget, fdMoved] of links) {
            assert.strict.equal(fs.readFileSync(`${fdMoved || fdTarget}/sub/${nameMark}`, 'utf8'), 'mark', 'the target of the link must be kept')
        }
    }
}
