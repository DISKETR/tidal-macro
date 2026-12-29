import {test} from 'node:test'
import assert from 'node:assert/strict'
import {downloadNvda} from '../ui/nvdaExport.js'

const options={asOf:'2026-12-24',n:1,mode:'each',side:'偏空',regime:'全部'}
const entry={
  date:'2026-12-17',close:110,side:'偏空',regime:'震荡',stop:115,reason:'量缩',condition:'测试',invalid:'越线',
  privateNote:'PRIVATE',
  horizons:[
    {n:1,date:'2026-12-18',ret:-1.2,verdict:'同向',breach:null},
    {n:3,date:'2026-12-22',ret:5,verdict:'反向',breach:'2026-12-21'},
    {n:5,date:'2026-12-24',ret:0,verdict:'持平',breach:'2026-12-21'}
  ]
}

function capture(t) {
  let file,clicks=0,disposed
  t.mock.method(URL,'createObjectURL',blob=>{file=blob;return 'blob:fixture'})
  t.mock.method(URL,'revokeObjectURL',url=>{disposed=url})
  t.mock.method(globalThis,'setTimeout',fn=>fn())
  const link={click(){clicks++}}
  globalThis.document={createElement:name=>{assert.equal(name,'a');return link}}
  t.after(()=>{delete globalThis.document})
  return async()=>{
    assert.equal(clicks,1)
    assert.equal(disposed,link.href)
    assert.match(link.download,/\.csv$/)
    assert.equal(file.type,'text/csv;charset=utf-8')
    const csv=Buffer.from(await file.arrayBuffer()).toString()
    assert.ok(csv.startsWith('\uFEFF'))
    assert.ok(!csv.includes('PRIVATE'))
    return csv.slice(1).trimEnd().split('\r\n')
  }
}

const cells=row=>row.slice(1,-1).split('","')
function asObject(header,line) {
  const names=cells(header),data=cells(line)
  assert.equal(names.length,data.length)
  return Object.fromEntries(names.map((key,i)=>[key,data[i]]))
}

test('exports all rows and all horizons, distinguishes zero, pending and later breaches',async t=>{
  const result=capture(t)
  const recent={...entry,date:'2026-12-23',horizons:[{...entry.horizons[0],date:'2026-12-24'},
    ...[3,5].map(n=>({n,date:null,ret:null,verdict:'未到期',breach:null}))]}
  assert.equal(downloadNvda([recent,...Array(30).fill(entry)],options),true)
  const [head,...rows]=await result()
  assert.equal(cells(head)[12],'T+1 日期')
  assert.deepEqual(cells(head).slice(-3),['截至所选周期收盘失效','筛选结果','筛选周期'])
  assert.equal(cells(rows.at(-1))[12],'2026-12-18')
  assert.equal(rows.length,31)
  const first=asObject(head,rows[0]),last=asObject(head,rows.at(-1))
  assert.equal(first['T+5 NVDA涨跌(%)'],'')
  assert.equal(first['T+5 方向验证'],'未到期')
  assert.equal(last['T+5 NVDA涨跌(%)'],'0')
  assert.equal(last['T+5 首次收盘失效日'],'2026-12-21')
  assert.equal(last.验证截止日,options.asOf)
  assert.equal(last.统计口径,'各自到期')
  assert.equal(last.筛选周期,'')
  assert.equal(last.所选周期,'T+1')
  assert.equal(last['所选周期NVDA涨跌(%)'],'-1.2')
  assert.equal(last.截至所选周期收盘失效,'未触发')
})

test('all groups include unclassified records without an invented benchmark',async t=>{
  const result=capture(t)
  const groups=['震荡','未分类'].map(regime=>({regime,side:'偏空',total:1,hit:0,rate:0,failed:1,
    segments:1,baseTotal:2,baseHit:1,baseRate:50}))
  assert.equal(downloadNvda([entry,{...entry,regime:'未分类'}],{...options,n:3,groups,filterLabel:'期间收盘失效'}),true)
  const [head,a,b]=await result()
  assert.equal(cells(head)[12],'T+1 日期')
  assert.deepEqual(cells(head).slice(-3),['基准同向率(%)','筛选结果','筛选周期'])
  assert.equal(cells(a)[12],'2026-12-18')
  const known=asObject(head,a),unknown=asObject(head,b)
  assert.equal(known.统计口径,'同批起点')
  assert.equal(known.筛选方向,'全部')
  assert.equal(known.筛选结果,'全部')
  assert.equal(known.筛选周期,'')
  assert.equal(known.截至所选周期收盘失效,'已触发')
  assert.equal(known['基准同向率(%)'],'50')
  assert.equal(unknown.研判日市场环境,'未分类')
  assert.equal(unknown.行情段数,'')
  assert.equal(unknown.基准样本数,'')
})

test('escapes quoted text and neutralizes formulas while preserving numeric signs',async t=>{
  const result=capture(t)
  assert.ok(downloadNvda([{...entry,reason:'  =1,"x"\n',condition:'\t＋2'}],options))
  const [,row]=await result()
  assert.ok(row.includes(`"'  =1,""x"" "`))
  assert.ok(row.includes(`"' ＋2"`))
  assert.ok(row.includes('"-1.2"'))
})

test('empty, future and unsupported exports never create files',t=>{
  const create=t.mock.method(URL,'createObjectURL',()=>{})
  globalThis.document={createElement:()=>({})}
  t.after(()=>{delete globalThis.document})
  assert.equal(downloadNvda([],options),false)
  assert.equal(downloadNvda([entry],{...options,asOf:'2026-12-20'}),false)
  assert.equal(downloadNvda([entry],{...options,n:2}),false)
  assert.equal(create.mock.callCount(),0)
})

test('list retains the selected outcome filter and its own period',async t=>{
  const result=capture(t)
  assert.ok(downloadNvda([entry],{...options,mode:'common',filterLabel:'期间收盘失效'}))
  const [head,line]=await result()
  const row=asObject(head,line)
  assert.equal(row.所选周期,'T+1')
  assert.equal(row.筛选结果,'期间收盘失效')
  assert.equal(row.筛选周期,'T+5')
})

for (const [filterLabel,expected] of [['期间收盘失效','T+3'],['全部','']]) {
  test('environment list filter period for '+filterLabel,async t=>{
    const result=capture(t)
    assert.ok(downloadNvda([entry],{...options,n:3,mode:'common',regime:'震荡',filterLabel}))
    const [head,line]=await result()
    const row=asObject(head,line)
    assert.equal(row.所选周期,'T+3')
    assert.equal(row.筛选结果,filterLabel)
    assert.equal(row.筛选周期,expected)
  })
}
