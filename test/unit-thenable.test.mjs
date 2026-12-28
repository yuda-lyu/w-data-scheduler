import w from 'wsemi'
import assert from 'assert/strict'
import { runRound } from './tools/runScheduler.mjs'


//規格對應(R-05 7, 使用端函數之回傳值):
//  T1. 7個使用端函數回傳具then函數之物件或函數者(不限原生Promise, 如查詢建構器)一律等待: 完成後才進入下一步, funGetNew與funGetCurrent以其完成值為數據
//  T2. 其reject、then拋錯或讀取then拋錯者, 處置同該函數拋錯
//  T3. 其餘回傳值(含沒有then函數之函數、then不是函數之物件)為同步回傳, 不等待, 其後步驟於同一段同步執行內接續
describe('thenable', function() {

    this.timeout(60000)

    let fdBase = './test/_tmp/thenable'

    after(() => {
        w.fsDeleteFolder(fdBase)
    })

    //newCase
    let newCase = (tag) => {
        let fd = `${fdBase}/${tag}`
        w.fsDeleteFolder(fd)
        return fd
    }

    //evOf, 各使用端函數之事件名; dataNames為回傳數據者
    let evOf = {
        funAfterStart: 'proc-callfun-afterStart',
        funGetNew: 'proc-callfun-getNew',
        funGetCurrent: 'proc-callfun-getCurrent',
        funRemove: 'proc-remove-callfun-remove',
        funAdd: 'proc-add-callfun-add',
        funModify: 'proc-diff-callfun-modify',
        funBeforeEnd: 'proc-callfun-beforeEnd',
    }
    let data = {
        funGetNew: [{ id: 'a', v: 1 }, { id: 'm', v: 2 }],
        funGetCurrent: [{ id: 'm', v: 1 }, { id: 'r', v: 1 }],
    }

    //run, 以ret(name)為函數name之回傳值執行一輪, 其餘函數同步回傳; log記錄各事件與ret所記之內容
    let run = async (tag, name, ret) => {
        let log = []
        let opt = {}
        for (let k of Object.keys(evOf)) {
            opt[k] = () => {
                log.push(`call ${k}`)
                return k === name ? ret(log, data[k]) : data[k]
            }
        }
        let r = await runRound(newCase(tag), opt, {
            onChange: (v) => {
                log.push(`${v.event} ${v.msg}`)
            },
        })
        return { r, log }
    }

    //after, log內某項之後一項
    let next = (log, s) => log[log.indexOf(s) + 1]

    //kinds, 具then函數之回傳值, 於計時器後完成
    let settle = (log, v) => (resolve) => {
        setTimeout(() => {
            log.push('settled')
            resolve(v)
        }, 20)
    }
    let kinds = {
        '一般物件': (log, v) => ({ then: settle(log, v) }),
        '函數': (log, v) => Object.assign(() => {}, { then: settle(log, v) }),
        '帶subscribe之函數': (log, v) => Object.assign(() => {}, { subscribe: () => {}, then: settle(log, v) }),
        '原生Promise': (log, v) => new Promise(settle(log, v)),
    }

    for (let name of Object.keys(evOf)) {

        //T1
        for (let kind of Object.keys(kinds)) {
            it(`${name}回傳具then函數之${kind}: 等其完成才發出done`, async function() {
                let { r, log } = await run(`ok-${name}-${Object.keys(kinds).indexOf(kind)}`, name, kinds[kind])
                assert.equal(next(log, `call ${name}`), 'settled')
                assert.equal(next(log, 'settled'), `${evOf[name]} done`)
                assert.deepEqual(r.msLog.error, [])
                assert.deepEqual(r.endArg.success, { add: ['a'], modify: ['m'], remove: ['r'] })
            })
        }

        //T2
        for (let [kind, ret] of [
            ['reject', () => ({
                then: (resolve, reject) => {
                    setTimeout(() => reject(new Error('mock')), 5)
                },
            })],
            ['then拋錯', () => ({
                then: () => {
                    throw new Error('mock')
                },
            })],
            ['讀取then拋錯', () => ({
                get then() {
                    throw new Error('mock')
                },
            })],
        ]) {
            it(`${name}之回傳值${kind}: 處置同該函數拋錯`, async function() {
                let { r } = await run(`fail-${name}`, name, ret)
                let { r: rThrow } = await run(`throw-${name}`, name, () => {
                    throw new Error('mock')
                })
                assert.deepEqual(r.msChange, rThrow.msChange)
                assert.deepEqual(r.endArg, rThrow.endArg)
                assert.deepEqual(r.msLog.error.map((v) => [v.event, v.msg]), [[evOf[name], 'mock']])
            })
        }

    }

    //T3
    for (let [kind, extra] of [
        ['undefined', () => undefined],
        ['null', () => null],
        ['沒有then函數之函數', () => () => {}],
        ['then不是函數之物件', () => ({ then: 'x' })],
        ['陣列', (v) => v],
    ]) {
        it(`同步回傳(${kind}): 其後步驟於同一段同步執行內接續, 不等待`, async function() {
            for (let name of Object.keys(evOf)) {
                //回傳數據之函數只適用陣列
                if (data[name] && kind !== '陣列') {
                    continue
                }
                let { r, log } = await run(`sync-${name}`, name, (log, v) => {
                    Promise.resolve().then(() => {
                        log.push('micro')
                    })
                    return extra(v)
                })
                assert.equal(next(log, `call ${name}`), `${evOf[name]} done`, name)
                assert.deepEqual(r.msLog.error, [], name)
            }
        })
    }

})
