import fs from 'fs'
import path from 'path'
import { spawnSync } from 'child_process'
import { pathToFileURL } from 'url'
import w from 'wsemi'
import assert from 'assert/strict'


//規格對應(README〈Example〉〈用法〉, src之JSDoc@example, g.mjs):
//  X1. 各範例實跑之輸出與其內所附之輸出註解逐行相同
//  X2. README、JSDoc與g.mjs之範例(去除註解與空行)為同一份程式
describe('example', function() {

    this.timeout(60000)

    let fdBase = path.resolve('./test/_tmp/example')

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    let read = (fp) => fs.readFileSync(fp, 'utf8').replace(/\r\n/g, '\n')

    //blockOf, README內某標題後之第1個程式碼區塊
    let blockOf = (title) => {
        let s = read('./README.md')
        let i = s.indexOf(`\n${title}\n`)
        assert.ok(i >= 0, `README has ${title}`)
        return s.slice(i).match(/\n```alias\n([\s\S]*?)\n```\n/)[1]
    }

    //srcs, 各範例之程式碼; JSDoc取@example至註解結尾, 去除每行起首之星號
    let srcs = {
        'g.mjs': () => read('./g.mjs'),
        'README之Example': () => blockOf('#### Example:'),
        'JSDoc之@example': () => {
            let s = read('./src/WDataScheduler.mjs').match(/\n \* @example\n([\s\S]*?)\n \*\/\n/)[1]
            return s.split('\n').map((v) => v.replace(/^ \* ?/, '')).join('\n')
        },
        'README之用法': () => blockOf('## 用法'),
    }

    //expectOf, 範例內所附之輸出: 以'// change '起始之連續註解行, 或'// => '之後之文字
    let expectOf = (code) => {
        let ls = code.split('\n')
        let r = ls.map((v) => v.trim()).filter((v) => v.startsWith('// => ')).map((v) => v.slice(6))
        let i = ls.findIndex((v) => v.startsWith('// change '))
        for (; i >= 0 && i < ls.length && ls[i].startsWith('// '); i++) {
            r.push(ls[i].slice(3))
        }
        return r
    }

    //codeOf, 去除註解與空行之程式碼
    let codeOf = (code) => code.split('\n').filter((v) => v.trim() !== '' && !v.trim().startsWith('//')).join('\n')

    //X1
    Object.entries(srcs).forEach(([name, get], k) => {
        it(`${name}: 實跑之輸出與所附者逐行相同`, function() {
            let code = get()
            let expect = expectOf(code)
            assert.ok(expect.length >= 2, `${expect.length} lines of output are attached`)

            //改為匯入本套件原始碼, 於專用資料夾內執行
            let url = pathToFileURL(path.resolve('./src/WDataScheduler.mjs')).href
            let codeRun = code.replace(/from '(\.\/src\/WDataScheduler\.mjs|w-data-scheduler)'/, `from '${url}'`)
            assert.notEqual(codeRun, code)
            let fd = `${fdBase}/${k}`
            w.fsCleanFolder(fd)
            fs.writeFileSync(`${fd}/run.mjs`, codeRun, 'utf8')
            let r = spawnSync(process.execPath, ['run.mjs'], { cwd: fd, windowsHide: true, timeout: 30000, encoding: 'utf8' })
            assert.equal(r.status, 0, r.stderr)
            assert.deepEqual(r.stdout.trimEnd().split(/\r?\n/), expect)
        })
    })

    //X2
    it('README、JSDoc與g.mjs之範例為同一份程式', function() {
        let c = codeOf(srcs['g.mjs']())
        assert.equal(codeOf(srcs['README之Example']()), c)
        assert.equal(codeOf(srcs['JSDoc之@example']()), c)
    })

})
