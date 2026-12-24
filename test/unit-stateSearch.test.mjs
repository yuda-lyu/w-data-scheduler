import assert from 'assert/strict'
import { searchStates } from './tools/searchStates.mjs'


//規格對應(R-11 6, 任務狀態之不變式): 以廣度優先搜尋執行真正之各輪(記憶體檔案系統), 每輪為〔來源無該項目、有、內容變更〕×〔與前一輪之間隔未滿、已滿容許時間〕×〔無故障, 任一寫檔點失敗1次, 行程於任一寫檔點之前中止, 取最新數據失敗, 最新數據為空或被拒收, 取既有數據失敗或被拒收, 完整任務紀錄讀不到, 使用端函數於改動既有數據之前、之後或只改動一部分後拋錯〕
//  T1. 不論故障發生於哪些輪次(至多3輪), 其後各輪正常時必到達與數據相符之終態(兩紀錄相同且為既有數據之內容, 無tag; 來源無該項目者三者皆無)
//  T2. 來源仍有之項目, 其觸發任務不被移除; 真正缺漏者自首次取得之最新數據已無該項目起滿容許時間才移除(未啟用刪除防抖者無容許時間)
//  T3. 未取得最新數據之輪, tag與兩紀錄不變
//  T4. 呼叫新增、變更之使用端函數時, 完整任務紀錄已為註記值; 註記值不出現於觸發任務紀錄
//  T5. 自任一狀態起亦同, 永久停住者只有兩類, 皆非本套件之流程所能到達: 兩份數據皆有且相同而無任何紀錄與tag者(啟用前之既有數據), 兩份數據相同而兩紀錄同為另一內容者(由他處改動紀錄或數據)
//  T6. 自啟用前之既有數據起至多3個故障輪: 除維持不處理者外皆收斂; 變更未曾成功而無觸發任務者, 觸發任務不得寫入舊內容
//搜尋之狀態與故障之定義見tools/searchStates.mjs; 各狀態之處置與事件見unit-converge
describe('stateSearch', function() {

    this.timeout(900000)

    let tol = 60000

    //empty, 尚無任何數據與紀錄之起點
    let empty = { src: 0, cur: 0, A: 0, S: 0, tag: null, miss: null }

    //check, 無違反不變式者; 失敗時列出最短之路徑
    let check = (r) => {
        let bads = [...r.bads].sort((a, b) => a.path.length - b.path.length)
        assert.deepEqual(bads.slice(0, 3), [], `${bads.length} violations`)
    }

    //checkConverge, 全部狀態皆收斂
    let checkConverge = (r) => {
        check(r)
        assert.deepEqual(r.stuck.slice(0, 3), [], `${r.stuck.length} stuck`)
    }

    for (let [debounce, name] of [[true, '啟用刪除防抖'], [false, '未啟用刪除防抖']]) {

        it(`${name}, 自無數據起至多3個故障輪: 皆收斂, 無提早或誤移除之觸發任務`, async function() {
            let r = await searchStates({ starts: [empty], maxFault: 3, tol, debounce })
            checkConverge(r)

            //搜尋確有展開: 各故障輪數皆有狀態, 且到達各種完整任務與觸發任務之組合
            let nodes = [...r.nodes.values()]
            for (let f of [0, 1, 2, 3]) {
                assert.ok(nodes.some((v) => v.f === f), `states with ${f} faults`)
            }
            let kinds = new Set(nodes.map(({ s }) => `${s.tag === null ? 0 : 1}${s.A === 'p' ? 'p' : s.A ? 1 : 0}${s.S ? 1 : 0}`))
            for (let kind of debounce ? ['000', '001', '011', '0p0', '0p1', '100', '101', '111', '1p1'] : ['000', '010', '011', '0p0', '0p1']) {
                assert.ok(kinds.has(kind), `${kind} is reached: ${[...kinds]}`)
            }
        })

        //T6
        it(`${name}, 自啟用前之既有數據(兩份數據皆有且相同, 無任何紀錄)起至多3個故障輪: 無提早或誤移除之觸發任務, 觸發任務不寫入變更失敗者之舊內容, 停住者只有維持不處理者`, async function() {
            let r = await searchStates({ starts: [{ ...empty, src: 1, cur: 1 }], maxFault: 3, tol, debounce })
            check(r)
            let ends = new Set(r.stuck.map(({ end: { src, cur, A, S, tag } }) => JSON.stringify([src === cur && src !== 0, A, S, tag])))
            assert.deepEqual([...ends], [JSON.stringify([true, 0, 0, null])])

            //變更失敗而未改動、只改動一部分所留之狀態皆已展開
            let nodes = [...r.nodes.values()].map((v) => v.s)
            for (let cur of [1, 3]) {
                assert.ok(nodes.some((v) => v.A === 'p' && v.S === 0 && v.src === 2 && v.cur === cur), `the failed change is reached: ${cur}`)
            }
        })

        it(`${name}, 自任一狀態起至多1個故障輪: 無提早或誤移除之觸發任務, 停住者只有兩類`, async function() {
            let starts = []
            for (let tag of debounce ? [null, 1000, tol * 10] : [null]) {
                for (let A of [0, 'p', 1, 2]) {
                    for (let S of [0, 1, 2]) {
                        for (let src of [0, 1, 2]) {
                            for (let cur of [0, 1, 2]) {
                                //待刪中者, 其tag之時間即首次確知缺漏之時刻
                                starts.push({ src, cur, A, S, tag, miss: tag !== null && A === 0 ? tag : null })
                            }
                        }
                    }
                }
            }
            let r = await searchStates({ starts, maxFault: 1, tol, debounce, versions: [0, 1] })
            check(r)
            let kinds = r.stuck.map(({ end: { src, cur, A, S, tag } }) => {
                assert.ok(src !== 0 && src === cur && tag === null && A === S && A !== src, JSON.stringify({ src, cur, A, S, tag }))
                return A === 0 ? '無紀錄' : '紀錄為另一內容'
            })
            assert.deepEqual([...new Set(kinds)].sort(), ['無紀錄', '紀錄為另一內容'].sort())
        })

    }

    it('搜尋之鑑別力: 缺漏未滿容許時間即釋放者可檢出, 停住者可檢出', async function() {
        //tag之時間早於首次確知缺漏之時刻, 依該tag到期即釋放
        let r = await searchStates({ starts: [{ ...empty, S: 1, tag: tol * 10, miss: 0 }], maxFault: 0, tol, versions: [0] })
        assert.deepEqual([...new Set(r.bads.map((v) => v.msg))], ['the trigger record is removed before the tolerance has elapsed since the item was first found missing'])
        r = await searchStates({ starts: [{ ...empty, src: 1, cur: 1 }], maxFault: 0, tol, versions: [1] })
        assert.deepEqual([r.bads.length, r.stuck.length > 0], [0, true])
    })

})
