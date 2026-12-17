import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,delimiter,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import test from 'node:test'

const source=fileURLToPath(new URL('../',import.meta.url))
const seed=resolve(process.env.TIDAL_NAV_STORE || join(source,'public/store'))
const issue='2026-12-16T15:59:55.000Z', next='2026-12-16T16:04:00.000Z'
const sha=value=>createHash('sha256').update(value).digest('hex')
const partNames=['report','version','market','news','calendar']
const clockHook=`
import {appendFileSync} from 'node:fs'
const now=Number(process.env.FIXED_TEST_MS); if(!Number.isFinite(now)) throw Error('missing test clock')
const real=globalThis.Date
globalThis.Date=class extends real{
  constructor(...args){super(...(args.length?args:[now]))}
  static now(){return now}
}
globalThis.fetch=()=>{appendFileSync(process.env.TEST_FETCH_TRACE,'attempted\u005cn');throw Error('test is offline')}
`
function fixture(t,{copyArchive=true,storeSource=seed}={}) {
  const git=mkdtempSync(join(tmpdir(),'tidal-report-writer-'))
  t.after(()=>rmSync(git,{recursive:true,force:true}))
  const store=join(git,'public/store')
  mkdirSync(store,{recursive:true})
  mkdirSync(join(git,'scripts'))
  mkdirSync(join(git,'feeds'))
  // Execute the exact checkout scripts against separate raw snapshots.
  for (const k of ['lib','ui','content'])symlinkSync(join(source,k),join(git,k),'dir')
  for(const p of ['scripts/report.mjs','scripts/reportWriteGuard.mjs','scripts/version.mjs','feeds/refresh.py','package.json'])
    if(existsSync(join(source,p)))copyFileSync(join(source,p),join(git,p))
  for(const k of partNames)if(copyArchive||k!=='report')copyFileSync(join(storeSource,k+'.json'),join(store,k+'.json'))
  const hook=join(git,'frozen-clock.mjs'), fetchTrace=join(git,'fetch-attempted')
  writeFileSync(hook,clockHook)
  const file=k=>join(store,k+'.json')
  const raw=k=>existsSync(file(k))?readFileSync(file(k)):null
  const get=k=>JSON.parse(raw(k))
  const put=(k,v)=>writeFileSync(file(k),JSON.stringify(v))
  const setClock=(marketAt,newsAt)=>{
    put('market',{...get('market'),asOf:marketAt})
    put('news',{...get('news'),checked:newsAt})
  }
  function command(bin,args,at,{model=false}={}) {
    const r=spawnSync(bin,args,{cwd:git,env:{
      PATH:dirname(process.execPath)+delimiter+process.env.PATH,TZ:'UTC',FIXED_TEST_MS:String(Date.parse(at)),
      TEST_FETCH_TRACE:fetchTrace,NODE_OPTIONS:'--import='+pathToFileURL(hook).href,
      ...(model?{REPORT_API_KEY:'offline-test-not-a-credential',REPORT_BASE_URL:'https://example.invalid/report',REPORT_MODEL:'test-only'}:{})
    },encoding:'utf8',timeout:20000})
    assert(!r.error,r.error?.message)
    return r
  }
  const report=(at,args=['--force'],options)=>command(process.execPath,['--experimental-strip-types','scripts/report.mjs',...args],at,options)
  const stamp=(at)=>command(process.execPath,['scripts/version.mjs'],at)
  const snap=()=>Object.fromEntries(partNames.map(k=>[k,raw(k)]))
  return {git,raw,get,put,setClock,command,report,stamp,snap,fetchTrace,store}
}
function held(f,result,before,code) {
  assert.equal(result.status,1,result.stdout+'\n'+result.stderr)
  assert.match(result.stderr,new RegExp('^::error title='+code+'::','m'))
  assert.deepEqual(f.snap(),before,'no store snapshot or marker is replaced on hold')
  assert(!existsSync(f.fetchTrace),'a held candidate must not call a model')
  assert.deepEqual(readdirSync(f.store).filter(name=>name.includes('.tmp-')),[])
}

test('Mac forced writer holds a Beijing-midnight inversion despite an exact-looking local marker, then valid data signs normally',t=>{
  const f=fixture(t)
  // Candidate source clock leads author by 10s, well inside the collection
  // admission window. A raw cache plus two matching local marker files still
  // cannot establish that this file is the latest public report.
  f.setClock('2026-12-16T15:59:52.000Z','2026-12-16T16:00:05.000Z')
  const before=f.snap(), marker={hash:'7'.repeat(64),reportHash:sha(before.report),built:issue}
  for(const name of ['.previous.json','.cached.json'])writeFileSync(join(f.git,name),JSON.stringify(marker))
  const blocked=f.report(issue,undefined,{model:true})
  held(f,blocked,before,'REPORT_HOLD_CUTOFF')
  assert.match(blocked.stderr,/消息截止时刻晚于本次签发/)
  assert.match(blocked.stderr,/没有已核实的线上上一版/)
  assert(!blocked.stderr.includes('offline-test-not-a-credential'))
  f.setClock('2026-12-16T16:03:55.000Z','2026-12-16T16:03:56.000Z')
  const valid=f.report(next)
  assert.equal(valid.status,0,valid.stderr)
  const saved=f.get('report').reports
  assert.equal(saved[0].day,'2026-12-17')
  assert.equal(saved[0].created,next)
  assert.deepEqual(saved.slice(1),JSON.parse(before.report).reports,'valid history has no edits or removals on the next day')
  assert.equal(f.stamp('2026-12-16T16:04:08.000Z').status,0)
  assert.equal(f.get('version').reportHash,sha(f.raw('report')))
  assert(!existsSync(f.fetchTrace))
})

test('the same-day writer shortcut preserves ordinary behavior but cannot bypass a source-clock hold',t=>{
  const f=fixture(t)
  const existing={...f.get('report').reports[0],day:'2026-12-16',
    created:'2026-12-16T15:30:00.000Z',asOf:'2026-12-16T15:28:00.000Z',
    newsAsOf:'2026-12-16T15:29:00.000Z',mode:'模型辅助'}
  f.put('report',{reports:[existing]})
  f.setClock('2026-12-16T15:59:53.000Z','2026-12-16T15:59:50.000Z')
  const good=f.snap()
  const skip=f.report(issue,[],{model:true})
  assert.equal(skip.status,0,skip.stderr)
  assert.match(skip.stdout,/日报已生成，--force/)
  assert.deepEqual(f.snap(),good)
  assert(!existsSync(f.fetchTrace))
  f.setClock('2026-12-16T15:59:55.000000000000001Z','2026-12-16T15:59:50.000Z')
  const wrong=f.snap()
  held(f,f.report(issue,[],{model:true}),wrong,'REPORT_HOLD_CUTOFF')
  held(f,f.report(issue,['--dry-run'],{model:true}),wrong,'REPORT_HOLD_CUTOFF')
})

test('unusable historical dates, future or missing cutoffs, and invalid directories hold before next valid issue', t=>{
  const f=fixture(t)
  f.setClock('2026-12-16T16:03:55.000Z','2026-12-16T16:03:56.000Z')
  const original=f.get('report').reports[0]
  const good={...original,created:'2026-12-16T15:30:00.000Z',day:'2026-12-16',
    asOf:'2026-12-16T15:27:00Z',newsAsOf:'2026-12-16T15:29:00Z'}
  const old={...original,created:'2026-12-15T15:30:00.000Z',day:'2026-12-15',
    asOf:'2026-12-15T15:27:00Z',newsAsOf:'2026-12-15T15:29:00Z'}
  const variants=[
    {reports:[good,{...old,newsAsOf:'2026-12-15T15:31:00Z'}]},
    {reports:[good,{...old,newsAsOf:undefined}]},
    {reports:[good,{...old,day:'2026-12-14'}]},
    {reports:[good,{...good}]},
    {reports:[good,{...old,created:'2040-12-15T15:30:00Z',day:'2040-12-15'}]},
    {reports:[good,{...old,sections:[]}]},
    {reports:[good],revisions:[old]},
    {'reports':'fake'},
    null,
  ]
  for(const changed of variants) {
    f.put('report',changed)
    const before=f.snap()
    held(f,f.report(next,undefined,{model:true}),before,'REPORT_HOLD_HISTORY')
  }
  writeFileSync(join(f.store,'report.json'),'{"untrusted":"\n::warning title=injected::danger"')
  const before=f.snap(), result=f.report(next)
  held(f,result,before,'REPORT_HOLD_HISTORY')
  assert(!result.stderr.includes('title=injected'))
  assert.match(result.stderr,/已有日报存档无法解析/)
})

test('no prior report cannot turn future or invalid news into a strong local issue; a normal initial run can recover',t=>{
  const f=fixture(t,{copyArchive:false})
  const hostile='\n::warning title=attacker::DO_NOT_WRITE'
  f.setClock('2026-12-16T15:59Z',hostile)
  const before=f.snap(),blocked=f.report(issue)
  held(f,blocked,before,'REPORT_HOLD_CUTOFF')
  assert(!blocked.stderr.includes('DO_NOT_WRITE'))
  f.setClock('2026-12-16T15:59:54.001202999999999Z','2026-12-16T23:59:55.000000000000000+08:00')
  assert.equal(f.report(issue).status,0)
  assert.equal(f.get('report').reports[0].created,issue)
  assert.equal(f.get('report').reports[0].newsAsOf,'2026-12-16T23:59:55.000000000000000+08:00')
  assert(!existsSync(f.fetchTrace))
})

test('the unmodified Python feed entry propagates the real Node writer hold; safe data later recovers',t=>{
  const f=fixture(t)
  // Only fetch/collector I/O is substituted. Execute actual main(), which
  // calls the actual Node writer with check=True, then handles its exit status.
  const py=`
import pathlib, runpy, sys
source = sys.argv[1]
scope = runpy.run_path(source)
sys.argv = [source, '--news-only']
scope['main'].__globals__['news'] = lambda: pathlib.Path('rss-fixture-read').touch()
scope['main']()
`
  f.setClock('2026-12-16T15:59:52.000Z','2026-12-16T16:00:05.000Z')
  const before=f.snap(), blocked=f.command('python3',['-B','-c',py,'feeds/refresh.py'],issue)
  held(f,blocked,before,'REPORT_HOLD_CUTOFF')
  assert.match(blocked.stderr,/CalledProcessError/)
  assert(existsSync(join(f.git,'rss-fixture-read')))
  f.setClock('2026-12-16T16:03:55.000Z','2026-12-16T16:03:56.000Z')
  const normal=f.command('python3',['-B','-c',py,'feeds/refresh.py'],next)
  assert.equal(normal.status,0,normal.stderr)
  assert.equal(f.get('report').reports[0].created,next)
  assert(!existsSync(f.fetchTrace))
})

test('the committed initial report and ordinary no-news narrative still use the original writer',t=>{
  const f=fixture(t,{storeSource:join(source,'public/store')})
  const initial='2026-12-12T17:39:04.834Z'
  const current=f.get('report').reports[0]
  assert.equal(current.day,'2026-12-13')
  const demo=f.report(initial,['--seed'])
  assert.equal(demo.status,0,demo.stderr)
  const first=f.get('report').reports[0]
  assert.equal(first.created,initial)
  assert.equal(first.mode,'AI 研究首刊')
  const older=f.get('news')
  f.put('news',{...older,items:[],sources:{}})
  const later=f.report('2026-12-13T17:39:04.834Z')
  assert.equal(later.status,0,later.stderr)
  const [b,a]=f.get('report').reports
  assert.equal(b.day,'2026-12-14')
  assert.equal(b.newsAsOf,older.checked,'no new or fake cutoff is supplied for an empty collection')
  assert.deepEqual(a,first)
  assert(!existsSync(f.fetchTrace))
})

test('only finite late source clocks can be considered for a future independent predecessor check',async()=>{
  const {checkReportWrite,ReportWriteHold}=await import('../scripts/reportWriteGuard.mjs')
  const iso='2026-12-16T15:59:55.000Z'
  const earlier='2026-12-16T15:59:54.999999999999999Z',later='2026-12-16T15:59:55.000000000000001Z'
  const legal={issued:iso,marketAt:earlier,newsAt:iso}
  assert.doesNotThrow(()=>checkReportWrite({reports:[]},legal))
  const prior={reports:[{day:'2026-12-16',created:'2026-12-16T15:57:00Z',
    asOf:'2026-12-16T15:56Z',newsAsOf:'2026-12-16T15:56Z',
    sections:Array.from({length:7},(_,i)=>({title:'旧稿第 '+(i+1)+' 节',rows:[]}))}]}
  function eligibility(opts,existing=prior){
    try{checkReportWrite(existing,{...legal,...opts});return 'none'}
    catch(e){assert(e instanceof ReportWriteHold);return e.mayVerifyPrior}
  }
  assert.equal(eligibility({newsAt:later}),true)
  assert.equal(eligibility({marketAt:later,newsAt:later}),true)
  assert.equal(eligibility({marketAt:later,newsAt:undefined}),false)
  assert.equal(eligibility({marketAt:'invalid',newsAt:later}),false)
  assert.equal(eligibility({newsAt:later},{reports:[{created:iso}]}),false)
  assert.equal(eligibility({newsAt:later},{reports:[]}),false)
})

test('damaged sections in an older issue stop the writer even before a late-cutoff predecessor check',async t=>{
  const {checkReportWrite,ReportWriteHold}=await import('../scripts/reportWriteGuard.mjs')
  const f=fixture(t)
  const original=f.get('report').reports[0]
  const latest={...original,created:issue,day:'2026-12-16',asOf:issue,newsAsOf:issue}
  const old={...original,created:'2026-12-15T15:55:00Z',day:'2026-12-15',
    asOf:'2026-12-15T15:54Z',newsAsOf:'2026-12-15T15:54Z'}
  const badRows=old.sections.map((s,i)=>i===1 ? {...s,rows:'not a list'} : s)
  for(const sections of [Array(7).fill(null),Array(7).fill({}),badRows]) {
    const archive={reports:[latest,{...old,sections}]}
    f.put('report',archive)
    for(const newsAt of [next,'2026-12-16T16:04:00.000000000000001Z']) {
      f.setClock(issue,newsAt)
      assert.throws(()=>checkReportWrite(archive,{issued:next,marketAt:issue,newsAt}),e=>
        e instanceof ReportWriteHold && e.code==='REPORT_HOLD_HISTORY' && e.mayVerifyPrior===false)
      const before=f.snap(), result=f.report(next,['--force'],{model:true})
      held(f,result,before,'REPORT_HOLD_HISTORY')
      assert.match(result.stderr,/已有日报第 2 条/)
    }
  }
})

test('damaged sections cannot be kept by a same-day model shortcut or removed by force',t=>{
  const f=fixture(t)
  const head={...f.get('report').reports[0],day:'2026-12-16',created:issue,
    asOf:issue,newsAsOf:issue,mode:'模型辅助',sections:Array(7).fill(null)}
  f.put('report',{reports:[head]})
  f.setClock(issue,issue)
  const before=f.snap()
  for(const args of [[],['--force'],['--dry-run']]) {
    const result=f.report(issue,args,{model:true})
    held(f,result,before,'REPORT_HOLD_HISTORY')
    assert.match(result.stderr,/已有日报第 1 条/)
  }
})

test('seven readable sections allow empty row lists and absent legacy metadata, not blank or malformed entries',async t=>{
  const {checkReportWrite}=await import('../scripts/reportWriteGuard.mjs')
  const f=fixture(t)
  const sections=f.get('report').reports[0].sections.map(({title})=>({title,rows:[]}))
  const old={day:'2026-12-16',created:issue,asOf:issue,newsAsOf:issue,sections}
  const clocks={issued:next,marketAt:issue,newsAt:issue}
  for(const last of [null,[],7,'text',{rows:[]},{title:42,rows:[]},{title:'　 \t',rows:[]},
    {title:'历史'},{title:'历史',rows:null},{title:'历史',rows:{}}]) {
    const bad={...old,sections:[...sections.slice(0,6),last]}
    assert.throws(()=>checkReportWrite({reports:[bad]},clocks),{code:'REPORT_HOLD_HISTORY',mayVerifyPrior:false})
  }
  f.put('report',{reports:[old]})
  f.setClock(issue,issue)
  const result=f.report(next)
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(f.get('report').reports[1],old)
})

test('invalid UTF-8 inside a historical string cannot be silently replaced or sent for verification',t=>{
  const f=fixture(t)
  const old=f.get('report').reports[0]
  old.sections[6].title='DO_NOT_ECHO-x'
  f.put('report',{reports:[old]})
  const damaged=f.raw('report')
  const i=damaged.indexOf('DO_NOT_ECHO-x')
  assert(i>=0)
  damaged[i+'DO_NOT_ECHO-'.length]=0xff
  writeFileSync(join(f.store,'report.json'),damaged)
  for(const newsAt of [issue,'2026-12-16T16:04:00.001Z']) {
    f.setClock(issue,newsAt)
    const before=f.snap(), result=f.report(next,['--force'],{model:true})
    held(f,result,before,'REPORT_HOLD_HISTORY')
    assert(!result.stderr.includes('DO_NOT_ECHO'))
  }
  // An actually encoded replacement character is valid UTF-8, not proof of corruption.
  old.sections[6].title='历史 \uFFFD'
  f.put('report',{reports:[old]})
  f.setClock(issue,issue)
  const valid=f.report(next)
  assert.equal(valid.status,0,valid.stderr)
  assert.deepEqual(f.get('report').reports[1],old)
})

test('ambiguous duplicate archive keys cannot silently discard history, even with escapes or a late cutoff',t=>{
  const f=fixture(t)
  const archive=f.get('report')
  // A key repeated in sibling objects is legal, as are punctuation, non-BMP
  // code points, JSON escapes and whitespace outside strings.
  for(const s of archive.reports[0].sections.slice(0,2))
    s['🗞️ "注记": [], \\'] = '旧稿中的 "reports":[] 和 \\ 都是正文'
  const valid=JSON.stringify(archive,null,2).replace('"title":','"tit\\u006ce" \t:')
  const duplicate=valid.slice(0,-1)+',"repor\\u0074s":[]}'
  const nested=valid.replace('"rows":','"rows":null,"ro\\u0077s":')
  const equal=valid.slice(0,-1)+',"reports":'+JSON.stringify(archive.reports)+'}'
  assert.equal(JSON.parse(duplicate).reports.length,0)
  assert.notEqual(nested,valid)
  assert.deepEqual(JSON.parse(nested),archive)
  assert.deepEqual(JSON.parse(equal),archive)
  for(const raw of [duplicate,nested,equal]) {
    writeFileSync(join(f.store,'report.json'),raw)
    for(const newsAt of [issue,'2026-12-16T16:04:00.001Z']) {
      f.setClock(issue,newsAt)
      const before=f.snap()
      held(f,f.report(next,['--force'],{model:true}),before,'REPORT_HOLD_HISTORY')
    }
  }
  writeFileSync(join(f.store,'report.json'),valid)
  f.setClock(issue,issue)
  const result=f.report(next)
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(f.get('report').reports.slice(1),archive.reports)
})

test('a dangling archive link is not a missing first edition',t=>{
  const f=fixture(t,{copyArchive:false})
  const file=join(f.store,'report.json')
  symlinkSync('missing.json',file,'file')
  f.setClock(issue,issue)
  const before=f.snap()
  held(f,f.report(next,['--force'],{model:true}),before,'REPORT_HOLD_HISTORY')
  assert(readdirSync(f.store,{withFileTypes:true}).some(entry=>entry.name==='report.json' && entry.isSymbolicLink()))

  const fresh=fixture(t,{copyArchive:false})
  fresh.setClock(issue,issue)
  assert.equal(fresh.raw('report'),null)
  const first=fresh.report(next)
  assert.equal(first.status,0,first.stderr)
  assert.deepEqual(fresh.get('report').reports.map(r=>r.created),[next])
})

// Build from the unmodified producer's actual values, at an older date so
// malformed metadata cannot be dropped as part of replacing the latest issue.
const metaTargets=[
  ['mode',r=>r,'mode'],['note',r=>r,'note'],
  ['hint',r=>r.sections[3],'hint'],['kind',r=>r.sections[3].rows[0],'kind'],
  ...['key','date','source','frequency','delay'].map(key=>[key,r=>r.metrics[0],key])
]
const oldIssue='2026-12-15T15:58:00.000Z'
function atHistoricalDate(issue,date) {
  return {...issue,day:date.slice(0,10),created:date,asOf:date,newsAsOf:date}
}

test('each evidenced nontext field in an older issue blocks normal and late-cutoff publication',async t=>{
  const {checkReportWrite,ReportWriteHold}=await import('../scripts/reportWriteGuard.mjs')
  const f=fixture(t), original=f.get('report').reports[0]
  const latest=atHistoricalDate(original,issue)
  for(const [label,target,key] of metaTargets) {
    const old=atHistoricalDate(structuredClone(original),oldIssue)
    target(old)[key]=key==='key'?[target(old)[key]]:{label:'DO_NOT_ECHO'}
    const archive={reports:[latest,old]}
    f.put('report',archive)
    for(const newsAt of [issue,'2026-12-16T16:04:00.000000000000001Z']) {
      f.setClock(issue,newsAt)
      const before=f.snap(), result=f.report(next,['--force'],{model:true})
      held(f,result,before,'REPORT_HOLD_HISTORY')
      assert.match(result.stderr,/已有日报第 2 条/,label)
      assert(!result.stderr.includes('DO_NOT_ECHO'))
      assert.throws(()=>checkReportWrite(archive,{issued:next,marketAt:issue,newsAt}),e=>
        e instanceof ReportWriteHold && e.code==='REPORT_HOLD_HISTORY' && e.mayVerifyPrior===false)
    }
  }
})

test('a broken same-day model issue neither short-circuits nor disappears on force',t=>{
  const f=fixture(t)
  const original=atHistoricalDate(structuredClone(f.get('report').reports[0]),issue)
  original.mode='模型辅助'
  original.sections[3].rows[0].kind={toString:null,valueOf:null}
  f.put('report',{reports:[original]})
  f.setClock(issue,issue)
  const before=f.snap()
  for(const args of [[],['--force'],['--dry-run']]) {
    const result=f.report(issue,args,{model:true})
    held(f,result,before,'REPORT_HOLD_HISTORY')
    assert.match(result.stderr,/已有日报第 1 条/)
  }
})

test('the actual Python entry keeps malformed metric metadata until a trusted prior is restored',t=>{
  const f=fixture(t)
  const truePrior=f.raw('report')
  const old=f.get('report')
  old.reports.at(-1).metrics.at(-1).delay={toString:null,valueOf:null}
  f.put('report',old)
  f.setClock(issue,issue)
  const py=`
import pathlib,runpy,sys
script=sys.argv[1]
scope=runpy.run_path(script)
sys.argv=[script,'--news-only']
scope['main'].__globals__['news']=lambda:pathlib.Path('rss-shape-fixture').touch()
scope['main']()
`
  const run=()=>f.command('python3',['-B','-c',py,'feeds/refresh.py'],next)
  const before=f.snap()
  const bad=run()
  held(f,bad,before,'REPORT_HOLD_HISTORY')
  assert.match(bad.stderr,/CalledProcessError/)
  assert(existsSync(join(f.git,'rss-shape-fixture')))
  // This is fixture restoration, not a repair attempted by the writer.
  writeFileSync(join(f.store,'report.json'),truePrior)
  const resumed=run()
  assert.equal(resumed.status,0,resumed.stderr)
  const reports=f.get('report').reports
  assert.equal(reports[0].created,next)
  assert.deepEqual(reports.slice(1),JSON.parse(truePrior).reports)
})

test('legacy omission and already-filtered reader fields remain admitted without changing their raw values',t=>{
  const f=fixture(t)
  const old=atHistoricalDate(structuredClone(f.get('report').reports[0]),oldIssue)
  for(const [,target,key] of metaTargets)delete target(old)[key]
  const section=old.sections[3]
  section.rows.push(null,7,'旧读法会过滤此文本')
  section.rows[0].links=[{name:{label:'不支持'},url:[]},false]
  section.rows[0].title={label:'已有 text() 保护'}
  old.metrics.push(null,'旧读法会过滤此条')
  old.metrics[0].name={label:'已有 text() 保护'}
  old.sections[6].rows=[]
  old.extension={future:['original',9]}
  f.setClock(issue,issue)
  f.put('report',{reports:[old]})
  const result=f.report(next)
  assert.equal(result.status,0,result.stderr)
  assert.deepEqual(f.get('report').reports[1],old)
})
