import assert from 'node:assert/strict'
import test from 'node:test'
import market from '../public/store/market.json' with {type:'json'}
import {readMarketSeries} from '../ui/market.js'
import {globalMarket} from '../ui/globalMarkets.js'
import {historyDeskPatch,historyWindow,snapshotHistory} from '../ui/snapshotHistory.js'

const m=readMarketSeries(market)
const now=Date.parse(market.asOf)

test('desk links land on the exact verified reading across calendar windows',()=>{
  for (const id of ['us2y','real','usd','gold','oil']) {
    const history=snapshotHistory(m,id,now)
    for (const months of [1,3,12,0]) {
      const {rows}=historyWindow(history,months)
      for (const [date,value] of [rows[0],rows.at(-2)]) {
        const patch=historyDeskPatch(id,m[id],months,date)
        if (!months && !patch) {
          assert(Date.parse(m[id].asOf)-Date.parse(date)>1825*86400000)
          continue
        }
        assert.equal(patch.deskDay,date)
        const {pinned}=globalMarket(m,id,patch.days,now,patch.deskDay)
        assert.equal(pinned.date,date)
        assert.equal(pinned.value,value)
      }
    }
  }
})

test('desk widens as needed for calendar boundaries and never shifts the selected date',()=>{
  const item={asOf:'2024-03-31',retrievedAt:'2024-04-01T00:00:00Z'}
  for (const [months,date,days] of [[1,'2024-03-01',30],[1,'2024-02-29',90],
    [3,'2024-01-01',90],[3,'2023-12-31',365],[12,'2023-03-31',1095],[0,'2024-03-31',1825]]) {
    assert.deepEqual(historyDeskPatch('us2y',item,months,date),
      {days,deskDay:date,through:null,chartFrom:null,chartTo:null})
  }
  for (const day of ['2024-02-30','2024-04-01','2019-03-31'])
    assert.equal(historyDeskPatch('us2y',item,0,day),null)
  for (const id of ['spx','nasdaq','vix','etf','__proto__'])
    assert.equal(historyDeskPatch(id,item,3,item.asOf),null)
  for (const field of ['asOf','retrievedAt'])
    assert.equal(historyDeskPatch('us2y',{...item,[field]:null},3,item.asOf),null)
})
