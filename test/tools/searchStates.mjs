import path from 'path'
import w from 'wsemi'
import { startRound } from './runScheduler.mjs'
import { withDate } from './mockEnv.mjs'
import { mountMem } from './memFs.mjs'
import { hashOf } from './world.mjs'
import { pending } from './tagCell.mjs'


//任務狀態之廣度優先搜尋(R-11): 自給定起點起, 每輪為〔來源之變動〕×〔與前一輪之間隔〕×〔無故障或一種故障〕, 以記憶體檔案系統執行真正之一輪, 途中檢查不變式; 狀態相同者只展開1次(以故障輪數最少者)
//
//狀態{ src, cur, A, S, tag, miss }: src、cur為該主鍵於最新與既有數據之內容版本(0為無, 1、2為兩種內容, 3為使用端函數只改動一部分所留者, 只見於既有數據); A為完整任務(0、'p'〔註記值〕、1、2、3), S為觸發任務(0、1、2、3); tag為自己之tag距今之毫秒數(null為無); miss為自首次取得之最新數據已無該主鍵起之毫秒數(null為仍有)
//故障: null; { at, mode }第at個寫檔點失敗1次('once')或行程於其前中止('abort'); { fun }為'getNew'(取最新數據失敗)、'empty'(最新數據為空陣列)、'dupNew'(最新數據之主鍵重複而被拒收)、'getCur'(取既有數據失敗)、'dupCur'(既有數據之主鍵重複而被拒收)、'readA'(該輪完整任務紀錄讀不到)、'before'或'after'或'half'(新增、變更、刪除之使用端函數於改動既有數據之前、之後、改動一部分後拋錯; 刪除無改動一部分者)
//不含已知限制(該項目可能仍依原tag之時間釋放, 見規則帳本R-11): 觸發任務紀錄讀不到, tag資料夾無法列舉, 整輪之寫入皆失敗; 列入者之行程死於第1個寫檔點之前時, 該輪視同未執行


let id = 'k'
let itemV = (v) => ({ id, hash: `h${v}` })
let itemKeep = { id: 'keep', hash: 'h-keep' }
let hashV = { 0: undefined, p: pending, 1: hashOf(itemV(1)), 2: hashOf(itemV(2)), 3: hashOf(itemV(3)) }
let versionOf = (hash) => Object.keys(hashV).find((k) => hashV[k] === hash)
let toV = (hash) => {
    let v = versionOf(hash)
    if (v === undefined) {
        throw new Error(`invalid record[${hash}]`)
    }
    return v === 'p' ? v : Number(v)
}

//labelOf, 顯示用
export let labelOf = (s) => `T${s.tag === null ? '-' : s.tag}A${s.A}S${s.S}|N${s.src}C${s.cur}|${s.miss === null ? '-' : s.miss}`


//funsAll, 使用端函數與讀取之故障種類全部
export let funsAll = ['getNew', 'empty', 'dupNew', 'getCur', 'dupCur', 'readA', 'before', 'after', 'half']


//searchStates, starts為起點狀態, maxFault為至多之故障輪數, tol為容許時間, debounce為是否啟用刪除防抖, versions為來源可變動至之內容版本(另含維持不變), funs為使用端函數之故障種類
//回傳{ nodes: 各狀態{ s, f, from, next }, rounds: 執行之輪數, bads: 違反不變式者{ msg, path }, stuck: 其後各輪皆正常而未到達終態者{ key, end, path } }
export let searchStates = async ({ starts, maxFault, tol, debounce = true, versions = [0, 1, 2], funs = funsAll, concurrency = 24 }) => {
    let t0 = new Date('2024-01-01T00:00:00Z').getTime()
    let fdRoot = './test/_tmp/searchStates-mem'
    let num = 0

    //plans, 各執行中之輪之寫檔計數與故障, 鍵為案例資料夾
    let plans = new Map()
    let planOf = (p) => plans.get(p.slice(path.resolve(fdRoot).length + 1).split(path.sep)[0])
    let mem = mountMem(fdRoot, (p) => {
        let plan = planOf(p)
        if (plan) {
            plan.n++
            if (plan.at && (plan.n === plan.at || (plan.mode === 'abort' && plan.n > plan.at))) {
                plan.hit = true
                plan.dead = plan.mode === 'abort'
                throw Object.assign(new Error('mock write'), { code: 'EIO' })
            }
        }
    }, (p) => {
        let plan = planOf(p)
        if (plan && plan.readA && path.basename(path.dirname(p)) === 'taskCpActualSrc') {
            throw Object.assign(new Error('mock read'), { code: 'EIO' })
        }
    })
    let put = (p, c) => mem.nodes.set(path.resolve(p), c)
    let read = (p) => mem.nodes.get(path.resolve(p))

    //one, 自狀態s經間隔gap後以來源src執行一輪; 回傳{ s: 其後之狀態, hit: 是否到達該寫檔點, bad: 違反之不變式, calls }
    let one = async (s, src, gap, fault) => {
        num++
        let name = `r${num}`
        let fd = `${fdRoot}/${name}`
        let fun = (fault && fault.fun) || ''
        let plan = { n: 0, hit: false, dead: false, at: 0, mode: '', readA: fun === 'readA', ...(fault && fault.at ? fault : {}) }
        let bad = []
        let calls = []

        //起點
        let fdA = `${fd}/taskCpActualSrc`
        let fdS = `${fd}/taskCpSrc`
        let fpTag = `${fd}/tagRemove/${id}`
        for (let p of [fd, fdA, fdS, `${fd}/tagRemove`]) {
            put(p, null)
        }
        put(`${fdA}/fpHash.json`, JSON.stringify({ keep: hashOf(itemKeep), [id]: hashV[s.A] }))
        put(`${fdS}/fpHash.json`, JSON.stringify({ keep: hashOf(itemKeep), [id]: hashV[s.S] }))
        if (s.tag !== null) {
            put(fpTag, JSON.stringify({ time: new Date(t0 - s.tag - gap).toISOString().slice(0, 19) + 'Z', hash: '' }))
        }
        plans.set(name, plan)

        let cur = s.cur
        let got = false
        let recA = () => toV(JSON.parse(read(`${fdA}/fpHash.json`))[id])
        let recS = () => toV(JSON.parse(read(`${fdS}/fpHash.json`))[id])

        //noTrigger, 完整任務為註記值而無觸發任務與tag: 觸發端未曾收到該項目, 其內容仍待變更時不得先把舊內容當成新增送出
        let noTrigger = s.A === 'p' && s.S === 0 && s.tag === null
        let act = (mode, vNext) => async (v) => {
            if (plan.dead) {
                throw new Error('mock aborted')
            }
            calls.push(mode)
            if (mode !== 'remove' && recA() !== 'p') {
                bad.push(`${mode} is called before the pending mark is written`)
            }
            if (mode === 'modify' && noTrigger && recS() !== 0) {
                bad.push('the earlier content is written as a new trigger record')
            }
            if (fun === 'before') {
                throw new Error('mock before')
            }
            if (fun === 'half' && mode !== 'remove') {
                cur = 3
                throw new Error('mock half')
            }
            cur = vNext
            if (fun === 'after') {
                throw new Error('mock after')
            }
        }
        let items = (v, dup = false) => [{ ...itemKeep }, ...(dup ? [{ ...itemKeep }] : []), ...(v === 0 ? [] : [itemV(v)])]
        let r = await startRound(fd, {
            timeToleranceRemove: debounce ? tol : 0,
            funGetNew: async () => {
                if (fun === 'getNew') {
                    throw new Error('mock getNew')
                }
                if (fun === 'empty') {
                    return []
                }
                if (fun === 'dupNew') {
                    return items(src, true)
                }
                got = true
                return items(src)
            },
            funGetCurrent: async () => {
                if (fun === 'getCur') {
                    throw new Error('mock getCur')
                }
                return items(cur, fun === 'dupCur')
            },
            funAdd: act('add', src),
            funModify: act('modify', src),
            funRemove: act('remove', 0),
        })
        if (!await r.waitEnd(60000)) {
            throw new Error('no end event')
        }

        //miss, 首次確知缺漏起之時間; 行程死於該輪第1個寫檔之前者, 該輪視同未執行(該輪之再現不計)
        let miss = s.miss === null ? null : s.miss + gap
        if (got && !(plan.hit && plan.mode === 'abort' && plan.at === 1)) {
            miss = src !== 0 ? null : miss === null ? 0 : miss
        }

        let txtTag = read(fpTag)
        let s2 = { src, cur, A: recA(), S: recS(), tag: txtTag === undefined ? null : t0 - new Date(JSON.parse(txtTag).time).getTime(), miss }
        plans.delete(name)
        for (let p of [...mem.nodes.keys()]) {
            if (p === path.resolve(fd) || p.startsWith(path.resolve(fd) + path.sep)) {
                mem.nodes.delete(p)
            }
        }

        //不變式
        let released = s.S !== 0 && s2.S === 0
        if (released && got && src !== 0) {
            bad.push('the trigger record is removed while the source still has the item')
        }
        if (released && debounce && !(miss !== null && miss >= tol)) {
            bad.push('the trigger record is removed before the tolerance has elapsed since the item was first found missing')
        }
        if (!got && !plan.dead && (s2.A !== s.A || s2.S !== s.S || s2.tag !== (s.tag === null ? null : s.tag + gap))) {
            bad.push('the state is changed in a round without the latest data')
        }
        if (noTrigger && src !== 0 && s.cur !== 0 && src !== s.cur && s2.S !== 0 && s2.S !== src) {
            bad.push('the trigger end receives the earlier content of an item whose change has not succeeded')
        }
        if (s2.S === 'p') {
            bad.push('the trigger record holds the pending mark')
        }
        return { s: s2, hit: plan.hit, bad, calls }
    }

    //keyOf, 狀態之歸併: 時間只分未到期與已到期, 另記tag是否早於首次缺漏; 兩種內容互換者視為相同
    let keyOf = (s) => {
        let age = (v) => v === null ? '-' : v < tol ? 'n' : 'x'
        let vs = [s.src, s.cur, s.S, s.A]
        let first = vs.find((v) => v === 1 || v === 2)
        let cv = (v) => first === 2 && (v === 1 || v === 2) ? 3 - v : v
        return `${age(s.tag)}${age(s.miss)}${s.tag !== null && s.miss !== null && s.tag > s.miss ? '>' : ''}|${vs.map(cv).join('')}`
    }

    //nodes, 各狀態: s, f為最少故障輪數, from為到達之路徑, next為無故障而來源不變且間隔為tol者之下一狀態
    let nodes = new Map()
    let bads = []
    let levels = Array.from({ length: maxFault + 2 }, () => [])
    let visit = (s, f, from) => {
        let k = keyOf(s)
        if (f <= maxFault && (!nodes.has(k) || nodes.get(k).f > f)) {
            nodes.set(k, { s, f, from, next: null })
            levels[f].push(k)
        }
        return k
    }

    let expand = async (k, f) => {
        let { s, from } = nodes.get(k)
        let how = (src, gap, fault, s2) => [...from, `${labelOf(s)} +${gap} N${src} ${fault ? JSON.stringify(fault) : ''} => ${labelOf(s2)}`]
        let run = async (src, gap, fault) => {
            let r = await one(s, src, gap, fault)
            if (!fault || fault.fun || r.hit) {
                let path = how(src, gap, fault, r.s)
                for (let msg of r.bad) {
                    bads.push({ msg, path })
                }
                let k2 = visit(r.s, f + (fault ? 1 : 0), path)
                if (!fault && src === s.src && gap === tol) {
                    nodes.get(k).next = k2
                }
            }
            return r
        }
        for (let src of new Set([...versions, s.src])) {
            for (let gap of debounce ? [1000, tol] : [tol]) {
                await run(src, gap, null)
                if (f < maxFault) {
                    for (let mode of ['once', 'abort']) {
                        let hit = true
                        for (let at = 1; hit; at++) {
                            hit = (await run(src, gap, { at, mode })).hit
                        }
                    }
                    for (let fun of funs) {
                        await run(src, gap, { fun })
                    }
                }
            }
        }
    }

    try {
        await withDate(() => t0, async () => {
            for (let s of starts) {
                visit(s, 0, [])
            }
            for (let f = 0; f <= maxFault; f++) {
                let done = new Set()
                for (;;) {
                    let ks = levels[f].filter((k) => !done.has(k) && nodes.get(k).f === f)
                    if (ks.length === 0) {
                        break
                    }
                    ks.forEach((k) => done.add(k))
                    await w.pmMap(ks, (k) => expand(k, f), concurrency)
                }
            }
        })
    }
    finally {
        mem.unmount()
    }

    //stuck, 其後各輪皆正常而未到達與數據相符之終態者
    let stuck = []
    for (let [k, node] of nodes) {
        let k2 = k
        for (let i = 0; i < 6; i++) {
            k2 = nodes.get(k2).next
        }
        let e = nodes.get(k2).s
        let ok = e.cur === e.src && e.A === e.src && e.S === e.src && e.tag === null
        if (!ok) {
            stuck.push({ key: k, end: e, path: node.from })
        }
    }

    return { nodes, rounds: num, bads, stuck }
}
