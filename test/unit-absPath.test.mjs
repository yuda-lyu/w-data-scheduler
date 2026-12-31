import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import w from 'wsemi'
import assert from 'assert/strict'
import toAbsPath from '../src/toAbsPath.mjs'


//規格對應(R-10 7, 三個工作資料夾於呼叫當時定案):
//  P1. 相對路徑(含未給而取預設者)以呼叫WDataScheduler當時之工作目錄為準, 其後切換工作目錄者, 該輪之紀錄與tag仍讀寫於原處, 不建立亦不改動他處之同名資料夾
//  P2. 切換後才呼叫者以切換後之工作目錄為準; 給絕對路徑者不受影響
//  切換工作目錄只於子行程內為之
describe('absPath', function() {

    this.timeout(120000)

    let fdBase = path.resolve('./test/_tmp/absPath')
    let src = new URL('../src/WDataScheduler.mjs', import.meta.url).href
    let num = 0

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //mkDirs, 每案二個空夾: a為呼叫時之工作目錄, b為其後切換所至者
    let mkDirs = () => {
        num++
        return ['a', 'b'].map((v) => {
            let fd = path.join(fdBase, `${num}`, v)
            w.fsDeleteFolder(fd)
            w.fsCreateFolder(fd)
            return fd
        })
    }

    //runChild, 於子行程依序執行各輪: 每輪先回到a, 呼叫後立即切換至b再等待該輪結束; news與curs為各輪最新與既有數據之主鍵, 回傳各輪之{ success, warns, errors }
    let runChild = (a, b, opt, rounds) => {
        let code = `
            let { default: WDataScheduler } = await import(process.argv[1])
            let [a, b, opt, rounds] = JSON.parse(process.argv[2])
            let rs = []
            let toRows = (ids) => async () => ids.map((id) => ({ id, v: 1 }))
            for (let [news, curs] of rounds) {
                process.chdir(a)
                let warns = []
                let errors = []
                let pm = WDataScheduler({
                    ...opt,
                    timeToleranceRemove: 60000,
                    useShowLog: false,
                    srLog: { info: () => {}, warn: (v) => warns.push(v.msg), error: (v) => errors.push(v.msg) },
                    funGetNew: toRows(news),
                    funGetCurrent: toRows(curs),
                    funAdd: async () => {},
                    funRemove: async () => {},
                })
                process.chdir(b)
                let ev = await pm
                let r = await new Promise((resolve) => ev.on('end', resolve))
                rs.push({ success: r.success, failed: r.failed.length, warns, errors })
            }
            console.log(JSON.stringify(rs))`
        let q = spawnSync(process.execPath, ['--input-type=module', '-e', code, src, JSON.stringify([a, b, opt, rounds])], { cwd: a, encoding: 'utf8', timeout: 60000, windowsHide: true })
        assert.deepEqual([q.status, q.stderr], [0, ''])
        return JSON.parse(q.stdout)
    }

    //snap, 夾內各檔(含子夾)之相對路徑與內容
    let snap = (fd) => fs.readdirSync(fd, { recursive: true })
        .filter((v) => fs.statSync(path.join(fd, v)).isFile())
        .sort()
        .map((v) => [v, fs.readFileSync(path.join(fd, v), 'utf8')])

    let names = ['_tagRemove', '_taskCpActualSrc', '_taskCpSrc']
    let keysOf = (fd, name) => Object.keys(JSON.parse(fs.readFileSync(path.join(fd, name, 'fpHash.json'), 'utf8'))).sort()
    let ok = (o = {}) => ({ success: { add: [], modify: [], remove: [], ...o }, failed: 0, warns: [], errors: [] })

    //seedOther, 於fd建立同名之三個資料夾, 內有同主鍵之紀錄與到期之tag
    let seedOther = (fd) => {
        for (let name of names) {
            fs.mkdirSync(path.join(fd, name))
        }
        fs.writeFileSync(path.join(fd, '_tagRemove', 'k2'), '{"time":"2000-01-01T00:00:00Z","hash":""}', 'utf8')
        fs.writeFileSync(path.join(fd, '_taskCpActualSrc', 'fpHash.json'), '{"k1":"other"}', 'utf8')
        fs.writeFileSync(path.join(fd, '_taskCpSrc', 'fpHash.json'), '{"k1":"other","k2":"other"}', 'utf8')
    }

    let opts = {
        '相對路徑': { fdTagRemove: '_tagRemove', fdTaskCpActualSrc: './_taskCpActualSrc', fdTaskCpSrc: './x/../_taskCpSrc' },
        '未給(預設)': {},
    }

    for (let [name, opt] of Object.entries(opts)) {
        for (let seeded of [false, true]) {
            //P1
            it(`${name}, 呼叫後立即切換至${seeded ? '有同名資料夾' : '空'}之夾: 新增、刪除、到期釋放三階段皆讀寫於原處, 他處不變`, function() {
                let [a, b] = mkDirs()
                if (seeded) {
                    seedOther(b)
                }
                let s0 = snap(b)
                let l0 = fs.readdirSync(b)

                //新增k1、k2, 其後k2自最新數據消失而寫tag
                let rs = runChild(a, b, opt, [[['k1', 'k2'], []], [['k1'], ['k1', 'k2']]])
                assert.deepEqual(rs, [ok({ add: ['k1', 'k2'] }), ok({ remove: ['k2'] })])
                assert.deepEqual([keysOf(a, '_taskCpActualSrc'), keysOf(a, '_taskCpSrc'), fs.readdirSync(path.join(a, '_tagRemove'))], [['k1'], ['k1', 'k2'], ['k2']])

                //tag到期後釋放
                let fpTag = path.join(a, '_tagRemove', 'k2')
                fs.writeFileSync(fpTag, JSON.stringify({ ...JSON.parse(fs.readFileSync(fpTag, 'utf8')), time: '2000-01-01T00:00:00Z' }), 'utf8')
                assert.deepEqual(runChild(a, b, opt, [[['k1'], ['k1']]]), [ok()])
                assert.deepEqual([keysOf(a, '_taskCpSrc'), fs.readdirSync(path.join(a, '_tagRemove'))], [['k1'], []])

                assert.deepEqual([fs.readdirSync(b), snap(b)], [l0, s0])
            })
        }
    }

    //P2
    it('對照: 給絕對路徑者, 切換前後皆及於所給之位置', function() {
        let [a, b] = mkDirs()
        let opt = Object.fromEntries(['fdTagRemove', 'fdTaskCpActualSrc', 'fdTaskCpSrc'].map((k, i) => [k, path.join(a, names[i])]))
        assert.deepEqual(runChild(b, b, opt, [[['k1'], []]]), [ok({ add: ['k1'] })])
        assert.deepEqual([keysOf(a, '_taskCpActualSrc'), fs.readdirSync(b)], [['k1'], []])
    })

    describe('toAbsPath', function() {

        it('Windows: 已為完整路徑者原樣, 其餘同path.resolve(消去.與..並補上磁碟代號)', function() {
            let p = path.win32
            for (let f of ['k/s', './a/../b', '/a/b', '\\a', 'C:a', 'C:']) {
                assert.equal(toAbsPath(f, p), p.resolve(f), f)
                assert.equal(p.isAbsolute(toAbsPath(f, p)), true, f)
            }
            for (let f of ['C:\\a/b', 'c:/a/x/../b', 'C:\\', '\\\\srv\\share/a', '//srv/share/a', '\\\\?\\C:\\a']) {
                assert.equal(toAbsPath(f, p), f)
            }
        })

        it('其他平台: 相對路徑接於工作目錄之後, 絕對路徑原樣, 皆不消去..', function() {
            let p = path.posix
            let cwd = p.resolve()
            for (let [f, want] of [
                ['k/s', `${cwd}/k/s`],
                ['link/../s', `${cwd}/link/../s`],
                ['/a/link/../s', '/a/link/../s'],
                ['/a/b', '/a/b'],
            ]) {
                assert.equal(toAbsPath(f, p), want)
            }
        })

        it('取不到工作目錄者交回原字串而不拋錯; 絕對路徑不受影響', function() {
            for (let base of [path.win32, path.posix]) {
                let p = {
                    ...base,
                    resolve: () => {
                        throw new Error('no cwd')
                    },
                }
                for (let f of ['k', './a/../b', 'C:/a/../b', '//srv/share/a']) {
                    assert.equal(toAbsPath(f, p), f)
                }
            }
        })

        it('未指定平台者為本機之平台', function() {
            for (let f of ['k', './k', path.resolve('k')]) {
                assert.equal(path.isAbsolute(toAbsPath(f)), true, f)
                assert.equal(path.normalize(toAbsPath(f)), path.resolve('k'), f)
            }
        })
    })

})
