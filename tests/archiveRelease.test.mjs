import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {cpSync,mkdtempSync,rmSync,readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {issueRecord,reportLinks} from '../ui/evidence.js'
import recovered from '../content/recovered-reports.json' with {type:'json'}

const sha=(...chunks)=>chunks.reduce((h,b)=>h.update(b),createHash('sha256')).digest('hex')
const files=['market','news','calendar','report']
const env={TZ:'UTC',GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'DISKETR/tidal-macro',
  GITHUB_RUN_ID:'101',GITHUB_RUN_ATTEMPT:'1'}

// Exercise the actual workflow entrypoints, in a scratch project without any
// credentials. No live network or mutation of the repository snapshots.
function deployment(t) {
  const root=mkdtempSync(join(tmpdir(),'tidal-editions-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  for (const name of ['package.json','content','lib','scripts','public']) cpSync(name,join(root,name),{recursive:true})
  const store=join(root,'public/store')
  const web=join(root,'published')
  mkdirSync(web)
  const file=(name,dir=store)=>join(dir,name+'.json')
  const raw=(name,dir)=>readFileSync(file(name,dir))
  const read=(name,dir)=>JSON.parse(raw(name,dir))
  const write=(name,data,dir)=>writeFileSync(file(name,dir),JSON.stringify(data))
  const drop=(name,dir)=>rmSync(file(name,dir),{force:true})
  const publish=(legacy=false)=>{
    const v={hash:sha(...files.map(k=>raw(k,web))),built:new Date().toISOString()}
    if (!legacy) v.reportHash=sha(raw('report',web))
    write('version',v,web)
    write('.previous',v,root)
    return v
  }
  for (const name of files) cpSync(file(name),file(name,web))
  write('report',{reports:[...read('report').reports,recovered[1]]},web) // old, unsorted daily heads
  write('.cached',read('version'),root) // may not have reportHash
  const commands=String.raw`
    import {readFileSync} from 'node:fs'
    import assert from 'node:assert/strict'
    const {TIME,SCRIPT,FAULT,FORCE}=process.env
    Date.now=()=>Date.parse(TIME)
    let calls=0
    globalThis.fetch=async(url,options)=>{
      assert.match(url,/^https:\/\/disketr\.github\.io\/tidal-macro\/store\/(market|news|calendar|version|report)\.json\?ts=\d+$/)
      assert.equal(options.redirect,'error')
      assert.equal(options.credentials,'omit')
      assert.equal(options.cache,'no-store')
      assert(options.signal instanceof AbortSignal)
      const name=new URL(url).pathname.split('/').pop()
      console.log('GET '+name.split('.')[0])
      if (FAULT==='transient' && !calls++) return new Response('',{status:503})
      if (FAULT==='offline') throw Error('No network')
      if (FAULT==='timeout') throw new DOMException('Timed out','TimeoutError')
      if (FAULT==='redirect') return new Response('',{status:302,headers:{location:'https://example.invalid/'}})
      if (FAULT==='429') return new Response('',{status:429})
      if (FAULT==='oversize') return new Response('',{headers:{'content-length':'999999999'}})
      if (FAULT==='corrupt') return new Response('{"reports":[]}')
      return new Response(readFileSync('published/'+name))
    }
    if (FORCE==='yes') process.argv.push('--force')
    await import('./scripts/'+SCRIPT+'.mjs')
  `
  const run=(script,{fault='',time='2026-12-16T03:00:00Z',attempt='1',manual=true}={})=>{
    const result=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',commands],
      {cwd:root,env:{...env,SCRIPT:script,FAULT:fault,TIME:time,FORCE:manual?'yes':'no',GITHUB_RUN_ATTEMPT:attempt},encoding:'utf8'})
    const requests=result.stdout.split('\n').filter(s=>s.startsWith('GET ')).map(s=>s.slice(4))
    return {requests,status:result.status,err:result.stderr}
  }
  return {root,store,web,file,read,write,raw,drop,publish,run}
}

function ok(result,requests=[]) {
  assert.equal(result.status,0,result.err)
  assert.deepEqual(result.requests,requests)
}
function failed(result,re) {
  assert.notEqual(result.status,0)
  assert.match(result.err,re)
}

test('legacy migration verifies full digest, stale cached metadata is not authoritative, hot refresh needs no network',t=>{
  const {read,write,raw,web,publish,run,root}=deployment(t)
  publish(true)
  ok(run('report'),['report','market','news','calendar'])
  ok(run('version'))
  const first=read('report'),meta=read('version')
  assert.equal(meta.hash,sha(...files.map(k=>raw(k))))
  assert.deepEqual(meta.files,Object.fromEntries(files.slice(0,-1).map(k=>[k,sha(raw(k))])))
  assert.equal(meta.reportHash,sha(raw('report')))
  assert.deepEqual(first.recovered,[...recovered].reverse())
  assert.deepEqual(first.reports.at(-1),read('report',web).reports[0])
  assert.equal(reportLinks(first.reports[0]).quotes.size,8)
  write('.previous',meta,root)
  ok(run('report',{time:'2026-12-16T03:15:00Z',fault:'offline',manual:false}))
  ok(run('version'))
  const next=read('report')
  assert.deepEqual(next.revisions,[first.reports[0]])
  assert.equal(issueRecord(next.revisions[0]).hash,issueRecord(first.reports[0]).hash)
  assert.notEqual(read('version').reportHash,meta.reportHash)
  failed(run('version',{attempt:'2'}),/not prepared/)
  write('report',{reports:[...next.reports]})
  failed(run('version'),/not prepared/)
})

test('empty or corrupt cache and absent previous marker restore only verified published originals',t=>{
  const {read,write,file,web,publish,drop,root,run}=deployment(t)
  publish()
  drop('report')
  drop('.previous',root)
  ok(run('report'),['version','report'])
  ok(run('version'))
  const restored=read('report')
  assert.deepEqual(restored.recovered,[...recovered].reverse())
  assert.deepEqual(restored.reports.at(-1),read('report',web).reports[0])
  writeFileSync(file('report'),'{')
  write('.previous',read('version',web),root)
  ok(run('report',{fault:'transient'}),['report','report'])
  ok(run('version'))
  assert.deepEqual(read('report'),restored)
  write('.previous',read('version'),root)
  writeFileSync(file('report'),'{')
  failed(run('report'),/checksum mismatch/)
  failed(run('version'),/SyntaxError/)
})

test('no remote confirmation, timeout, redirect, 429 or corrupt release never authorize cache-only replacement',t=>{
  const {web,file,read,write,publish,run,root,raw,drop}=deployment(t)
  const original=raw('report')
  const v=publish()
  drop('.previous',root)
  failed(run('report',{fault:'offline'}),/No network/)
  write('.previous',v,root)
  for (const [fault,pattern] of [['redirect',/HTTP 302/],['timeout',/TimeoutError/],['429',/HTTP 429/],
    ['oversize',/exceeds recovery limit/],['corrupt',/checksum mismatch/]]) {
    failed(run('report',{fault}),pattern)
    assert.deepEqual(raw('report'),original)
    assert(!existsSync(file('.report-ready',root)))
  }
  failed(run('version'),/report-ready/)
  publish(true)
  write('news',{items:[]},web)
  failed(run('report'),/snapshot checksum mismatch/)
  write('report',{reports:[{...recovered[0],unknown:true}]},web)
  publish()
  failed(run('report'),/Invalid daily issues/)
  assert.deepEqual(raw('report'),original)
  failed(run('version'),/report-ready/)
})

test('no-op editorial run still preserves a verified issue and creates a same-run release receipt',t=>{
  const {web,read,write,run,publish}=deployment(t)
  const issue={...recovered[1],mode:'模型辅助'}
  write('report',{reports:[issue]},web)
  publish()
  ok(run('report',{manual:false}),['report'])
  ok(run('version'))
  assert.deepEqual(read('report').reports,[issue])
  // Exact same timestamp as B, but the editorial's mode (and thus its hash) differs.
  assert.deepEqual(read('report').recovered,[...recovered].reverse())
})

test('a checksum-valid archive cannot attest an issue signed after its publishing build',t=>{
  const {raw,write,publish,run,root}=deployment(t)
  const v=publish(),original=raw('report')
  write('.previous',{...v,built:'2026-12-16T02:26:53.000Z'},root)
  failed(run('report'),/Issue is later than the published build/)
  assert.deepEqual(raw('report'),original)
  failed(run('version'),/report-ready/)
})

test('bad incoming issue keeps the verified archive and a visible warning while valid snapshots can advance',t=>{
  const {web,root,read,write,publish,run}=deployment(t)
  publish()
  const market=read('market')
  // Valid snapshot, but the issue cannot present this future batch as known.
  market.asOf='2026-12-16T03:01:00Z'
  write('market',market)
  const retained=run('report')
  ok(retained,['report'])
  assert.match(retained.err,/warning.*Keeping verified issues/)
  const previous=read('report',web)
  const old=read('report')
  assert.equal(old.retained,true)
  assert.deepEqual(old.reports,[...previous.reports].reverse())
  assert.equal(issueRecord(old.reports[0]).hash,issueRecord(recovered[1]).hash)
  write('.cached',read('version'),root)
  ok(run('version'))
  const meta=read('version')
  assert.equal(read('market').asOf,market.asOf)
  write('.previous',meta,root)
  ok(run('report',{time:'2026-12-16T03:15:00Z',fault:'offline'}))
  assert.equal(read('report').retained,undefined)
  assert.equal(read('report').reports[0].created,'2026-12-16T03:15:00.000Z')
  ok(run('version'))
})
