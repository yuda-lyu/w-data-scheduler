import fs from 'fs'
import path from 'path'


//mountMem, 把資料夾fdRoot之下之檔案操作改由記憶體承接(其外照常使用磁碟), 供大量輪次之狀態搜尋: 各輪只驗任務狀態之走向, 不驗磁碟行為(實際磁碟之行為由其他測試檔驗證)
//只實作本套件讀寫tag與任務紀錄所經之函數, 不分大小寫、連結與權限皆不模擬; onWrite(p, 名稱)於每次寫檔點(寫暫存檔、改名、刪檔)執行前呼叫, 拋錯即為該次寫入失敗而不執行; onRead(p)於每次讀取檔案內容前呼叫, 拋錯即為該次讀取失敗
//回傳{ nodes, clear, unmount }, nodes之鍵為絕對路徑, 值為檔案內容, 資料夾為null; clear()清空至只剩fdRoot
export let mountMem = (fdRoot, onWrite = () => {}, onRead = () => {}) => {
    let root = path.resolve(fdRoot)
    let nodes = new Map([[root, null]])
    let isIn = (p) => p === root || p.startsWith(root + path.sep)
    let fail = (code, p) => {
        throw Object.assign(new Error(`${code}: mock '${p}'`), { code })
    }

    //stFile, stFolder, 檔案與資料夾之狀態物件(取自實際存在者, 依是否要求bigint分別取用)
    let genStats = (p) => ({ num: fs.statSync(p), big: fs.statSync(p, { bigint: true }) })
    let stFile = genStats(process.execPath)
    let stFolder = genStats(process.cwd())

    //inoOf, 各路徑之檔案編號: 互不相同, 否則以檔案編號判定是否為同一處者會把各資料夾視為同一處
    let inos = new Map()
    let inoOf = (p) => {
        if (!inos.has(p)) {
            inos.set(p, inos.size + 1)
        }
        return inos.get(p)
    }

    let stat = (p, opt = {}) => {
        if (!nodes.has(p)) {
            return opt.throwIfNoEntry === false ? undefined : fail('ENOENT', p)
        }
        let st = nodes.get(p) === null ? stFolder : stFile
        let ori = opt.bigint ? st.big : st.num
        return Object.assign(Object.create(ori), { ino: opt.bigint ? BigInt(inoOf(p)) : inoOf(p) })
    }
    let real = (p) => nodes.has(p) ? p : fail('ENOENT', p)
    let mems = {
        statSync: stat,
        lstatSync: stat,
        realpathSync: real,
        existsSync: (p) => nodes.has(p),
        mkdirSync: (p, opt = {}) => {
            if (nodes.has(p)) {
                return nodes.get(p) === null && opt.recursive ? undefined : fail('EEXIST', p)
            }
            if (!nodes.has(path.dirname(p))) {
                opt.recursive ? mems.mkdirSync(path.dirname(p), opt) : fail('ENOENT', p)
            }
            nodes.set(p, null)
        },
        readdirSync: (p) => {
            if (!nodes.has(p)) {
                fail('ENOENT', p)
            }
            return [...nodes.keys()].filter((v) => v !== p && path.dirname(v) === p).map((v) => path.basename(v))
        },
        readFileSync: (p) => {
            onRead(p)
            let c = nodes.get(p)
            return c === undefined ? fail('ENOENT', p) : c === null ? fail('EISDIR', p) : c
        },
        writeFileSync: (p, c) => {
            onWrite(p, 'writeFileSync')
            nodes.has(path.dirname(p)) ? nodes.set(p, String(c)) : fail('ENOENT', p)
        },
        renameSync: (p, q) => {
            onWrite(p, 'renameSync')
            nodes.has(p) ? nodes.set(path.resolve(q), nodes.get(p)) : fail('ENOENT', p)
            nodes.delete(p)
        },
        unlinkSync: (p) => {
            onWrite(p, 'unlinkSync')
            nodes.has(p) ? nodes.delete(p) : fail('ENOENT', p)
        },
    }

    //於根路徑下而未實作之函數一律拋錯, 不得落到磁碟
    let names = ['openSync', 'accessSync', 'rmSync', 'rmdirSync', 'copyFileSync', 'appendFileSync', 'symlinkSync', 'readlinkSync', 'opendirSync', 'cpSync', 'truncateSync']
    for (let name of names) {
        mems[name] = (p) => {
            throw new Error(`memFs does not support ${name}: ${p}`)
        }
    }

    let oris = {}
    for (let name of Object.keys(mems)) {
        let ori = fs[name]
        oris[name] = ori
        let wrap = (fun) => (...args) => {
            let p = path.resolve(String(args[0]))
            return isIn(p) ? mems[name](p, ...args.slice(1)) : fun.apply(fs, args)
        }
        fs[name] = Object.assign(wrap(ori), ori)
        if (typeof ori.native === 'function') {
            fs[name].native = wrap(ori.native)
        }
    }
    return {
        nodes,
        clear: () => {
            nodes.clear()
            nodes.set(root, null)
            inos.clear()
        },
        unmount: () => {
            Object.assign(fs, oris)
        },
    }
}
