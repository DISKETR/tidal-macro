import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync,execFileSync} from 'node:child_process'
import {createHash,randomUUID} from 'node:crypto'
import {appendFileSync,chmodSync,copyFileSync,existsSync,linkSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,delimiter,join,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {reportCarryMaxBytes} from '../scripts/reportCarry.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const seed=resolve(process.env.TIDAL_NAV_STORE || join(root,'public/store'))
const names=['market','news','calendar','report']
const issue='2026-12-17T09:33:45.000Z'
const before='2026-12-17T09:33:44.999999999999999Z'
const later='2026-12-17T17:33:45.000000000000001+08:00'
const built='2026-12-17T09:33:47.120Z'
const priorBuilt='2026-12-17T05:08:05.123Z'
const key='TIDAL_REPORT_CARRY_SHA256'
const credentialCanary=randomUUID()
const run='80000024001'
const attempt='2'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const reads=readFileSync(join(root,'tests/verifiedReportPrior.test.mjs'),'utf8')
const at=reads.indexOf('\nasync function rejects(')
assert(at>0 && reads.indexOf('\nasync function rejects(',at+1)<0)
function exactlyOne(text,search,replacement) {
  const match=text.match(search)
  assert.equal(match?.length,1,'exactly one pre-existing fixture binding')
  return text.replace(search,replacement)
}
// Same independent C3 transcript already used for the K2 reader and byte pins.
// Keep the full existing setup, URLs and assertions. Only substitute which
// separately supplied known report the simulated observer witnessed and install
// an in-process fetch interceptor. No verifier exports or product knobs change.
let transport=exactlyOne(reads.slice(0,at),/^import \{verifyReportPrior,verifyReportPriorOffline\} from '[^']+'$/gm,
  "import {appendFileSync,readFileSync} from 'node:fs'")
transport=exactlyOne(transport,/^const original=Buffer\.from\([^\n]+$/gm,
  "const original=readFileSync(process.env.TEST_CARRY_REFERENCE)")
transport+=`
const real=globalThis.Date
const fixed=Number(process.env.TEST_CARRY_CLOCK)
if (!Number.isFinite(fixed)) throw Error('Missing isolated clock')
globalThis.Date=class extends real {
  constructor(...args){super(...(args.length?args:[fixed]))}
  static now(){return fixed}
}
const s=setup({legacy:process.env.TEST_CARRY_LEGACY==='1',changed:({p,args,n})=>{
  // These are controlled HTTP-Date envelopes, not a recording of a response.
  args.date=new Date(fixed).toUTCString()
  if (p==='actions/workflows/pages-release-receipt.yml' && process.env.TEST_CARRY_UNAVAILABLE==='1') args.status=404
  if (p==='/tidal-macro/store/report.json' && n===1 && process.env.TEST_CARRY_MUTATE)
    appendFileSync(process.env.TEST_CARRY_MUTATE,' ')
}})
// Inject deterministic I/O failures only in this isolated test process.
const versionFault=process.env.TEST_CARRY_VERSION_FAULT
if (versionFault && process.platform!=='darwin') {
  const {default:fs}=await import('node:fs/promises')
  const {lstat,open,rename}=fs
  const hit=()=>appendFileSync(process.env.TEST_CARRY_IO_TRACE,versionFault)
  const target=name=>String(name).startsWith('/proc/self/fd/') && String(name).endsWith('/version.json')
  let replaced=false
  if (versionFault==='target') fs.lstat=async(name,...args)=>{
    if (target(name)) hit()
    return lstat(name,...args)
  }
  fs.rename=async(from,to)=>{
    if (versionFault==='rename' && target(to)) {hit();throw Error('offline rename fault')}
    await rename(from,to)
    if (target(to)) replaced=true
  }
  fs.open=async(name,...args)=>{
    if (versionFault==='readback' && replaced && target(name)) {hit();throw Error('offline readback fault')}
    try {return await open(name,...args)} catch(error) {
      if (versionFault==='occupied staging path' && error.code==='EEXIST' && String(name).endsWith('.tmp')) hit()
      throw error
    }
  }
}
const disappearance=process.env.TEST_CARRY_DISAPPEAR
if (disappearance==='pending') {
  const {default:fs}=await import('node:fs/promises')
  const originalLstat=fs.lstat.bind(fs)
  fs.lstat=async(path,...args)=>{
    const observed=await originalLstat(path,...args)
    if (path==='.tidal-report-carry-pending') {
      await fs.unlink(path)
      appendFileSync(process.env.TEST_CARRY_TRACE,'fixture observed pending then removed it'+String.fromCharCode(10))
    }
    return observed
  }
}
if (disappearance==='digest') process.env=new Proxy(process.env,{
  getOwnPropertyDescriptor(target,key) {
    const observed=Reflect.getOwnPropertyDescriptor(target,key)
    if (key==='TIDAL_REPORT_CARRY_SHA256' && observed) {
      delete target[key]
      appendFileSync(target.TEST_CARRY_TRACE,'fixture observed digest property then removed it'+String.fromCharCode(10))
    }
    return observed
  }
})
globalThis.fetch=async(address,opts)=>{
  const url=new URL(address)
  assert(!url.href.includes(reportDigest),'the original digest is not disclosed to a request')
  appendFileSync(process.env.TEST_CARRY_TRACE,url.pathname+'\\n')
  try {return await s.transport.fetcher(address,opts)} catch(error) {
    appendFileSync(process.env.TEST_CARRY_TRACE,'unexpected transport error\\n')
    throw error
  }
}
`
const actualWorkflow=readFileSync(join(root,'.github/workflows/pages.yml'),'utf8')
const validation=actualWorkflow.split('      - name: Validate snapshots and stamp version\n')[1]
  .split('      - uses: actions/upload-pages-artifact@v4\n')[0]
const tail=validation.split("          python3 - <<'PY'\n")[1].split('          PY\n')[0]
  .replace(/^          /gm,'')
assert.match(tail,/before\.get\(k\) and stamp\(v\[k\]\) < stamp\(before\[k\]\)/)
assert.match(tail,/min\(\(v\['newsAt'\],v\['marketAt'\]\),key=stamp\)/)
// Apple may ship a python3 whose fromisoformat rejects long fractions.
// Run the unchanged Pages tail with a capable interpreter from the test PATH.
const tailPython=['python3','python3.12','python3.13','python3.14','python3.11'].find(bin=>
  spawnSync(bin,['-I','-B','-c',"from datetime import datetime; datetime.fromisoformat('"+later+"')"]).status===0)
const feedMain=`
import pathlib, runpy, sys
source=sys.argv[1]
scope=runpy.run_path(source)
sys.argv=[source,'--news-only']
scope['main'].__globals__['news']=lambda: pathlib.Path('rss-fixture-read').touch()
scope['main']()
`

function fixture(t,{issued=issue,stamped=built}={}) {
  // Node resolves the script through the physical directory. Give the isolated
  // runner the same spelling even when macOS TMPDIR starts with /var.
  const tmp=mkdtempSync(join(realpathSync(tmpdir()),'tidal-carry-d1-'))
  t.after(()=>rmSync(tmp,{recursive:true,force:true}))
  const repo=join(tmp,'repo'),runner=join(tmp,'runner'),store=join(repo,'public/store')
  const envDir=join(runner,'_runner_file_commands')
  const envPath=join(envDir,'set_env_7a76b0a0-ad71-4dc2-9157-3dc3df5cc613')
  for (const dir of [store,envDir,join(repo,'scripts'),join(repo,'feeds')]) mkdirSync(dir,{recursive:true,mode:0o700})
  writeFileSync(envPath,'',{mode:0o600})
  for (const folder of ['lib','ui','content']) symlinkSync(join(root,folder),join(repo,folder),'dir')
  for (const p of ['scripts/report.mjs','scripts/reportWriteGuard.mjs','scripts/reportCarry.mjs','scripts/reportCarryDarwin.py',
    'scripts/verified-report-prior.mjs','scripts/version.mjs','feeds/refresh.py','package.json'])
    copyFileSync(join(root,p),join(repo,p))
  const file=k=>join(store,k+'.json')
  const raw=k=>readFileSync(file(k))
  const read=k=>JSON.parse(raw(k))
  const write=(k,value)=>writeFileSync(file(k),Buffer.isBuffer(value)?value:JSON.stringify(value))
  for (const k of [...names,'version']) copyFileSync(join(seed,k+'.json'),file(k))
  const reference=join(tmp,'witness-report'), trace=join(tmp,'fetch-trace')
  const hook=join(tmp,'transport.mjs')
  writeFileSync(hook,transport)
  writeFileSync(reference,raw('report'))
  const pending=join(repo,'.tidal-report-carry-pending')
  const token=join(runner,'tidal-report-carry-'+run+'-'+attempt+'.json')
  const used=token+'.used'
  const official={GITHUB_ACTIONS:'true',GITHUB_REPOSITORY:'DISKETR/tidal-macro',GITHUB_REPOSITORY_ID:'1496372932',
    GITHUB_REF:'refs/heads/main',GITHUB_WORKFLOW_REF:'DISKETR/tidal-macro/.github/workflows/pages.yml@refs/heads/main',
    GITHUB_JOB:'build',GITHUB_EVENT_NAME:'workflow_dispatch',GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,
    GITHUB_SHA:'a'.repeat(40),GITHUB_WORKSPACE:repo,RUNNER_TEMP:runner,GITHUB_ENV:envPath}
  const runChild=(bin,args,time=issue,extra=official)=>{
    const result=spawnSync(bin,args,{cwd:repo,env:{PATH:dirname(process.execPath)+delimiter+process.env.PATH,TZ:'UTC',
      NODE_OPTIONS:'--import='+pathToFileURL(hook).href,TEST_CARRY_CLOCK:String(Date.parse(time)),
      TEST_CARRY_REFERENCE:reference,TEST_CARRY_TRACE:trace,...extra},encoding:'utf8',timeout:20000})
    assert(!result.error,result.error?.message)
    return result
  }
  const report=(args=['--force'],extra=official)=>runChild(process.execPath,
    ['--experimental-strip-types','scripts/report.mjs',...args],issued,extra)
  const scheduled=extra=>runChild('python3',['-B','-c',feedMain,'feeds/refresh.py'],issued,
    {...official,GITHUB_EVENT_NAME:'schedule',...extra})
  const markerEnv=()=>{
    const match=/^TIDAL_REPORT_CARRY_SHA256=([0-9a-f]{64})\n(?![\s\S])/.exec(readFileSync(envPath,'ascii'))
    assert(match,'simulated runner actually received exactly one fixed SHA line')
    return match[1]
  }
  const version=(extra={},time=stamped)=>runChild(process.execPath,['scripts/version.mjs'],time,
    {...official,get [key](){return readFileSync(envPath).length ? markerEnv() : undefined},...extra})
  const python=(extra={})=>{
    assert(tailPython,'The Pages tail needs Python 3.11+ with long fractional ISO timestamps')
    return runChild(tailPython,['-B','-c',tail],stamped,{SNAPSHOT_SHA:'',...extra})
  }
  const dates=(marketAt,newsAt)=>{
    write('market',{...read('market'),asOf:marketAt})
    write('news',{...read('news'),checked:newsAt})
  }
  const snap=()=>Object.fromEntries([...names,'version'].map(k=>[k,sha(raw(k))]))
  const calls=()=>existsSync(trace)?readFileSync(trace,'utf8').trim().split('\n'):[]
  return {repo,runner,store,envPath,official,tmp,reference,pending,token,used,report,scheduled,version,python,issued,stamped,
    dates,snap,raw,read,write,file,calls}
}
// The Darwin helper runs isolated with an empty environment. Only in a
// negative fixture, wrap its real entry point and observe the pinned FDs.
// A generic refusal before the intended operation must fail the test.
function checkVersionFault(f,fault) {
  const trace=join(f.tmp,'io-stage')
  if (process.platform==='darwin') {
    const helper=join(f.repo,'scripts/reportCarryDarwin.py')
    copyFileSync(helper,helper+'.real')
    writeFileSync(helper,`
import os, runpy
fault=${JSON.stringify(fault)}
def hit():
    with open(${JSON.stringify(trace)},'a') as out:
        out.write(fault)
stat, replace, open_fd = os.stat, os.replace, os.open
replaced=False
def observe(path,*args,**kw):
    if path=='version.json' and kw.get('dir_fd')==4:
        hit()
    return stat(path,*args,**kw)
def commit(src,dst,**kw):
    global replaced
    pinned=dst=='version.json' and kw.get('src_dir_fd')==3 and kw.get('dst_dir_fd')==4
    if pinned and fault=='rename':
        hit()
        raise OSError('offline rename fault')
    replace(src,dst,**kw)
    replaced=pinned
def checked_open(path,flags,*args,**kw):
    if fault=='readback' and replaced and path=='version.json' and kw.get('dir_fd')==4:
        hit()
        raise OSError('offline readback fault')
    try:
        return open_fd(path,flags,*args,**kw)
    except FileExistsError:
        if fault=='occupied staging path' and kw.get('dir_fd')==3 and path.endswith('.tmp'):
            hit()
        raise
if fault=='target':
    os.stat=observe
os.replace, os.open=commit, checked_open
runpy.run_path(__file__+'.real',run_name='__main__')
`)
  }
  held(f.version({TEST_CARRY_VERSION_FAULT:fault,TEST_CARRY_IO_TRACE:trace}),'REPORT_CARRY_VERSION')
  assert.equal(existsSync(trace) && readFileSync(trace,'utf8'),fault,'must reach '+fault+' exactly once')
}

function ok(out) {
  assert.equal(out.status,0,out.stdout+'\n'+out.stderr)
}
function held(out,code,reason) {
  assert(!out.stdout.includes(credentialCanary) && !out.stderr.includes(credentialCanary),
    'the synthetic credential must not appear in either output stream')
  assert.equal(out.status,1,out.stdout+'\n'+out.stderr)
  assert.match(out.stderr,new RegExp('^::error title='+code+'::','m'))
  if (reason) assert.match(out.stderr,reason)
}
function complete(f,{kind,legacy=false,mac=false}={}) {
  const snapshots=f.snap(), raws=names.map(f.raw), source={
    marketAt:f.read('market').asOf,newsAt:f.read('news').checked
  }
  assert.deepEqual(readdirSync(f.store).sort(),['calendar','market','news','report','version'].map(k=>k+'.json'))
  const result=mac?f.report(undefined,{...f.official,TEST_CARRY_LEGACY:legacy?'1':'0'}):
    f.scheduled({TEST_CARRY_LEGACY:legacy?'1':'0'})
  ok(result)
  assert.match(result.stdout,/已核实上次线上日报原件/)
  assert.deepEqual(f.snap(),snapshots,'report step did not write the old original or any marker')
  const paths=f.calls()
  assert.deepEqual(paths.filter(p=>p.startsWith('/tidal-macro/store/')),[
    '/tidal-macro/store/version.json','/tidal-macro/store/report.json','/tidal-macro/store/version.json'])
  assert.equal(paths.some(p=>p.endsWith('/contents/scripts/version.mjs')),legacy)
  assert(!paths.includes('unexpected transport error'))
  assert(!paths.some(p=>p.startsWith('/v1')||p.endsWith('/logs')||p.endsWith('/zip')))
  for (const file of [f.pending,f.token]) {
    const st=lstatSync(file)
    assert(st.isFile() && (st.mode&0o777)===0o600)
  }
  assert.equal(lstatSync(f.pending).size,0)
  const markerBefore=lstatSync(f.file('version'))
  execFileSync('cp',[f.file('version'),join(f.repo,'.cached.json')],{cwd:f.repo})
  ok(f.version())
  const markerAfter=lstatSync(f.file('version'))
  assert(markerAfter.isFile() && markerAfter.nlink===1 && markerAfter.ino!==markerBefore.ino)
  assert.equal(markerAfter.mode,markerBefore.mode)
  assert.equal(markerAfter.gid,markerBefore.gid)
  assert(!readdirSync(f.repo).some(name=>name.startsWith('.tidal-report-carry-version-')))
  assert.deepEqual(f.read('version'),{hash:sha(Buffer.concat(raws)),
    files:Object.fromEntries(names.slice(0,3).map((k,i)=>[k,sha(raws[i])])),reportHash:sha(raws[3]),built:f.stamped,
    reportCarry:{kind:'cutoff',heldAt:f.issued,priorBuilt,reportHash:sha(raws[3]),blocked:kind}})
  ok(f.python(mac?{SNAPSHOT_SHA:'b'.repeat(40)}:{}))
  const meta=f.read('version')
  assert.deepEqual([meta.marketAt,meta.newsAt],[source.marketAt,source.newsAt])
  assert.equal(meta.reportCarry.reportHash,sha(f.raw('report')))
  for (let i=0;i<raws.length;i++) assert.deepEqual(f.raw(names[i]),raws[i])
  assert(existsSync(f.used))
  assert.deepEqual(readdirSync(f.store).sort(),['calendar','market','news','report','version'].map(k=>k+'.json'))
  return meta
}

test('actual Mac force uses the production verifier with the full controlled prior receipt; news late by only a tiny fraction',t=>{
  const f=fixture(t)
  f.dates(before,later)
  const meta=complete(f,{kind:'news',mac:true})
  assert.equal(meta.snapshot,'b'.repeat(40))
  assert.equal(meta.freshAt,before)
  const original=f.snap()
  held(f.version(), 'REPORT_CARRY_VERSION',/已经使用/)
  held(f.report(), 'REPORT_HOLD_CARRY',/已有异常/)
  assert.deepEqual(f.snap(),original)
})

test('actual Python entry preserves the locally exact legacy prior, not a reissued archive; market can lead within original 120 seconds',t=>{
  const f=fixture(t)
  const forcedLate='2026-12-17T09:35:45.000Z'
  assert.equal(Date.parse(forcedLate)-Date.parse(issue),120000)
  f.dates(forcedLate,'2026-12-17T09:33:45Z')
  const meta=complete(f,{kind:'market',legacy:true})
  assert(existsSync(join(f.repo,'rss-fixture-read')))
  assert.equal(meta.snapshot,'')
  assert.equal(meta.freshAt,meta.newsAt)
})

test('both late with equal Python microseconds selects original news spelling, then next normal job removes marker',t=>{
  const f=fixture(t)
  f.dates('2026-12-17T09:33:45.000000000000001Z','2026-12-17T09:33:45.000000000000002Z')
  const first=complete(f,{kind:'both',mac:true})
  assert.equal(first.freshAt,first.newsAt,'Python intentionally truncates to microseconds and takes news on a tie')
  const tar=f.raw('report')
  const nextEnv={...f.official,GITHUB_RUN_ATTEMPT:'3',GITHUB_RUN_ID:'80000024002'}
  // Fresh runner checkout: the pending flag was never cached or uploaded.
  rmSync(f.pending)
  writeFileSync(f.envPath,'')
  f.dates(issue,issue)
  ok(f.report(undefined,nextEnv))
  assert.notDeepEqual(f.raw('report'),tar)
  const normal=JSON.parse(f.raw('report'))
  assert.equal(normal.reports[0].created,issue)
  ok(f.version(nextEnv))
  assert(!Object.hasOwn(f.read('version'),'reportCarry'))
  assert(!existsSync(f.pending))
  assert.equal(readFileSync(f.envPath).length,0)
})

test('untrusted witnesses, missing authority and old-cache guesses stop without reporting or changing snapshots',async t=>{
  for (const [name,setup] of Object.entries({
    'no receipt workflow':f=>({...f.official,TEST_CARRY_UNAVAILABLE:'1'}),
    'mismatching original on the public edge':f=>{writeFileSync(f.reference,Buffer.from('{}'));return f.official},
    'untrusted local step':()=>({}),
    'pull request run':f=>({...f.official,GITHUB_EVENT_NAME:'pull_request'}),
    'foreign workflow':f=>({...f.official,GITHUB_WORKFLOW_REF:'other'}),
    'wrong repository id':f=>({...f.official,GITHUB_REPOSITORY_ID:'123'})
  })) await t.test(name,st=>{
    const f=fixture(st)
    f.dates(before,later)
    writeFileSync(join(f.repo,'.previous.json'),f.raw('version'))
    writeFileSync(join(f.repo,'.cached.json'),f.raw('version'))
    const saved=f.snap(),env=setup(f)
    const canVerify=['no receipt workflow','mismatching original on the public edge'].includes(name)
    const result=f.report(undefined,{...env,REPORT_API_KEY:credentialCanary,
      REPORT_BASE_URL:'https://example.invalid',REPORT_MODEL:'offline'})
    held(result,canVerify||name==='wrong repository id'?'REPORT_HOLD_CARRY':'REPORT_HOLD_CUTOFF')
    assert.deepEqual(f.snap(),saved)
    assert.equal(readFileSync(f.envPath).length,0)
    assert.equal(f.calls().length>0,canVerify)
  })
})

test('genuine history is independently earlier than the trusted build at microsecond precision',async t=>{
  for (const [name,created,shouldCarry] of [
    ['equal','2026-12-17T05:08:05.123000Z',true],
    ['equal with original valid +08:00 spelling','2026-12-17T13:08:05.123000+08:00',true],
    ['later by one microsecond','2026-12-17T05:08:05.123001Z',false],
    ['later by one microsecond with +08:00','2026-12-17T13:08:05.123001+08:00',false]
  ]) await t.test(name,st=>{
    const f=fixture(st)
    const origin=f.read('report')
    f.write('report',{reports:[{...origin.reports[0],day:'2026-12-17',created,
      asOf:'2026-12-17T05:07:12Z',newsAsOf:'2026-12-17T05:07:13Z'},...origin.reports.slice(1)]})
    writeFileSync(f.reference,f.raw('report'))
    f.dates(before,later)
    if (shouldCarry) {
      complete(f,{kind:'news',mac:true})
      assert.equal(f.read('report').reports[0].created,created,'source time and original spelling are both preserved')
    }
    else {
      const saved=f.snap()
      held(f.report(), 'REPORT_HOLD_CARRY',/原稿签发晚于/)
      assert.equal(f.calls().filter(p=>p==='/tidal-macro/store/version.json').length,2)
      assert.deepEqual(f.snap(),saved)
      assert.equal(readFileSync(f.envPath).length,0)
    }
  })
})

test('an actual two-step carry crosses Beijing midnight but does not create a new dated issue',t=>{
  const f=fixture(t,{issued:'2026-12-17T15:59:58.000Z',stamped:'2026-12-17T16:00:04.000Z'})
  f.dates('2026-12-17T15:59:50Z','2026-12-18T00:00:01.000+08:00')
  const raw=f.raw('report')
  const oldDays=f.read('report').reports.map(r=>r.day)
  const meta=complete(f,{kind:'news',mac:true})
  assert.equal(meta.newsAt,'2026-12-18T00:00:01.000+08:00')
  assert.equal(meta.reportCarry.heldAt,'2026-12-17T15:59:58.000Z')
  assert.deepEqual(f.read('report').reports.map(r=>r.day),oldDays)
  assert.deepEqual(f.raw('report'),raw)
})

test('ordinary and explicit no-commit branches do not manufacture a carry',async t=>{
  for (const [name,args,setup,code] of [
    ['normal exact/equivalent cutoff',['--force'],f=>f.dates(issue,'2026-12-17T17:33:45.000000000000000+08:00')],
    ['normal late clock qualified 24:00',['--force'],f=>f.dates('2026-12-16T24:00Z',before)],
    ['explicit dry run',['--dry-run'],f=>f.dates(before,later),'REPORT_HOLD_CUTOFF'],
    ['explicit seed',['--seed'],f=>f.dates(before,later),'REPORT_HOLD_CUTOFF'],
    ['missing source',[],f=>f.dates(undefined,later),'REPORT_HOLD_CUTOFF'],
    ['only carry cannot use 24:00',['--force'],f=>f.dates('2026-12-17T24:00Z',before),'REPORT_HOLD_CARRY'],
    ['corrupt old archive',[],f=>{f.dates(before,later);f.write('report',Buffer.from('{"reports":[],"reports":[]}'))},'REPORT_HOLD_HISTORY']
  ]) await t.test(name,st=>{
    const f=fixture(st)
    setup(f)
    const saved=f.snap(), result=f.report(args)
    if (code) {held(result,code);assert.deepEqual(f.snap(),saved)}
    else {
      ok(result);ok(f.version())
      assert(!Object.hasOwn(f.read('version'),'reportCarry'))
    }
    assert.deepEqual(f.calls(),[])
    for (const p of [f.pending,f.token,f.used]) assert(!existsSync(p))
    assert.equal(readFileSync(f.envPath).length,0)
  })
})

test('extra carry byte limits accept exact lengths and reject one extra byte without affecting normal authoring',async t=>{
  const expected={market:8*1024**2,news:2*1024**2,calendar:2*1024**2,report:4*1024**2}
  assert.deepEqual(reportCarryMaxBytes,expected)
  for (const [name,max] of Object.entries(expected)) for (const plus of [0,1]) await t.test(name+' +'+plus,st=>{
    const f=fixture(st)
    f.dates(before,later)
    f.write(name,Buffer.concat([f.raw(name),Buffer.alloc(max+plus-f.raw(name).length,32)]))
    if (name==='report') writeFileSync(f.reference,f.raw('report'))
    assert.equal(f.raw(name).length,max+plus)
    if (plus===0) complete(f,{kind:'news',mac:true})
    else {
      const raw=f.snap()
      held(f.report(),'REPORT_HOLD_CARRY',new RegExp(name+' 原件超出'))
      assert.deepEqual(f.snap(),raw)
      assert.deepEqual(f.calls(),[])
      if (name==='market'||name==='news') {
        const saved=f.read(name), key=name==='market'?'asOf':'checked'
        const normal=Buffer.from(JSON.stringify({...saved,[key]:before}))
        f.write(name,Buffer.concat([normal,Buffer.alloc(max+plus-normal.length,32)]))
        if (name==='market') {
          const news=f.read('news')
          f.write('news',{...news,checked:before})
        }
      } else f.dates(before,before)
      assert.equal(f.raw(name).length,max+plus)
      ok(f.report())
      ok(f.version())
      assert(!Object.hasOwn(f.read('version'),'reportCarry'))
    }
  })
})

test('any raw replacement before and after verifying prior blocks the entire carry even when JSON is unchanged',async t=>{
  for (const name of names) for (const phase of ['inside proof','after handoff']) await t.test(name+' / '+phase,st=>{
    const f=fixture(st)
    f.dates(before,later)
    const version=f.raw('version'), report=f.raw('report')
    if (phase==='inside proof') {
      held(f.report(undefined,{...f.official,TEST_CARRY_MUTATE:f.file(name)}),'REPORT_HOLD_CARRY',/四件原始字节/)
      held(f.version(),'REPORT_CARRY_VERSION',/不完整/)
      assert.equal(readFileSync(f.envPath).length,0)
    } else {
      ok(f.report())
      appendFileSync(f.file(name),' ')
      held(f.version(),'REPORT_CARRY_VERSION',/四件原始字节/)
    }
    assert.deepEqual(f.raw('version'),version)
    assert.deepEqual(f.raw('report'),name==='report'?Buffer.concat([report,Buffer.from(' ')]):report)
  })
})

test('the three handoff locations, the exact run attempt, and the existing job time window fail closed independently',async t=>{
  for (const [name,breakHandoff,why] of [
    ['lost env',f=>{writeFileSync(f.envPath,'');return []},/不完整/],
    ['lost temp',f=>{rmSync(f.token);return []},/不完整/],
    ['lost workspace',f=>{rmSync(f.pending);return []},/不完整/],
    ['both temp and env lost',f=>{rmSync(f.token);writeFileSync(f.envPath,'');return []},/不完整/],
    ['bad digest',()=>[{[key]:'0'.repeat(64)}],/摘要不一致/],
    ['extra line in digest',()=>[{[key]:'0'.repeat(64)+'\n'}],/不完整/],
    ['different run',()=>[{GITHUB_RUN_ID:'80000024002'}],/不完整/],
    ['different attempt',()=>[{GITHUB_RUN_ATTEMPT:'3'}],/不完整/],
    ['foreign commit',()=>[{GITHUB_SHA:'b'.repeat(40)}],/不属于/],
    ['expired',()=>[{},'2026-12-17T09:43:45.001Z'],/时窗/],
    ['clock reversal',()=>[{},'2026-12-17T09:33:44.999Z'],/时窗/],
    ['non-empty sentinel',f=>{appendFileSync(f.pending,' ');return []},/零字节/],
    ['changed token bytes',f=>{appendFileSync(f.token,' ');return []},/摘要不一致/],
    ['fake matching token of another attempt',f=>{
      const saved=JSON.parse(readFileSync(f.token))
      const body=JSON.stringify({...saved,attempt:'1'})
      writeFileSync(f.token,body)
      return [{[key]:sha(body)}]
    },/不属于/],
    ['temp symlink',f=>{const bytes=readFileSync(f.token);rmSync(f.token);const other=join(f.tmp,'elsewhere');writeFileSync(other,bytes);symlinkSync(other,f.token);return []},/无法安全/],
    ['temp directory',f=>{rmSync(f.token);mkdirSync(f.token,0o700);return []},/私有文件/],
    ['temp FIFO',f=>{rmSync(f.token);execFileSync('mkfifo',[f.token]);return []},/私有文件/],
    ['hard link to temp',f=>{linkSync(f.token,join(f.tmp,'second-link'));return []},/私有文件/],
    ['workspace symlink',f=>{rmSync(f.pending);symlinkSync(f.token,f.pending);return []},/无法安全/],
    ['foreign version context',()=>[{GITHUB_JOB:'test'}],/非正式/],
    ['job changed and env digest absent',()=>[{GITHUB_JOB:'test',[key]:undefined}],/非正式/],
    ['Actions bit lost with env digest absent',()=>[{GITHUB_ACTIONS:undefined,[key]:undefined}],/非正式/],
    ['workspace only with all runner locators gone',f=>{
      rmSync(f.token)
      return [{GITHUB_ACTIONS:undefined,GITHUB_JOB:undefined,GITHUB_WORKSPACE:undefined,
        RUNNER_TEMP:undefined,GITHUB_RUN_ID:undefined,GITHUB_RUN_ATTEMPT:undefined,[key]:undefined}]
    },/非正式/],
    ['located temp only and Actions bit absent',f=>{
      rmSync(f.pending)
      return [{GITHUB_ACTIONS:undefined,[key]:undefined}]
    },/非正式/],
    ['located used only after probe identity changes',f=>{
      rmSync(f.pending);rmSync(f.token)
      writeFileSync(f.used,'',{mode:0o600})
      return [{GITHUB_JOB:'test',[key]:undefined}]
    },/非正式/]
  ]) await t.test(name,st=>{
    const f=fixture(st)
    f.dates(before,later)
    const original=f.snap()
    ok(f.report())
    held(f.version(...breakHandoff(f)),'REPORT_CARRY_VERSION',why)
    assert.deepEqual(f.snap(),original)
  })
})

test('writer refuses to contact prior service if the new environment handoff is unsafe or already occupied',async t=>{
  for (const [name,mutate] of [
    ['existing line',f=>appendFileSync(f.envPath,'already=1\n')],
    ['symlink',f=>{rmSync(f.envPath);symlinkSync(f.file('version'),f.envPath)}],
    ['missing environment path',f=>rmSync(f.envPath)],
    ['unwritable environment',f=>chmodSync(f.envPath,0o400)],
    ['environment FIFO',f=>{rmSync(f.envPath);execFileSync('mkfifo',[f.envPath])}],
    ['aliased workspace',f=>{
      const alias=join(f.tmp,'workspace-link')
      symlinkSync(f.repo,alias,'dir')
      f.official.GITHUB_WORKSPACE=alias
    }],
    ['not within workspace',f=>{f.official.GITHUB_WORKSPACE=f.tmp}],
    ['previous workspace flag',f=>writeFileSync(f.pending,'',{mode:0o600})],
    ['previous temp file',f=>writeFileSync(f.token,'',{mode:0o600})],
  ]) await t.test(name,st=>{
    const f=fixture(st)
    f.dates(before,later)
    const snap=f.snap()
    mutate(f)
    held(f.report(),'REPORT_HOLD_CARRY')
    assert.deepEqual(f.calls(),[])
    assert.deepEqual(f.snap(),snap)
  })
})

test('unchanged Pages tail still refuses to overwrite newer published data and does not erase a valid carry on success',t=>{
  const f=fixture(t)
  f.dates(before,later)
  ok(f.report());ok(f.version())
  const marker=f.raw('version')
  writeFileSync(join(f.repo,'.previous.json'),JSON.stringify({marketAt:'2026-12-17T09:34:00.000Z'}))
  const python=f.python()
  assert.equal(python.status,1,python.stdout+'\n'+python.stderr)
  assert.match(python.stderr,/Refusing to overwrite newer published data: marketAt/)
  assert.deepEqual(f.raw('version'),marker,'the workflow fails before its final write or artifact upload')
})

test('a carry stage does not modify unsafe version destinations or harmless fixture canaries',async t=>{
  for (const [kind,mutate] of [
    ['symlink',f=>symlinkSync(f.canary,f.file('version'))],
    ['dangling symlink',f=>symlinkSync(join(f.repo,'absent'),f.file('version'))],
    ['multiple links',f=>linkSync(f.canary,f.file('version'))],
    ['directory',f=>mkdirSync(f.file('version'))],
    ['FIFO',f=>execFileSync('mkfifo',[f.file('version')])],
    ['unknown removed destination',()=>{}],
  ]) await t.test(kind,st=>{
    const f=fixture(st)
    f.dates(before,later)
    ok(f.report())
    f.canary=join(f.tmp,'plain-private-fixture-canary')
    const expected=Buffer.from('inert testing canary, not a report or a release')
    writeFileSync(f.canary,expected)
    const four=names.map(f.raw)
    rmSync(f.file('version'))
    mutate(f)
    // The original cp is read-only. Run it only for fixture targets that
    // are regular or name a regular canary; never block on a FIFO.
    if (kind==='symlink'||kind==='multiple links') {
      execFileSync('cp',[f.file('version'),join(f.repo,'.cached.json')],{cwd:f.repo})
      assert.deepEqual(readFileSync(join(f.repo,'.cached.json')),expected)
    }
    const stat=kind==='unknown removed destination'?null:lstatSync(f.file('version'))
    checkVersionFault(f,'target')
    assert(!existsSync(f.used))
    if (stat) {
      const now=lstatSync(f.file('version'))
      assert.equal(now.ino,stat.ino)
      assert.equal(now.mode,stat.mode)
    } else assert(!existsSync(f.file('version')))
    assert.deepEqual(readFileSync(f.canary),expected)
    assert.deepEqual(names.map(f.raw),four)
    assert(!readdirSync(f.repo).some(name=>name.startsWith('.tidal-report-carry-version-')))
  })
})

test('a linked Darwin helper is never executed and cannot consume a Mac carry',t=>{
  const f=fixture(t)
  f.dates(before,later)
  ok(f.report())
  const saved=f.snap(), token=readFileSync(f.token), original=lstatSync(f.file('version'))
  const helper=join(f.repo,'scripts/reportCarryDarwin.py'), outside=join(f.tmp,'outside.py')
  const ran=join(f.tmp,'linked-helper-ran')
  writeFileSync(outside,`with open(${JSON.stringify(ran)}, 'xb') as marker: marker.write(b'executed')\n`)
  rmSync(helper)
  symlinkSync(outside,helper)
  const result=f.version()
  assert(!existsSync(ran),'the linked script must not run, even if signing ultimately fails')
  if (process.platform==='darwin') {
    held(result,'REPORT_CARRY_VERSION')
    assert(!existsSync(f.used))
    assert.deepEqual(f.snap(),saved)
    assert.equal(lstatSync(f.file('version')).ino,original.ino)
    assert.deepEqual(readFileSync(f.token),token)
    assert.equal(lstatSync(f.pending).size,0)
    assert(!readdirSync(f.repo).some(name=>name.startsWith('.tidal-report-carry-version-')))
    // Retry the very same handoff with the genuine helper.
    rmSync(helper)
    copyFileSync(join(root,'scripts/reportCarryDarwin.py'),helper)
    ok(f.version())
  } else ok(result) // Linux signs without the Darwin helper.
  assert(existsSync(f.used))
  assert.equal(f.read('version').reportCarry.reportHash,saved.report)
})

test('atomic carry prepares the full marker in a safe inode, preserves ordinary permissions, and fails closed on I/O errors',async t=>{
  await t.test('0640 marker is replaced in a new inode then the original Python tail succeeds',st=>{
    const f=fixture(st)
    f.dates(before,later)
    chmodSync(f.file('version'),0o640)
    const out=complete(f,{kind:'news',mac:true})
    assert.equal(out.reportHash,sha(f.raw('report')))
    assert.equal(lstatSync(f.file('version')).mode&0o777,0o640)
    assert(lstatSync(f.file('version')).isFile())
  })
  for (const fault of ['rename','readback','occupied staging path']) await t.test(fault,st=>{
    const f=fixture(st)
    f.dates(before,later)
    ok(f.report())
    const four=names.map(f.raw), old=f.raw('version')
    const draft=join(f.repo,'.tidal-report-carry-version-'+run+'-'+attempt+'.tmp')
    const standIn=Buffer.from('this file was not created by the version stage')
    if (fault==='occupied staging path') writeFileSync(draft,standIn)
    const prior=lstatSync(f.file('version'))
    checkVersionFault(f,fault)
    const current=lstatSync(f.file('version'))
    assert.equal(existsSync(f.used),fault!=='occupied staging path')
    assert.equal(current.mode,prior.mode)
    assert.equal(current.gid,prior.gid)
    assert.equal(current.nlink,1)
    if (fault==='readback') {
      assert.notEqual(current.ino,prior.ino)
      assert.equal(f.read('version').reportCarry.reportHash,sha(four[3]))
      assert.equal(f.read('version').hash,sha(Buffer.concat(four)))
    } else assert.equal(current.ino,prior.ino)
    assert.deepEqual(names.map(f.raw),four)
    if (fault!=='readback') assert.deepEqual(f.raw('version'),old)
    if (fault==='occupied staging path') assert.deepEqual(readFileSync(draft),standIn)
    else assert(!existsSync(draft))
  })
})

test('a demonstrably ordinary version must not need carry-only directories, identities, permissions or even a pre-existing marker',async t=>{
  for (const [name,envFor] of [
    ['ordinary production root and runner',()=>({})],
    ['ordinary workspace 0775',f=>{chmodSync(f.repo,0o775);return {}}],
    ['ordinary runner 0775',f=>{chmodSync(f.runner,0o775);return {}}],
    ['both ordinary directories 0775',f=>{chmodSync(f.repo,0o775);chmodSync(f.runner,0o775);return {}}],
    ['runner locator absent',()=>({RUNNER_TEMP:undefined})],
    ['declared runner locator does not exist',f=>({RUNNER_TEMP:join(f.tmp,'absent-runner')})],
    ['workflow workspace declaration absent',()=>({GITHUB_WORKSPACE:undefined})],
    ['ordinary local use, missing previous version',f=>{
      rmSync(f.file('version'))
      return Object.fromEntries(Object.keys(f.official).map(k=>[k,undefined]))
    }]
  ]) await t.test(name,st=>{
    const f=fixture(st)
    f.dates(issue,issue)
    ok(f.report())
    const four=names.map(f.raw)
    ok(f.version(envFor(f)))
    assert.deepEqual(f.read('version'),{
      hash:sha(Buffer.concat(four)),files:{market:sha(four[0]),news:sha(four[1]),calendar:sha(four[2])},
      reportHash:sha(four[3]),built
    })
    assert.deepEqual(names.map(f.raw),four)
    assert.deepEqual(f.calls(),[])
    assert(!existsSync(f.pending) && !existsSync(f.token) && !existsSync(f.used))
  })
})

test('metadata lookup errors and observed credentials do not masquerade as absence',async t=>{
  for (const [name,invalidate] of [
    ['located runner is a file, not a safe directory',f=>{
      const temp=join(f.tmp,'not-directory')
      writeFileSync(temp,'format test only')
      return {RUNNER_TEMP:temp}
    }],
    ['candidate is in a workspace with carry-forbidden mode',f=>{
      ok(f.report())
      chmodSync(f.repo,0o775)
      return {}
    }],
    ['candidate is in a runner with carry-forbidden mode',f=>{
      ok(f.report())
      chmodSync(f.runner,0o775)
      return {}
    }],
    ['known candidate plus missing runner location',f=>{
      ok(f.report())
      return {RUNNER_TEMP:undefined}
    }]
  ]) await t.test(name,st=>{
    const f=fixture(st)
    f.dates(before,later)
    const originals=f.snap()
    held(f.version(invalidate(f)),'REPORT_CARRY_VERSION')
    assert.deepEqual(f.snap(),originals)
  })
})

test('already observed evidence cannot turn into an ordinary version if it disappears before the helper reads it',async t=>{
  for (const kind of ['pending','digest']) await t.test(kind,st=>{
    const f=fixture(st)
    // Only inert local signals, no signed handoff or prior network response.
    if (kind==='pending') writeFileSync(f.pending,'',{mode:0o600})
    const before=f.snap()
    const result=f.version({TEST_CARRY_DISAPPEAR:kind,
      ...(kind==='digest'?{[key]:'a'.repeat(64)}:{})})
    held(result,'REPORT_CARRY_VERSION',/已观察到的异常沿用标识在核验前消失/)
    assert.deepEqual(f.calls(),[kind==='pending'
      ?'fixture observed pending then removed it':'fixture observed digest property then removed it'])
    assert(!existsSync(f.pending) && !existsSync(f.token) && !existsSync(f.used))
    assert.deepEqual(f.snap(),before,'the ordinary marker and all four exact original bodies stay untouched')
  })
})
