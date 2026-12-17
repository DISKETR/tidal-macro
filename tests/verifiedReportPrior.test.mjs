import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {verifyReportPrior,verifyReportPriorOffline} from '../scripts/verified-report-prior.mjs'

// Inert compressed fixtures from the named private previews/public publisher
// object. No network or external file is required even on the pre-#35 parent.
// Previous observer 304a9ef:.github/workflows/pages-release-receipt.yml, 36789 bytes,
// SHA-256 3331950d2144d061840165bdbeff44070c23af85de1063d05d80c95cc6e7f269.
// Legacy 568a7e06:scripts/version.mjs, SHA-256 15742f86…; strong ce795822
// scripts/version.mjs SHA-256 0f61cbc0…. These bytes are hashed, never executed.
const stock={
  oldObserver:gunzipSync(Buffer.from(
    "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"+
    "MZxCqGqAYo0vgRw5L578X7HFKqO1jwAA", 'base64')),
  legacy:gunzipSync(Buffer.from(
    "H4sIAAAAAAACA4VTwW7bMAy9+yu0SyWtmVoMawcYcHrYUGwD1hyCnYocFJuOVcuSJ8lxgyL/Xsp2kgVbMQO2LJF85HukVNNa"+
    "F0jpSelsQ6ixBaSlv2pxpzx4mqjR4yV3IAN8k77a/+mbu10b7NFNeg8R7+Qwnlz54FQeaJJb4wMplMto2621ytFiHVwdLBUm"+
    "yE65GPWV/HhzS/lkN7IBnz3SRroaAp1RA73HJZcaTCEd/jqIpdBVUlrHxqiW2JLIXqpIVSB6gRWwqQLK+Vgke6RDMYihTAHP"+
    "ogqNxo0w9gnqndZ0JZTJdVeAZy3n/02A7wlbCDEUP6NbcF5Zg2iNbFmdzetLKp48nvC38OuIP4Tzl4SMZ0722VnKe6Uh5rw8"+
    "4R18t9mP5eJBtNJ5YBiIhqi06NoClZ5OVInFZNlBW04w1dRRthW4KPB3Yh3yO9FaZQJuUPRNqOY35OKCnFwgVP92eeiaNTih"+
    "/L0yCvN+xeRTUVsh/aLkyJrEQgaLsT3jH/52mn+6eX97jQ+P7KwG0UtnGE3TuCqzSdOfAwfioHTgK1KAljsoBPnl0Uw0QqIq"+
    "Xm6hIL87izsRxdqD9nDUYRokfibDeIi8Hq9Xd8g4D9jKI00M+3zAOQtDts1JjOuJ5bvF+gkRxFbqDnuOCtrO5dhk/GmAeZdn"+
    "c/wIW3NO3uT6YMnIksbOkwlDkGVl+8h2pImNliPJZD9dpgaCzF7iIKTDNBRqg7IwWsEz5bN1p3RI8X6R2AHGRbDfl4slXmSz"+
    "YXyfHGevd8juOHyH8R4ncDbMnR+CVLljMSUfL3Pkou2G0S8V5DVWKLUm3sjWVzbgnR5ck1eYkM6SogQAAA==", 'base64')),
  strong:gunzipSync(Buffer.from(
    "H4sIAAAAAAACA4VUXW/aMBR9z6/wXmp7ZW41jU5CCn3YVG2TVh7QnhAPJrkhbhw7sx0oQvz3XScBytZqSCGx77kf59xrq7qx"+
    "LpDCk8LZmlBjc5gU/qbBlfLgaaJ6xD5zIAN8k748vMRmbtcEe4JJ7yHGOwP6nRsfnMoCTTJrfCC5cilt2pVWGVqsg5ujpcQE"+
    "6TkXo76UH8d3lA/2Qmnw6f6QaAjEQUwacYPVyBqtC1pLV0GgI2pg6/GVSQ0mlw4/ex+6TArrWO/VEFsQuZUqCiEwd471saE+"+
    "ynlPgS1oVyrGUCaHZ1GGWuNCGPsE1U5ruhTKZLrNwbOG8/8mwOccWwjRFT+iG3BeWYPRatmwKp1W11Q8edzhb8WvYvzOne8T"+
    "0u85uU0vUj6gcjHn9TneEbtJf8xnj6KRzgNDRzTEPoi2ybEPw86xc2vw4dUOvYSLHsdoCc8xjyqQSZoe1ecvWpf20ISA9tD3"+
    "d1EtT7tHz6GlnCDDYczYRuBLgb8Xq5Ddi8YqE3CBvV6HcjomV1fkDIFQvg55bOsVOKH8gzIK6/+KJAYtNkL6WcFRbBIL6SzG"+
    "bhn/8C9o+mn8/u4WfzwqZTWIrXSG0ckkvpVZTyY/Ow7IvXDgS5KDljvIBfnl0Uw0hkSFvdxATn63FlcianfohPlbwQsZ+k3k"+
    "tbhd3iPjLOAEnWii2+djnAs3ZFufxbgdWL6brZ4wgthI3eKooYK2dRnOFn7UwLzL0in+CVtxTt7k+mhJz5LGgSNDDEHmpd1G"+
    "tj1NHBjZk0wOwxmuIch0H+dv0g3hxSSNuvkYnadntGqVDhM85yS2hHER7Pf5bI7XjVkzfkhOZ2DrkO7pEByPWX8SRt38+85J"+
    "FTsWa+D9lRPJabtm9EsJWYUlS62JN7LxpQ14t3TQ5A/hODP6SAUAAA==", 'base64'))
}
// K2: exact 36877-byte reference file, reconstructed from the inert K1 bytes
// above and its complete locator delta. Verify both hashes; execute neither.
stock.k2Observer=Buffer.from(stock.oldObserver.toString('utf8')
  .replace('aggregate, report_hash):','aggregate, report_hash, version_hash):')
  .replace('hex_id(aggregate) and hex_id(report_hash),','hex_id(aggregate) and hex_id(report_hash) and hex_id(version_hash),')
  .replace('tidal-pages-edge-locator-v1','tidal-pages-edge-locator-v2')
  .replace('head_sha, aggregate, report_hash)','head_sha, aggregate, report_hash, version_hash)')
  .replace('tidal-pages-edge-v1-','tidal-pages-edge-v2-')
  .replace("source_sha,meta['hash'],rh),","source_sha,meta['hash'],rh,detail['payload']['versionSha256']),"))
// K3: dbcbf8469760daeef2487609a1c5f0948d6b8f0f, exact 37545-byte file.
// Only the historical created parser and its call differ. Keep K2 as a stale
// negative fixture. K3 still produces the very same v2 locator from raw bytes.
stock.observer=Buffer.from(stock.k2Observer.toString('utf8')
  .replace('          def now_utc():',String.raw`          def report_issue_clock(value):
              """Only report history permits an explicit numeric UTC offset."""
              ensure(isinstance(value, str) and re.fullmatch(
                  r'[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}'
                  r'(?:\.[0-9]{1,6})?(?:Z|[+-](?:[01][0-9]|2[0-3]):[0-5][0-9])', value),
                  'Invalid original report issue clock')
              try:
                  created = datetime.fromisoformat(value).astimezone(timezone.utc)
                  return created, (created + timedelta(hours=8)).date().isoformat()
              except (ValueError, OverflowError):
                  raise ValueError('Invalid original report issue clock') from None


          def now_utc():`)
  .replace("                  created = instant(item.get('created'))\n"+
    "                  day = (created + timedelta(hours=8)).date().isoformat()",
    "                  created, day = report_issue_clock(item.get('created'))"))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const repo='DISKETR/tidal-macro',repoId=1496372932,sourceId=453623303
const site='https://disketr.github.io/tidal-macro/',env='github-pages'
const prefix='/repos/'+repo+'/'
const sourceIdSha='568a7e06a9ab57cc4de9f4deae02c97b3f8c31a2'
const sourcePath='.github/workflows/pages.yml',sourceName='Refresh and publish Macro'
const observerId=987654321 // Anonymous 404 in actual check. This is a synthetic registry ID, not a runtime pin.
const observerPath='.github/workflows/pages-release-receipt.yml'
const observerName='Observe published Macro report receipt'
const actualRun=49981137941,buildId=154062246824,deployJob=154062365455,activeId=8622637284,olderId=8621096006
const receiptRun=49981149991,observerHead='dbcbf8469760daeef2487609a1c5f0948d6b8f0f'
const staleObserverHead='81d982e8502be173ba65f37e6ebd7291f81ceb8b'
const fixtureNow=Date.parse('2026-12-17T09:33:45Z')
const ts=t=>'2026-12-17T'+t+'Z'
const publishedSite=site.slice(0,-1)
const api='https://api.github.com'+prefix
const log='https://github.com/'+repo+'/actions/runs/'+actualRun+'/job/'+deployJob
const snapshot='b'.repeat(40)
const original=Buffer.from('{"reports":[{"day":"2026-12-17","created":"2026-12-17T05:07:30.000Z","note":"受控公开稿"}]}\n')
const aggregate='a'.repeat(64)
const reportDigest=sha(original)
const K1='tidal-pages-edge-v1-'+sha(['tidal-pages-edge-locator-v1',repoId,sourceId,site,
  actualRun,1,sourceIdSha,aggregate,reportDigest,''].join('\n'))
const trackedRepo={id:repoId,full_name:repo,default_branch:'main',owner:{login:'DISKETR'}}
const priorReleaseExpected={reportHash:reportDigest,built:ts('05:08:05.123'),run:actualRun,buildAttempt:1,deployAttempt:1}
const marker=strong=>Buffer.from(JSON.stringify({hash:aggregate,...(strong?{files:{
  market:'b'.repeat(64),news:'c'.repeat(64),calendar:'d'.repeat(64)},reportHash:reportDigest}:{}),
  built:priorReleaseExpected.built,snapshot,marketAt:ts('05:07:30'),newsAt:ts('05:07:40'),freshAt:ts('05:07:30')}))

// Independent, LF-terminated ASCII projection, including the original V bytes.
// This is fixed from the simulated observer, never built from a response edit.
function locator(version) {
  const fields=['tidal-pages-edge-locator-v2',repoId,sourceId,site,actualRun,1,sourceIdSha,aggregate,reportDigest,sha(version)]
  return 'tidal-pages-edge-v2-'+sha(Buffer.from(fields.map(value=>value+'\n').join(''),'ascii'))
}
const K=locator(marker(true))
const observerJob='Observe exact original deploy and public report bytes'
const active={id:activeId,sha:sourceIdSha,ref:'main',task:'deploy',environment:env,
  original_environment:env,production_environment:false,transient_environment:false,
  created_at:ts('05:08:12'),updated_at:ts('05:08:24')}
const prior={...active,id:olderId,sha:'5861c312ec1593b202b496225a48dd95c9f4e49a',
  created_at:ts('03:31:12'),updated_at:ts('05:08:26')}
const actualOlder={...prior,id:8620807043,created_at:ts('03:16:30'),updated_at:ts('03:31:28')}
function otherDeployment(i) {
  const when=new Date(Date.parse(ts('01:00:00'))-i*60*1000).toISOString()
  return {...actualOlder,id:9000000000+i,created_at:when,updated_at:when}
}
function state(d,state,t,n=25059791764) {
  return {id:n,environment:env,state,created_at:ts(t),updated_at:ts(t),deployment_url:api+'deployments/'+d.id,
    log_url:log,target_url:log,environment_url:publishedSite}
}
const success=state(active,'success','05:08:24')
const inactive=state(prior,'inactive','05:08:26',25059791765)
const earlyStates=[
  state(active,'waiting','05:08:13',25059781640),
  state(active,'queued','05:08:13',25059782334),
  state(active,'in_progress','05:08:15',25059783404)
]
const source={id:actualRun,run_number:241,run_attempt:1,workflow_id:sourceId,path:sourcePath,
  head_branch:'main',head_sha:sourceIdSha,name:sourceName,display_title:'mac-'+snapshot,event:'workflow_dispatch',
  status:'completed',conclusion:'success',repository:trackedRepo,head_repository:trackedRepo,created_at:ts('05:07:54'),
  run_started_at:ts('05:07:54'),updated_at:ts('05:08:24')}
const observer={...source,id:receiptRun,run_number:20,workflow_id:observerId,path:observerPath,
  name:observerName,display_title:'Observe Macro report source '+actualRun+' attempt 1',
  head_sha:observerHead,event:'workflow_run',created_at:ts('05:08:29'),run_started_at:ts('05:08:32'),updated_at:ts('05:08:55')}
const workflow={id:observerId,name:observerName,path:observerPath,state:'active'}
function step(name,n,start,end) {
  return {name,number:n,started_at:ts(start),completed_at:ts(end),status:'completed',conclusion:'success'}
}
function job(run,id,name,start,end,steps) {
  return {id,run_id:run.id,run_attempt:1,head_sha:run.head_sha,head_branch:'main',
    workflow_name:run.name,name,started_at:ts(start),completed_at:ts(end),steps,status:'completed',conclusion:'success'}
}
const jobs={total_count:2,jobs:[
  job(source,buildId,'build','05:07:55','05:08:11',[
    step('Validate snapshots and stamp version',8,'05:08:04','05:08:06'),
    step('Run actions/upload-pages-artifact@v4',9,'05:08:06','05:08:10')]),
  job(source,deployJob,'deploy','05:08:11','05:08:24',[step('Publish static report',2,'05:08:15','05:08:24')])
]}
const observerJobs={total_count:1,jobs:[
  job(observer,154063315948,observerJob,'05:08:33','05:08:55',[
    step('Verify original occurrence and sample the original report',2,'05:08:34','05:08:49'),
    step('Keep the edge-matched summary only',3,'05:08:49','05:08:54')])
]}
function artifact(run,name,id,created,expires,size) {
  return {id,name,size_in_bytes:size,expired:false,digest:'sha256:d1eb45467ce632c35f864898552b210b8363f44cc5449cc54c9bdc948a22aa20',
    created_at:ts(created),expires_at:expires,workflow_run:{id:run.id,repository_id:repoId,
      head_repository_id:repoId,head_branch:'main',head_sha:run.head_sha}}
}
const sourceArtifact=artifact(source,'github-pages',17082712337,'05:08:08','2026-12-18T05:08:08Z',1243641)
const receiptArtifact=artifact(observer,K,17082712999,'05:08:52','2026-12-24T05:08:52Z',1310)
const listing=(name,artifact)=>name===artifact.name ? {total_count:1,artifacts:[artifact]} : {total_count:0,artifacts:[]}

function links(page,last) {
  if (last===1) return
  const address='https://api.github.com/repositories/'+repoId+'/deployments?environment=github-pages&per_page=100&page='
  const rel=(page,name)=>'<'+address+page+'>; rel="'+name+'"'
  return [...(page>1?[rel(page-1,'prev'),rel(1,'first')]:[]),
    ...(page<last?[rel(page+1,'next'),rel(last,'last')]:[])].join(', ')
}

function setup({legacy=false,long=0,changed,now=()=>fixtureNow,elapsed=()=>0,
  attested=marker(!legacy),extraStatuses=new Map(),observerSince=ts('05:08:24'),
  referenceHead=observerHead,referenceBytes=stock.observer}={}) {
  const issuedArtifact={...receiptArtifact,name:locator(attested),
    workflow_run:{...receiptArtifact.workflow_run,head_sha:referenceHead}}
  const deploys=[active,prior,actualOlder,...Array.from({length:long},(_,i)=>otherDeployment(i))]
  const calls=[]
  const seen=new Map()
  const errors=[]
  const respond=async(address,options)=>{
    const u=new URL(address)
    assert.ok(['api.github.com','disketr.github.io'].includes(u.hostname))
    assert.equal(options.method,'GET')
    assert.equal(options.redirect,'error')
    assert.equal(options.credentials,'omit')
    assert.equal(options.referrerPolicy,'no-referrer')
    assert.equal(options.body,undefined)
    assert.ok(!('Authorization' in options.headers) && !('Cookie' in options.headers))
    const p=u.pathname.startsWith(prefix)?u.pathname.slice(prefix.length):u.pathname
    const n=(seen.get(p)??0)+1
    seen.set(p,n)
    calls.push({p,u,options,n})
    let payload,args={}
    if (p==='/tidal-macro/store/version.json') payload=marker(!legacy)
    else if (p==='/tidal-macro/store/report.json') payload=original
    else if (p==='actions/workflows/pages-release-receipt.yml') payload=workflow
    else if (p==='deployments') {
      assert.equal(u.searchParams.get('environment'),env)
      const page=Number(u.searchParams.get('page'))
      const perPage=Number(u.searchParams.get('per_page'))
      payload=deploys.slice((page-1)*perPage,page*perPage)
      args.link=links(page,Math.ceil(deploys.length/perPage))
    }
    else if (p==='deployments/'+activeId+'/statuses') payload=[...earlyStates,success] // deliberately not sorted by ID or time
    else if (p==='deployments/'+olderId+'/statuses') payload=[inactive]
    else if (/^deployments\/\d+\/statuses$/.test(p)) {
      payload=extraStatuses.get(Number(p.split('/')[1]))
      if (!payload) {payload=[];args.status=404}
    }
    else if (p==='actions/runs/'+actualRun) payload=source
    else if (p==='actions/runs/'+actualRun+'/attempts/1/jobs') payload=jobs
    else if (p==='actions/runs/'+actualRun+'/artifacts') payload=listing(u.searchParams.get('name'),sourceArtifact)
    else if (p==='actions/workflows/'+observerId+'/runs') {
      assert.equal(u.searchParams.get('branch'),'main')
      assert.equal(u.searchParams.get('event'),'workflow_run')
      assert.equal(u.searchParams.get('created'),'>='+observerSince)
      payload={total_count:1,workflow_runs:[{...observer,head_sha:referenceHead}]}
    }
    else if (p==='contents/scripts/version.mjs') {
      assert.equal(u.searchParams.get('ref'),sourceIdSha)
      payload=stock.legacy
      args.type='text/plain'
    }
    else if (p==='contents/'+observerPath) {
      assert.equal(u.searchParams.get('ref'),referenceHead)
      payload=referenceBytes
      args.type='text/plain'
    }
    else if (p==='actions/runs/'+receiptRun+'/attempts/1/jobs') payload={...observerJobs,
      jobs:observerJobs.jobs.map(job=>({...job,head_sha:referenceHead}))}
    else if (p==='actions/runs/'+receiptRun+'/artifacts') {
      assert.deepEqual([...u.searchParams],[['per_page','3']])
      payload={total_count:1,artifacts:[issuedArtifact]}
    }
    else throw Error('Unexpected private or network route '+p)
    const oldPayload=Buffer.isBuffer(payload)?Buffer.from(payload):structuredClone(payload)
    if (changed) {
      const edit=changed({p,u,payload:oldPayload,args,n})
      if (edit!==undefined) payload=edit
    }
    const bytes=Buffer.isBuffer(payload)?payload:Buffer.from(JSON.stringify(payload))
    const headers=new Headers({
      Date:args.date??new Date(fixtureNow).toUTCString(),
      'Content-Type':args.type??'application/json',
      'Content-Length':args.size??String(bytes.length),
      'X-RateLimit-Remaining':args.rate??'60'
    })
    if (args.age!==undefined) headers.set('Age',args.age)
    if (args.link) headers.set('Link',args.link)
    if (args.encoding) headers.set('Content-Encoding',args.encoding)
    if (args.retry) headers.set('Retry-After',args.retry)
    return {url:args.address??address,redirected:args.redirected??false,status:args.status??200,
      headers,body:args.body??(async function*(){yield bytes})()}
  }
  // A malformed test edit or assertion must never count as a negative result.
  async function fetcher(...args) {
    try {return await respond(...args)} catch (error) {errors.push(error); throw error}
  }
  return {calls,errors,transport:{fetcher,now,elapsed,nonce:'normal-public-only-unique'}}
}
async function rejects(options={},bytes=original) {
  const s=setup(options)
  await assert.rejects(verifyReportPriorOffline(bytes,s.transport),{code:'PRIOR_NOT_VERIFIED',
    message:'Prior online report could not be verified'})
  assert.deepEqual(s.errors,[])
  return s.calls
}

test('true reference bytes are pinned, and production takes no evidence object',async()=>{
  assert.equal(stock.observer.length,37545)
  assert.equal(sha(stock.observer),'7da5afbfeaa74edc2233f701bf0131cc2876358ca9719184f85cb06246d4ec9a')
  assert.equal(stock.k2Observer.length,36877)
  assert.equal(sha(stock.k2Observer),'ac42683e0e2160280a035caab64150a974327c8f3d1ca010ee431f014ac011ae')
  assert.equal(sha(stock.oldObserver),'3331950d2144d061840165bdbeff44070c23af85de1063d05d80c95cc6e7f269')
  assert.equal(sha(stock.legacy),'15742f8618153ddcd1a5d95c7f4445afa056ea8ed4f5154291827fff64c8d55f')
  assert.equal(sha(stock.strong),'0f61cbc0f6fa04d83e241c05cca27b21c36797a49409e7f24d78f3e54f237b30')
  await assert.rejects(verifyReportPrior({published:true,reportHash:reportDigest}),{code:'PRIOR_NOT_VERIFIED'})
  assert.equal((await rejects({},Buffer.alloc(0))).length,0)
})

test('production facade uses only its own anonymous resolver; no caller-supplied proof is used',async t=>{
  const s=setup()
  t.mock.method(globalThis,'fetch',s.transport.fetcher)
  t.mock.method(Date,'now',()=>fixtureNow)
  const result=await verifyReportPrior(original,{run:0,reportHash:'caller-controlled'})
  assert.deepEqual(result,priorReleaseExpected)
  assert.ok(s.calls.every(c=>c.u.hostname==='api.github.com' ||
    (c.u.hostname==='disketr.github.io' && c.u.searchParams.get('prior_verify').length>32)))
})

test('known occurrence, complete multi-page bracket and one exact observer bind the strong prior',async()=>{
  const s=setup({long:203})
  const received=await verifyReportPriorOffline(original,s.transport)
  assert.deepEqual(received,priorReleaseExpected)
  assert.ok(Object.isFrozen(received))
  assert.deepEqual(s.calls.filter(c=>c.p==='deployments').map(c=>Number(c.u.searchParams.get('page'))),[1,2,3,1,2,3])
  assert.deepEqual(s.calls.filter(c=>c.u.hostname==='disketr.github.io').map(c=>c.p),[
    '/tidal-macro/store/version.json','/tidal-macro/store/report.json','/tidal-macro/store/version.json'])
  assert.ok(s.calls.every(c=>!c.p.endsWith('/logs') && !c.p.endsWith('/zip')))
  assert.equal(s.calls.find(c=>c.p==='actions/runs/'+receiptRun+'/artifacts').u.searchParams.has('name'),false)
  assert.equal(receiptArtifact.name,K)
  assert.ok(s.calls.every(c=>![K,reportDigest,sha(marker(true))].some(value=>c.u.href.includes(value))))
  assert.equal(s.calls.some(c=>c.p==='contents/scripts/version.mjs'),false)
  assert.ok(s.calls.length<=25)
})

test('actual reviewed legacy writer plus independent raw-public SHA from the exact observer',async()=>{
  const s=setup({legacy:true,long:203})
  assert.deepEqual(await verifyReportPriorOffline(original,s.transport),priorReleaseExpected)
  assert.equal(s.calls.find(c=>c.p==='contents/scripts/version.mjs').u.searchParams.get('ref'),sourceIdSha)
  assert.equal(s.calls.find(c=>c.p==='actions/runs/'+receiptRun+'/artifacts').u.searchParams.has('name'),false)
  assert.notEqual(locator(marker(false)),K)
  assert.ok(s.calls.every(c=>![locator(marker(false)),reportDigest,sha(marker(false))].some(value=>c.u.href.includes(value))))
})
test('legacy does not treat matching local and edge bytes as a positive receipt',async()=>{
  const found=await rejects({legacy:true,changed:({p,payload})=>p==='actions/runs/'+receiptRun+'/artifacts'
    ? {...payload,total_count:0,artifacts:[]} : undefined})
  assert.ok(found.some(c=>c.p==='/tidal-macro/store/report.json'))
})
test('a modern writer cannot downgrade its marker by removing both receipt fields',async()=>{
  await rejects({legacy:true,changed:({p})=>p==='contents/scripts/version.mjs'?stock.strong:undefined})
})
test('a partial receipt, bad standalone digest or bad market digests cannot be bypassed',async()=>{
  for (const edit of [m=>delete m.reportHash,m=>delete m.files,m=>m.reportHash='no',m=>m.files.market='short']) {
    const found=await rejects({changed:({p,payload})=>{
      if (p!=='/tidal-macro/store/version.json') return
      const value=JSON.parse(payload)
      edit(value)
      return Buffer.from(JSON.stringify(value))
    }})
    assert.equal(found.length,1)
  }
})
test('duplicate decoded marker keys, a mutated online original or mismatching local raw fail',async()=>{
  await rejects({changed:({p,payload})=>p==='/tidal-macro/store/version.json'?
    Buffer.from(String(payload).replace('"reportHash":','"\\u0072eportHash":null,"reportHash":')):undefined})
  await rejects({changed:({p,payload})=>{
    if (p==='/tidal-macro/store/report.json') {payload[payload.length-2]=' '.charCodeAt(0);return payload}
  }})
  assert.equal((await rejects({},Buffer.concat([original,Buffer.from(' ')]))).length,1)
})
test('an unchanged digest with different version bytes on the bracket is rejected',async()=>{
  await rejects({changed:({p,n,payload})=>p==='/tidal-macro/store/version.json'&&n===2?
    Buffer.concat([payload,Buffer.from(' ')]):undefined})
})
test('old inactive status after current creation is allowed; concurrent live and unresolved older status fail',async()=>{
  const pass=setup({changed:({p})=>p==='deployments/'+olderId+'/statuses'?[{...inactive,state:'failure'}]:undefined})
  assert.deepEqual(await verifyReportPriorOffline(original,pass.transport),priorReleaseExpected)
  for (const state of ['queued','in_progress','success']) {
    await rejects({changed:({p})=>p==='deployments/'+olderId+'/statuses'?[{...inactive,state}]:undefined})
  }
  await rejects({changed:({p})=>p==='deployments/'+olderId+'/statuses'
    ? [{...inactive,state:'failure'},state(prior,'success','03:31:26',25)]:undefined})
})
test('latest deployment on a later page, a competing same-second creation, and divergent bracket reject',async()=>{
  const newer={...active,id:8025320701,created_at:ts('05:08:50'),updated_at:ts('05:09:00')}
  for (const [long,changed] of [
    [203,({p,payload,u})=>p==='deployments'&&u.searchParams.get('page')==='3'?[...payload,newer]:undefined],
    [0,({p,payload})=>p==='deployments'?[...payload,{...newer,created_at:active.created_at}]:undefined],
    [0,({p,payload,n})=>p==='deployments'&&n===2?[...payload,newer]:undefined]
  ]) await rejects({long,changed})
  await rejects({changed:({p,n})=>p==='deployments/'+activeId+'/statuses'&&n===2?[{...success,id:1}]:undefined})
})
test('deployment list paging cannot skip, truncate, loop, or exceed the finite budget',async()=>{
  // A first-page last=5 now fits a healthy budget. Changing a four-page
  // commitment into a fifth page at the old limit must still stop on page 4.
  const full=await rejects({long:405,changed:({p,u,args})=>{
    if (p==='deployments' && Number(u.searchParams.get('page'))<=3) {
      args.link=links(Number(u.searchParams.get('page')),4)
    }
  }})
  assert.equal(full.filter(c=>c.p==='deployments').length,4)
  for (const link of [
    '<https://api.github.com/repositories/'+repoId+'/deployments?page=3>; rel="next"',
    '<https://api.github.com/repositories/'+repoId+'/deployments?page=1>; rel="next"',
    '<https://unrelated.invalid/deployments?page=2>; rel="next"',
    'invalid next marker'
  ]) await rejects({long:120,changed:({p,args})=>{if(p==='deployments') args.link=link}})
  await rejects({long:120,changed:({p,payload})=>p==='deployments'?payload.slice(0,1):undefined})
})
test('source rerun, incorrect deploy job, ambiguous action or wrong uploader scope are all rejected',async()=>{
  for (const changed of [
    ({p,payload})=>p==='actions/runs/'+actualRun?{...payload,run_attempt:2}:undefined,
    ({p,payload})=>p==='deployments/'+activeId+'/statuses'?payload.map(s=>({...s,log_url:log.replace(String(deployJob),'1'),
      target_url:log.replace(String(deployJob),'1')})):undefined,
    ({p,payload})=>p==='actions/runs/'+actualRun+'/attempts/1/jobs'
      ? {...payload,jobs:[payload.jobs[0],{...payload.jobs[1],run_attempt:2}]}:undefined,
    ({p,payload})=>{if(p==='actions/runs/'+actualRun+'/attempts/1/jobs'){payload.jobs[1].steps.push(payload.jobs[1].steps[0]);return payload}},
    ({p,payload})=>{if(p==='actions/runs/'+actualRun+'/artifacts'){payload.artifacts[0].workflow_run.id++;return payload}},
    ({p,payload})=>p==='actions/runs/'+actualRun+'/artifacts'?{...payload,total_count:2}:undefined
  ]) await rejects({changed})
})
test('observer identity, unique run, actual checked source, and its original upload are all required',async()=>{
  for (const changed of [
    ({p,payload})=>p==='actions/workflows/pages-release-receipt.yml'?{...payload,path:sourcePath}:undefined,
    ({p,payload})=>p==='actions/workflows/'+observerId+'/runs'?{total_count:2,workflow_runs:[...payload.workflow_runs,observer]}:undefined,
    ({p,payload})=>p==='actions/workflows/'+observerId+'/runs'?{total_count:1,workflow_runs:[{...observer,event:'push'}]}:undefined,
    ({p,payload})=>p==='actions/workflows/'+observerId+'/runs'?{total_count:1,workflow_runs:[{...observer,run_attempt:2}]}:undefined,
    ({p,payload})=>p==='actions/workflows/'+observerId+'/runs'?{total_count:1,workflow_runs:[{...observer,created_at:ts('05:08:23')}]}:undefined,
    ({p,payload})=>p==='actions/workflows/'+observerId+'/runs'?{total_count:1,workflow_runs:[
      {...observer,head_repository:{...trackedRepo,owner:{login:'someone'}}}]}:undefined,
    ({p,payload})=>p==='contents/'+observerPath?Buffer.concat([payload,Buffer.from('\n')]):undefined,
    ({p,payload})=>{if(p==='actions/runs/'+receiptRun+'/attempts/1/jobs'){payload.jobs[0].steps[1].conclusion='skipped';return payload}},
    ({p,payload})=>{if(p==='actions/runs/'+receiptRun+'/artifacts'){payload.artifacts[0].name=K.slice(0,-1)+(K.endsWith('0')?'1':'0');return payload}},
    ({p,payload})=>{if(p==='actions/runs/'+receiptRun+'/artifacts'){payload.artifacts[0].expired=true;return payload}},
    ({p,payload})=>{if(p==='actions/runs/'+receiptRun+'/artifacts'){payload.artifacts[0].expires_at=ts('09:33:30');return payload}}
  ]) await rejects({changed})
})
test('public evidence must be fresh, direct, undamaged, and budgeted; failures are never retried',async()=>{
  for (const failure of [
    {status:404},{status:403},{status:429},{status:302},{status:304},{retry:'1'},
    {redirected:true},{address:'https://unrelated.invalid/private'},{age:'2'},{rate:'0'},
    {date:new Date(fixtureNow-3100).toUTCString()},{encoding:'gzip'},{size:'9999999999'}
  ]) {
    let consumed=false
    const found=await rejects({changed:({p,args})=>{
      if (p==='actions/workflows/pages-release-receipt.yml')
        Object.assign(args,failure,{body:(async function*(){consumed=true;yield Buffer.from('ignored')})()})
    }})
    assert.equal(consumed,false)
    assert.equal(found.filter(c=>c.p==='actions/workflows/pages-release-receipt.yml').length,1)
  }
  let truncatedBodyRead=false
  await rejects({changed:({p,args})=>{
    if(p==='actions/workflows/pages-release-receipt.yml')
      Object.assign(args,{size:'500',body:(async function*(){truncatedBodyRead=true;yield Buffer.from('{}')})()})
  }})
  assert.equal(truncatedBodyRead,true)
  let time=0
  const capped=await rejects({elapsed:()=>time,changed:({p})=>{if(p==='deployments') time=9001}})
  assert.equal(capped.at(-1).p,'deployments')
})
test('obsolete inactive status, build outside validation, and past-window active witnesses fail',async()=>{
  await rejects({changed:({p,payload})=>{
    if (p==='/tidal-macro/store/version.json') {
      const v=JSON.parse(payload); v.built=ts('05:08:00'); return Buffer.from(JSON.stringify(v))
    }
  }})
  await rejects({legacy:true,changed:({p,payload})=>{
    if (p==='/tidal-macro/store/version.json') {
      const v=JSON.parse(payload); v.unexpectedReceipt='ignored'; return Buffer.from(JSON.stringify(v))
    }
  }})
  await rejects({changed:({p,payload})=>p==='deployments/'+activeId+'/statuses'?
    [...payload,state(active,'inactive','05:08:55',25059791766)]:undefined})
  await rejects({changed:({p,payload})=>p==='deployments/'+activeId+'/statuses'?
    [...payload,state(active,'pending','05:08:24',25059791766)]:undefined})
})

test('registry/observer unavailability is not a weak fallback',async()=>{
  const a=await rejects({legacy:true,changed:({p,args})=>{
    if(p==='actions/workflows/pages-release-receipt.yml') args.status=404
  }})
  assert.deepEqual(a.map(c=>c.p),['/tidal-macro/store/version.json','actions/workflows/pages-release-receipt.yml'])
})

const sourceRun='actions/runs/'+actualRun
const sourceJobs=sourceRun+'/attempts/1/jobs'
const observerRuns='actions/workflows/'+observerId+'/runs'
const checkedJobs='actions/runs/'+receiptRun+'/attempts/1/jobs'
const issued='actions/runs/'+receiptRun+'/artifacts'
const version='/tidal-macro/store/version.json'
const currentStates='deployments/'+activeId+'/statuses'
const versionWith=(edit,legacy=false)=>{
  const v=JSON.parse(marker(!legacy))
  edit(v)
  return Buffer.from(JSON.stringify(v))
}
const repoProjection=()=>{
  const {default_branch,...minimal}=trackedRepo
  return structuredClone(minimal)
}

// Reproduce the relevant REST field combinations from public source runs #241
// and #242 without depending on the network. IDs follow #241. Relative offsets,
// observer, artifacts, report and the complete deployment history are simulated.
function publicShape(event,mutate=()=>{}) {
  const attested=versionWith(v=>{v.snapshot=''})
  return {attested,changed:({p,payload,args,n,u})=>{
    if (p===version) payload=Buffer.from(attested)
    if (p===sourceRun || p===observerRuns) {
      const r=p===sourceRun?payload:payload.workflow_runs[0]
      r.repository=repoProjection()
      r.head_repository=repoProjection()
      if (p===sourceRun) r.display_title=r.event=event
      r.name=r.display_title
    }
    if (p===sourceJobs) {
      const [build,deploy]=payload.jobs
      build.workflow_name=deploy.workflow_name=event
      // #242 marker: .767 within a validate step starting and ending
      // in the same second. Environment allocation was 2s before deploy
      // and success 2s after the publish step, at the workflow end.
      build.steps[0].started_at=build.steps[0].completed_at=ts('05:08:05')
      deploy.started_at=ts('05:08:14')
      deploy.steps[0].completed_at=ts('05:08:22')
      deploy.completed_at=ts('05:08:23')
    }
    if (p===checkedJobs) payload.jobs[0].workflow_name=observer.display_title
    return mutate({p,payload,args,n,u})??payload
  }}
}

test('schedule, dispatch and Mac use exact event titles with minimal repository projections',async()=>{
  for (const event of ['schedule','workflow_dispatch']) {
    const s=setup(publicShape(event))
    assert.deepEqual(await verifyReportPriorOffline(original,s.transport),priorReleaseExpected)
  }
  const ref=setup({changed:({p,payload})=>{
    if (p===sourceRun || p===observerRuns) {
      const r=p===sourceRun?payload:payload.workflow_runs[0]
      r.name=r.display_title
      r.path+='@main'
      return payload
    }
  }})
  assert.deepEqual(await verifyReportPriorOffline(original,ref.transport),priorReleaseExpected)
})

test('the run label is not the workflow identity and cannot contradict it',async()=>{
  for (const [p,edit] of [
    [sourceRun,r=>r.name='workflow_dispatch'],
    [sourceRun,r=>r.display_title='mac-'+snapshot],
    [sourceRun,r=>r.event='push'],
    [sourceRun,r=>r.path+='@release'],
    [sourceRun,r=>r.workflow_id++],
    [sourceRun,r=>r.head_branch='release'],
    [sourceRun,r=>r.repository.default_branch='release'],
    [sourceRun,r=>r.head_repository.default_branch=null],
    [sourceRun,r=>r.head_repository.owner.login='wrong-owner'],
    [sourceRun,r=>r.repository.id++],
    [sourceRun,r=>r.head_repository.full_name='DISKETR/fork'],
    [sourceRun,r=>delete r.name],
    [sourceRun,r=>delete r.display_title],
    [sourceJobs,j=>j.jobs[0].workflow_name='workflow_dispatch'],
    [sourceJobs,j=>j.jobs[1].head_branch='release'],
    [sourceJobs,j=>j.jobs[0].steps.push(null)],
    [observerRuns,w=>w.workflow_runs[0].name='Observe Macro report source 1 attempt 1'],
    [observerRuns,w=>w.workflow_runs[0].repository.default_branch='release'],
    [observerRuns,w=>w.workflow_runs[0].head_repository.id++],
    [observerRuns,w=>w.workflow_runs[0].path+='@other'],
    [observerRuns,w=>w.workflow_runs[0].workflow_id++],
    [observerRuns,w=>{w.total_count++;w.workflow_runs.push({...observer,id:1,display_title:'other occurrence'})}],
    [checkedJobs,j=>j.jobs[0].name='receipt'], // YAML key is not the published REST job name.
    [checkedJobs,j=>j.jobs[0].workflow_name='schedule'],
    [checkedJobs,j=>delete j.jobs[0].run_attempt]
  ]) {
    const calls=await rejects(publicShape('schedule',x=>{if(x.p===p) edit(x.payload)}))
    assert.equal(calls.at(-1).p,p)
  }
  await rejects({changed:({p,payload})=>p===sourceRun?{...payload,display_title:'mac-'+'e'.repeat(40)}:undefined})
})

test('fractional stamps, allocation and final status must fit their actual lifecycle, not a grace interval',async()=>{
  for (const edit of [
    b=>b.steps[0].started_at=b.steps[0].completed_at=ts('05:08:04'),
    b=>b.steps[0].started_at=b.steps[0].completed_at=ts('05:08:06'),
    b=>b.steps[0].completed_at=ts('05:08:05.122'),
    b=>b.steps[0].completed_at=ts('05:08:05.122999'),
    b=>b.completed_at=ts('05:08:13'), // still before deploy start but after allocation
    (b,d)=>{d.started_at=ts('05:08:11');d.steps[0].started_at=ts('05:08:11')},
    (b,d)=>d.steps[0].completed_at=ts('05:08:24.000001')
  ]) {
    const calls=await rejects(publicShape('schedule',({p,payload})=>{if (p===sourceJobs) edit(...payload.jobs)}))
    assert.equal(calls.at(-1).p,sourceJobs)
  }
  const exact=setup(publicShape('schedule',({p,payload})=>{
    if (p===sourceJobs) payload.jobs[0].steps[0].completed_at=ts('05:08:05.123000')
  }))
  assert.deepEqual(await verifyReportPriorOffline(original,exact.transport),priorReleaseExpected)
  for (const at of ['05:08:21','05:08:25']) {
    await rejects(publicShape('schedule',({p,payload})=>{
      if (p==='deployments') payload[0].updated_at=ts(at)
      if (p===currentStates) payload.at(-1).created_at=payload.at(-1).updated_at=ts(at)
    }))
  }
  await rejects({changed:({p,payload})=>{
    if(p===sourceRun+'/artifacts') {payload.artifacts[0].created_at=ts('05:08:11');return payload}
  }})
})

test('K2 alone binds the literal raw V, not just R, the aggregate or parsed JSON',async()=>{
  for (const legacy of [false,true]) {
    const v=marker(!legacy)
    const altered=[
      Buffer.concat([v,Buffer.from(' ')]),
      Buffer.from(JSON.stringify(JSON.parse(v),null,2)),
      versionWith(m=>{m.built=ts('05:08:05.999')},legacy)
    ]
    if (!legacy) altered.push(
      versionWith(m=>{m.files.market='7'.repeat(64)}),
      versionWith(m=>{m.files.market='7'.repeat(64);m.built=ts('05:08:05.999')}))
    for (const other of altered) {
      assert.notEqual(locator(other),locator(v))
      const calls=await rejects({legacy,changed:({p})=>p===version?other:undefined})
      assert.equal(calls.at(-1).p,issued) // exact lookup mismatch; no earlier rejection
      const matched=setup({legacy,attested:other,changed:({p})=>p===version?other:undefined})
      assert.deepEqual(await verifyReportPriorOffline(original,matched.transport),
        {...priorReleaseExpected,built:JSON.parse(other).built})
    }
  }
  for (const name of [K1,'tidal-pages-edge-v2-'+K1.split('-').at(-1),locator(marker(false))]) {
    const calls=await rejects({changed:({p,payload})=>{
      if (p===issued) {payload.artifacts[0].name=name;return payload}
    }})
    assert.equal(calls.at(-1).p,issued)
  }
  await rejects({changed:({p})=>p==='contents/'+observerPath?stock.oldObserver:undefined})
  for (const name of [K,K1,'unexpected']) {
    await rejects({changed:({p,payload})=>p===issued?
      {total_count:2,artifacts:[...payload.artifacts,{...receiptArtifact,name,id:1}]}:undefined})
  }
})

test('unknown status, contradictory provenance, expiry and incomplete single-page evidence do not attest',async()=>{
  for (const edit of [
    d=>d.production_environment=true,d=>d.transient_environment=true,d=>d.original_environment='other',
    d=>d.updated_at=ts('05:08:25'),d=>d.ref='other',d=>d.task='other'
  ]) await rejects({changed:({p,payload})=>{if(p==='deployments'){edit(payload[0]);return payload}}})
  for (const edit of [
    rows=>rows[0].log_url='other',rows=>rows[0].target_url='other',rows=>rows[0].state='success',
    rows=>rows[0].state='inactive',rows=>rows.at(-1).deployment_url=api+'deployments/'+olderId,
    rows=>rows.at(-1).environment_url=site+'another',rows=>rows.at(-1).state='unknown',
    rows=>rows.at(-1).id=rows[0].id
  ]) await rejects({changed:({p,payload})=>{if(p===currentStates){edit(payload);return payload}}})
  for (const route of [currentStates,sourceRun,sourceJobs,sourceRun+'/artifacts',checkedJobs,observerRuns,
    issued,'contents/'+observerPath,version,'/tidal-macro/store/report.json']) {
    const calls=await rejects({changed:({p,args})=>{if(p===route) args.link=links(1,3).split(', ')[1]}})
    assert.equal(calls.at(-1).p,route)
  }
  for (const route of [sourceRun+'/artifacts',issued]) {
    for (const edit of [
      a=>a.expired=true,a=>a.expires_at=ts('09:33:45'),a=>a.size_in_bytes=0,a=>a.digest='sha256:abc',
      a=>a.workflow_run.head_sha='f'.repeat(40),a=>a.workflow_run.repository_id++,a=>a.workflow_run.head_repository_id++,
      a=>a.workflow_run.head_branch='other',a=>a.workflow_run.id++
    ]) await rejects({changed:({p,payload})=>{if(p===route){edit(payload.artifacts[0]);return payload}}})
  }
})

test('Link metadata must prove all pages and the exact resource and query in both sweeps',async()=>{
  const omit=(link,relation)=>link.split(', ').filter(t=>!t.includes('rel="'+relation+'"')).join(', ')
  for (const [page,edit] of [
    [1,s=>omit(s,'next')],[2,s=>omit(s,'next')],[1,s=>omit(s,'last')],[2,s=>omit(s,'last')],
    [1,()=>undefined],[2,()=>undefined],[3,()=>undefined],
    [2,s=>omit(s,'prev')],[2,s=>omit(s,'first')],[3,s=>omit(s,'first')],
    [1,s=>s.replace('/deployments?','/deployments/1/statuses?')],
    [1,s=>s.replace('github-pages','other')],
    [1,s=>s.replace('per_page=100','per_page=50')],
    [1,s=>s.replace('page=2','page=2&extra=1')],
    [1,s=>s.replace('page=2','page=2&page=2')],
    [1,s=>s.replace('page=2','page=02')],
    [1,s=>s.replace('page=3','page=1')],
    [2,s=>s.replace('page=3','page=4')],
    [2,s=>s.replace('page=1','page=2')],
    [2,s=>s.replaceAll('page=3','page=3#wrong')],
    [2,s=>s.replace('repositories/'+repoId,'repositories/4')],
    [2,s=>s.replace('api.github.com','wrong@api.github.com')],
    [2,s=>s+', '+s.split(', ')[0]],
    [3,s=>s+', '+links(1,2).split(', ')[0]]
  ]) {
    for (const sweep of [0,1]) {
      const calls=await rejects({long:201,changed:({p,n,args})=>{
        if (p==='deployments' && n===page+sweep*3) args.link=edit(args.link)
      }})
      assert.equal(calls.at(-1).p,'deployments')
      assert.equal(calls.at(-1).n,page+sweep*3)
    }
  }
  const alias=setup({long:201,changed:({p,args})=>{
    if(p==='deployments') args.link=args.link.replaceAll('/repositories/'+repoId+'/',prefix)
  }})
  assert.deepEqual(await verifyReportPriorOffline(original,alias.transport),priorReleaseExpected)
  await rejects({long:97}) // 100 rows with no evidence of a terminal page
  await rejects({long:201,changed:({p,n,payload})=>p==='deployments'&&n===3?[active,...payload]:undefined})
})

function withQuota(total,available,{legacy=false,contested=false}={}) {
  const extraStatuses=new Map()
  const candidates=[actualOlder,otherDeployment(0)]
  for (const d of candidates) extraStatuses.set(d.id,[state(d,'inactive','05:08:26',d.id+1)])
  return {long:total-3,legacy,extraStatuses,changed:({p,u,payload,args})=>{
    if (u.hostname==='api.github.com') args.rate=String(--available)
    if (contested && p==='deployments') {
      for (const d of payload) if (extraStatuses.has(d.id)) d.updated_at=ts('05:08:26')
      return payload
    }
  }}
}
test('both complete sweeps can exceed 400 only with reserved capacity for every proof and the anonymous floor',async()=>{
  for (const [total,quota] of [[400,31],[401,60],[408,60],[1400,60]]) {
    const s=setup(withQuota(total,quota))
    assert.deepEqual(await verifyReportPriorOffline(original,s.transport),priorReleaseExpected)
    assert.equal(s.calls.filter(c=>c.p==='deployments').length,2*Math.ceil(total/100))
    assert.ok(s.calls.length<=45)
    assert.ok(quota-s.calls.filter(c=>c.u.hostname==='api.github.com').length>=10)
  }
  const max=setup(withQuota(1400,52,{legacy:true,contested:true}))
  assert.deepEqual(await verifyReportPriorOffline(original,max.transport),priorReleaseExpected)
  assert.equal(max.calls.length,45)
  assert.equal(max.calls.filter(c=>c.u.hostname==='api.github.com').length,42)
  for (const [total,quota,legacy] of [[401,31],[408,31],[1400,51,true],[1401,60],[1800,60]]) {
    const calls=await rejects(withQuota(total,quota,{legacy}))
    assert.equal(calls.at(-1).p,'deployments')
    assert.equal(calls.filter(c=>c.p==='deployments').length,1)
  }
  const depleted=await rejects({long:405,changed:({p,n,args})=>{
    if (p==='deployments' && n===2) args.rate='15'
  }})
  assert.equal(depleted.filter(c=>c.p==='deployments').length,2)
})

test('serial request and aggregate deadlines are distinct from the HTTP freshness clock',async()=>{
  // Replay selected public metadata elapsed times; other entries, the HTTP
  // clock and transport itself are simulated. No real sleep or network.
  function timing(cost) {
    let tick=0
    return {legacy:true,long:237,elapsed:()=>tick,now:()=>fixtureNow+tick,changed:({p,args,n})=>{
      tick+=cost(p,n)
      args.date=new Date(fixtureNow+tick).toUTCString()
    }}
  }
  const latency=new Map([[sourceRun,4448],[sourceJobs,3240],['deployments',1338],
    [currentStates,2622],['deployments/'+olderId+'/statuses',2454]])
  const normal=setup(timing(p=>latency.get(p)??400))
  assert.deepEqual(await verifyReportPriorOffline(original,normal.transport),priorReleaseExpected)
  assert.equal(normal.calls.length,21)
  const late=await rejects(timing(p=>p===sourceRun?8001:100))
  assert.equal(late.at(-1).p,sourceRun)
  const aggregate=await rejects(timing(()=>5000))
  assert.ok(aggregate.length<=19 && aggregate.length>=18)
  const stale=timing(()=>4000)
  const add=stale.changed
  stale.changed=x=>{add(x);x.args.date=new Date(fixtureNow).toUTCString()}
  assert.equal((await rejects(stale)).length,1)
  const stream=timing(()=>100)
  let streamed=false
  const advance=stream.changed
  stream.changed=x=>{
    advance(x)
    if (x.p===version) x.args.body=(async function*(){
      streamed=true
      for (let i=0;i<80;i++) advance(x)
      yield x.payload
    })()
  }
  assert.equal((await rejects(stream)).length,1)
  assert.ok(streamed)
})

test('strong and legacy source metadata must be complete even when K2 matches',async()=>{
  for (const legacy of [false,true]) {
    for (const edit of [v=>delete v.marketAt,v=>delete v.newsAt,v=>delete v.freshAt,
      v=>v.marketAt='2026-02-30T12:00:00Z',v=>v.newsAt='2026-12-17T04:50:00',
      v=>v.newsAt='2026-12-17T24:00:00.00000000001Z',v=>v.freshAt=v.newsAt,
      v=>v.freshAt='2026-12-17T05:07:30.000000000000001Z']) {
      const attested=versionWith(edit,legacy)
      assert.equal((await rejects({legacy,attested,changed:({p})=>p===version?attested:undefined})).length,1)
    }
    const attested=versionWith(v=>{
      v.marketAt='2026-12-17T05:07:30Z'
      v.newsAt=v.freshAt='2026-12-17T05:07:30+00:00'
    },legacy)
    const s=setup({legacy,attested,changed:({p})=>p===version?attested:undefined})
    assert.deepEqual(await verifyReportPriorOffline(original,s.transport),priorReleaseExpected)
  }
  const spoof=versionWith(v=>{v.files={'calendar,market,news':'a'.repeat(64)}})
  assert.equal((await rejects({attested:spoof,changed:({p})=>p===version?spoof:undefined})).length,1)
})

test('an earlier carry must preserve the original history and exact cutoff classification',async()=>{
  function previous(edit=()=>{}) {
    const attested=versionWith(v=>{
      v.reportCarry={kind:'cutoff',heldAt:ts('05:08:00.001'),priorBuilt:ts('05:07:40.000'),
        reportHash:reportDigest,blocked:'market'}
      v.marketAt='2026-12-17T13:08:00.001000000000001+08:00'
      v.newsAt=v.freshAt='2026-12-17T05:08:00.001000+00:00'
      edit(v.reportCarry,v)
    })
    return {attested,changed:({p})=>p===version?attested:undefined}
  }
  for (const edit of [()=>{},c=>{c.priorBuilt='2026-12-17T05:07:40+00:00'},
    (c,v)=>{c.blocked='both';v.newsAt=v.freshAt=v.marketAt},
    (c,v)=>{c.blocked='news';[v.marketAt,v.newsAt]=[v.newsAt,v.marketAt];v.freshAt=v.newsAt}]) {
    const s=setup(previous(edit))
    assert.deepEqual(await verifyReportPriorOffline(original,s.transport),priorReleaseExpected)
  }
  for (const edit of [
    c=>delete c.blocked,c=>c.field='extra',c=>c.kind='other',c=>c.blocked='news',c=>c.reportHash='f'.repeat(64),
    c=>c.heldAt=ts('05:08:00.0010'),c=>c.priorBuilt=ts('05:08:00.001001'),
    c=>c.priorBuilt='2026-12-17T13:07:40+08:00',c=>c.heldAt=ts('05:08:05.124'),
    (c,v)=>v.marketAt=v.newsAt,(c,v)=>v.reportCarry=null,
    // The old fixture swapped the sources but kept freshAt at the wrong tuple slot.
    (c,v)=>{c.blocked='news';[v.marketAt,v.newsAt]=[v.newsAt,v.marketAt]}
  ]) assert.equal((await rejects(previous(edit))).length,1)
  const old=await rejects(previous(c=>{c.priorBuilt=ts('05:07:29.999999')}))
  assert.equal(old.at(-1).p,'/tidal-macro/store/report.json')
})

test('second sweep rejects drift before requesting a new candidate or following extra pages',async()=>{
  const expanded=await rejects({long:201,changed:({p,n,args})=>{
    if (p==='deployments' && n===4) args.link=links(1,14)
  }})
  assert.equal(expanded.at(-1).p,'deployments')
  assert.equal(expanded.at(-1).n,4)
  const moved=await rejects({changed:({p,n,payload})=>{
    if (p==='deployments' && n===2) {payload[0].id++;return payload}
  }})
  assert.equal(moved.at(-1).p,'deployments')
  const shifted=await rejects({changed:({p,n,payload})=>{
    if (p===currentStates && n===2) {payload[0].id++;return payload}
  }})
  assert.equal(shifted.at(-1).p,currentStates)
  assert.equal(shifted.at(-1).n,2)
})

test('all equally recent predecessors count even when they do not overlap the latest creation',async()=>{
  const tied={...prior,id:prior.id+5,updated_at:ts('03:31:40')}
  const extras=new Map([[tied.id,[state(tied,'success','03:31:40')]]])
  const calls=await rejects({extraStatuses:extras,changed:({p,payload})=>p==='deployments'?[...payload,tied]:undefined})
  assert.equal(calls.at(-1).p,'deployments/'+tied.id+'/statuses')
})
test('overlap beyond the bounded status horizon must not select an arbitrary previous release',async()=>{
  const calls=await rejects({long:2,changed:({p,payload})=>{
    if (p==='deployments') return payload.map((d,i)=>i ? {...d,updated_at:inactive.updated_at}:d)
  }})
  assert.equal(calls.at(-1).p,currentStates)
})
// All of these cases are offline. Both public reads and the independently
// calculated fixture locator bind the very same raw marker, including negatives.
function clockMarker(edit,{legacy=false,changed=()=>{},...options}={}) {
  const attested=versionWith(edit,legacy)
  return {...options,legacy,attested,changed:x=>{
    const edited=changed(x)
    return x.p===version?attested:edited??x.payload
  }}
}

async function acceptsClock(options,built=priorReleaseExpected.built) {
  const s=setup(options)
  assert.deepEqual(await verifyReportPriorOffline(original,s.transport),{...priorReleaseExpected,built})
  assert.deepEqual(s.errors,[])
  return s.calls
}

test('each advertised validation precision has an exact half-open upper boundary',async()=>{
  // Last inside, first outside, then a further microsecond. Trailing zeroes
  // are meaningful in the step completion, not in the marker instant.
  for (const [completion,inside,boundary,after] of [
    ['05:08:05','05:08:05.999999','05:08:06','05:08:06.000001'],
    ['05:08:05.0','05:08:05.099999','05:08:05.100000','05:08:05.100001'],
    ['05:08:05.00','05:08:05.009999','05:08:05.010000','05:08:05.010001'],
    ['05:08:05.000','05:08:05.000999','05:08:05.001000','05:08:05.001001'],
    ['05:08:05.0001','05:08:05.000199','05:08:05.000200','05:08:05.000201'],
    ['05:08:05.00012','05:08:05.000129','05:08:05.000130','05:08:05.000131'],
    ['05:08:05.000120','05:08:05.000120','05:08:05.000121','05:08:05.000122']
  ]) {
    const options=built=>clockMarker(v=>{v.built=ts(built)},{changed:({p,payload})=>{
      if (p===sourceJobs) payload.jobs[0].steps[0].completed_at=ts(completion)
    }})
    await acceptsClock(options(inside),ts(inside))
    for (const outside of [boundary,after]) {
      assert.equal((await rejects(options(outside))).at(-1).p,sourceJobs,completion+' vs '+outside)
    }
  }
})

test('step quantisation at Year, leap day and month rollover never includes the next second',async()=>{
  for (const turnover of ['2027-01-01','2028-02-29','2028-03-01']) {
    const delta=Date.parse(turnover+'T00:00:00Z')-Date.parse(ts('05:08:06'))
    const wall=fixtureNow+delta
    const translate=value=>{
      if (typeof value==='string') {
        const m=/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?Z$/.exec(value)
        if (m) return new Date(Date.parse(m[1]+'Z')+delta).toISOString().slice(0,19)+(m[2]??'')+'Z'
      } else if (Array.isArray(value)) return value.map(translate)
      else if (value && typeof value==='object' && !Buffer.isBuffer(value))
        return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,translate(v)]))
      return value
    }
    function options(stamp) {
      return clockMarker(v=>{
        Object.assign(v,translate(v))
        v.built=translate(ts(stamp))
      },{
        now:()=>wall,observerSince:translate(ts('05:08:24')),
        changed:({p,payload,args})=>{
          args.date=new Date(wall).toUTCString()
          if (p===sourceJobs) payload.jobs[0].steps[0].completed_at=ts('05:08:05.999999')
          return translate(payload)
        }
      })
    }
    await acceptsClock(options('05:08:05.999999'),translate(ts('05:08:05.999999')))
    assert.equal((await rejects(options('05:08:06'))).at(-1).p,sourceJobs,turnover)
  }
})

test('source and observer artifacts obey the same microsecond-exclusive upload bound',async()=>{
  for (const [jobsRoute,stepTime,artifactRoute] of [
    [sourceJobs,'05:08:09',sourceRun+'/artifacts'],[checkedJobs,'05:08:54',issued]
  ]) {
    const options=tail=>({changed:({p,payload})=>{
      if (p===jobsRoute) payload.jobs[0].steps[1].completed_at=ts(stepTime+'.00012')
      if (p===artifactRoute) payload.artifacts[0].created_at=ts(stepTime+tail)
      return payload
    }})
    await acceptsClock(options('.000129'))
    for (const tail of ['.000130','.000131']) {
      assert.equal((await rejects(options(tail))).at(-1).p,artifactRoute,tail)
    }
  }
})

test('deployment and status order and stable sweeps observe even one microsecond of drift',async()=>{
  const base=(drift,atTie)=>({changed:({p,payload,n})=>{
    if (p==='deployments') payload[0].updated_at=ts('05:08:24.000130')
    if (p===sourceRun) payload.updated_at=ts('05:08:24.000130')
    if (p===currentStates) {
      payload.at(-1).created_at=payload.at(-1).updated_at=ts('05:08:24.000130')
      const prior=payload[2]
      prior.created_at=prior.updated_at=ts(atTie?'05:08:24.000130':
        drift&&n===2?'05:08:24.000128':'05:08:24.000129')
    }
    return payload
  }})
  await acceptsClock(base(false,false))
  const changed=await rejects(base(true,false))
  assert.equal(changed.at(-1).p,currentStates)
  assert.equal(changed.at(-1).n,2)
  const tied=await rejects(base(false,true))
  assert.equal(tied.at(-1).p,currentStates)
  assert.equal(tied.at(-1).n,1)
})

test('Python freshness picks the exact source spelling at microsecond ties and offset/year boundaries',async()=>{
  for (const legacy of [false,true]) {
    for (const [market,news,useNews] of [
      [ts('05:07:30.123456001'),'2026-12-17T05:07:30.123456999+00:00',true],
      [ts('05:07:30.123456000000'),'2026-12-17T13:07:30.123456+08:00',true],
      [ts('05:07:30.123455999'),'2026-12-17T13:07:30.123456000+08:00',false],
      ['2025-12-31T23:59:59.999999001Z','2026-01-01T08:00:00.000000999+08:00',false],
      ['2026-12-01T07:59:59.999999Z','2026-11-30T23:59:59.999999123-08:00',true],
      ['2026-12-17T00:00:00Z','2026-12-16T16:00:00-08:00',true]
    ]) {
      const versionOf=freshAt=>clockMarker(v=>Object.assign(v,{marketAt:market,newsAt:news,freshAt}),{legacy})
      await acceptsClock(versionOf(useNews?news:market))
      assert.equal((await rejects(versionOf(useNews?market:news))).length,1)
    }
    for (const [market,news,freshAt] of [
      [ts('05:07:30.123456001'),ts('05:07:30.123456999'),ts('05:07:30.123456500')],
      [ts('05:07:30'),'2026-12-17T05:07:30+00:00',ts('05:07:30.000000')],
      ['2026-12-16T24:00:00Z',ts('05:07:40'),'2026-12-16T24:00:00Z'],
      ['2026-12-16T24:00:00.000000+00:00',ts('05:07:40'),'2026-12-16T24:00:00.000000+00:00'],
      ['0000-01-01T00:00:00Z',ts('05:07:40'),'0000-01-01T00:00:00Z']
    ]) {
      assert.equal((await rejects(clockMarker(v=>Object.assign(v,{marketAt:market,newsAt:news,freshAt}),{legacy}))).length,1)
    }
  }
})

test('a carry uses every original cutoff digit even when freshAt quantises both sources together',async()=>{
  const options=(blocked,newsAt)=>clockMarker(v=>{
    v.marketAt='2026-12-17T13:08:00.001000000000001+08:00'
    v.newsAt=v.freshAt=newsAt
    v.reportCarry={kind:'cutoff',heldAt:ts('05:08:00.001'),priorBuilt:ts('05:07:40'),
      reportHash:reportDigest,blocked}
  })
  const early=ts('05:08:00.000999999999999'),edge=ts('05:08:00.001000000000000'),
    late=ts('05:08:00.001000000000001')
  for (const [blocked,value] of [['market',early],['market',edge],['both',late]]) {
    await acceptsClock(options(blocked,value))
    assert.equal((await rejects(options(blocked==='both'?'market':'both',value))).length,1)
  }
})

function tickingProof(expires_at,{route=issued,rollback=false,futureDate=false,bodyLag=false}={}) {
  let count=0,time=0,last=false,wallReads=0
  return {
    elapsed:()=>time,
    now:()=>fixtureNow+(last&&++wallReads>1&&rollback?14000:Math.min(time,16000)),
    changed:({p,n,payload,args})=>{
      time=1000*(++count)
      last=p===currentStates && n===2
      // The Date at an earlier read can be newest, within the same 3s allowance.
      args.date=new Date(fixtureNow+(futureDate&&count===15?18000:time)).toUTCString()
      if (p===route) payload.artifacts[0].expires_at=expires_at
      if (last&&bodyLag) args.body=(async function*(){
        time+=2000
        yield Buffer.from(JSON.stringify(payload))
      })()
      return payload
    }
  }
}

test('both artifacts must remain unexpired at the final wall, server, or elapsed high water',async()=>{
  for (const route of [sourceRun+'/artifacts',issued]) {
    for (const [clock,reading] of [
      [{},'09:34:01'],[{rollback:true},'09:34:01'],[{futureDate:true},'09:34:03'],[{bodyLag:true},'09:34:03']
    ]) {
      const calls=await rejects(tickingProof(ts(reading),{route,...clock}))
      assert.equal(calls.length,16)
      assert.equal(calls.at(-1).p,currentStates)
      assert.equal(calls.at(-1).n,2)
      if (!clock.rollback) assert.equal((await acceptsClock(tickingProof(ts(reading+'.000001'),{route,...clock}))).length,16)
    }
  }
  // Clock rollback alone is not evidence, even if both artifacts still live.
  const kept=await rejects(tickingProof(ts('10:00:00'),{rollback:true}))
  assert.equal(kept.at(-1).n,2)
})

test('a response body cannot rewind monotonically measured verification',async()=>{
  let time=0
  const calls=await rejects({elapsed:()=>time,changed:({p,args,payload})=>{
    if (p===version) args.body=(async function*(){
      time=101
      yield payload.subarray(0,20)
      time=100 // still after starting the request, but impossible as monotonic evidence
      yield payload.subarray(20)
    })()
  }})
  assert.equal(calls.length,1)
})

// Synthetic receipt metadata only. The published report bytes are kept as
// supplied; each round gets its own active deployment, source and observer.
function historicalReceipt(reportBytes,{priorBuilt='2026-12-17T00:00:00.123456Z',
  round=0,editMarker=()=>{},editResponse=()=>{},signed=true}={}) {
  const delta=round*60000
  const shift=(s,ms=delta)=>{
    const m=typeof s==='string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d+)?Z$/.exec(s)
    return m ? new Date(Date.parse(m[1]+'Z')+ms).toISOString().slice(0,19)+(m[2]??'')+'Z' : s
  }
  const idMap=new Map(round ? [
    ...[activeId,actualRun,receiptRun,buildId,deployJob,observerJobs.jobs[0].id,
        sourceArtifact.id,receiptArtifact.id].map(id=>[id,id+round*100]),
    [olderId,activeId+(round-1)*100]
  ] : [])
  const reverse=new Map([...idMap].map(([from,to])=>[to,from]))
  const remap=value=>typeof value==='number' ? idMap.get(value)??value
    : typeof value==='string' ? (shift(value)===value
      ? value.replace(/\b\d{10,}\b/g,id=>String(idMap.get(Number(id))??id)) : shift(value))
    : Array.isArray(value) ? value.map(remap)
    : value && typeof value==='object' && !Buffer.isBuffer(value)
      ? Object.fromEntries(Object.entries(value).map(([key,x])=>[key,remap(x)]))
      : value
  const reportHash=sha(reportBytes)
  const v=JSON.parse(marker(true))
  v.built=shift(v.built)
  v.reportHash=reportHash
  v.hash=sha('synthetic four-file aggregate '+round+' '+reportHash)
  if (priorBuilt!==null) {
    v.reportCarry={kind:'cutoff',heldAt:shift(ts('05:08:00.001')),priorBuilt,reportHash,blocked:'market'}
    v.marketAt=shift(ts('05:08:00.001000000000001'))
    v.newsAt=v.freshAt=shift(ts('05:08:00.001000'))
  }
  const expected={...priorReleaseExpected,reportHash,built:v.built,run:remap(actualRun)}
  editMarker(v)
  const attested=Buffer.from(JSON.stringify(v))
  const locatorBytes=Buffer.from(['tidal-pages-edge-locator-v2',repoId,sourceId,site,expected.run,1,
    sourceIdSha,v.hash,reportHash,sha(attested)].join('\n')+'\n','ascii')
  const name='tidal-pages-edge-v2-'+sha(locatorBytes)
  const s=setup({attested,observerSince:shift(ts('05:08:24')),now:()=>fixtureNow+delta,changed:({p,n,u,payload,args})=>{
    args.date=new Date(fixtureNow+delta).toUTCString()
    if (p===version) return attested
    if (p==='/tidal-macro/store/report.json') return reportBytes
    const data=remap(payload)
    if (round && p==='deployments') {
      // The immediately previous successful model occurrence is now inactive.
      data[1].sha=active.sha
      data[1].created_at=shift(active.created_at,delta-60000)
    }
    if (p===sourceRun) data.run_number+=round
    if (p===observerRuns) data.workflow_runs[0].run_number+=round
    if (p===issued) data.artifacts[0].name=signed?name:K1
    editResponse({p,n,u,payload:data,args})
    return data
  }})
  const fetch=s.transport.fetcher
  const calls=[]
  s.transport.fetcher=async(address,options)=>{
    try {
      assert.ok(!address.includes(reportHash) && !address.includes(name),'local identity leaked')
      const route=new URL(address)
      calls.push(route.pathname)
      route.pathname=route.pathname.split('/').map(p=>reverse.get(Number(p))??p).join('/')
      const response=await fetch(route.href,options)
      return {...response,url:address}
    } catch (error) {
      s.errors.push(error)
      throw error
    }
  }
  return {s,expected,calls,reportBytes}
}

function archivedRows(rows) {
  return Buffer.from('{\n  "reports": '+JSON.stringify(rows)+'\n}\n')
}

function archivedRow(day,created) {
  return {day,created,asOf:'2024-01-01T00:00:00Z',newsAsOf:'2024-01-01T00:00:00Z',
    sections:Array.from({length:7},(_,i)=>({title:'synthetic control '+i,rows:[]}))}
}

async function acceptHistory(fixture) {
  const {reportBytes,s,expected,calls}=fixture
  const before=Buffer.from(reportBytes)
  const proof=await verifyReportPriorOffline(reportBytes,s.transport)
  assert.deepEqual(proof,expected)
  assert.ok(Object.isFrozen(proof))
  assert.ok(reportBytes.equals(before))
  assert.deepEqual(s.errors,[])
  assert.equal(s.calls.filter(c=>c.p==='/tidal-macro/store/report.json').length,1)
  assert.equal(s.calls.filter(c=>c.p===version).length,2)
  assert.match(calls.at(-1),/\/deployments\/\d+\/statuses$/)
  return proof
}

async function rejectHistory(fixture,path) {
  const {reportBytes,s}=fixture
  await assert.rejects(verifyReportPriorOffline(reportBytes,s.transport),{code:'PRIOR_NOT_VERIFIED'})
  assert.deepEqual(s.errors,[])
  assert.equal(s.calls.at(-1).p,path)
}

test('prior carry admits historical created offsets at exact six-place absolute bounds',async()=>{
  for (const [day,clock,priorBuilt] of [
    ['2026-12-17','2026-12-17T00:00:00.123456Z'],
    ['2026-12-17','2026-12-17T08:00:00.123456+08:00'],
    ['2026-12-17','2026-12-16T16:00:00.123456-08:00'],
    ['2026-12-17','2026-12-17T08:00:00.123455+08:00'],
    ['2026-12-17','2026-12-16T16:00:00.123455-08:00'],
    ['2026-12-17','2026-12-17T08:00:00+08:00'],
    ['2026-12-17','2026-12-17T23:59:00.123456+23:59'],
    ['2026-12-17','2026-12-16T00:01:00.123456-23:59'],
    ['2026-12-17','2026-12-16T16:00:00.1-08:00'],
    ['2026-12-17','2026-12-17T00:00:00.123456-00:00','2026-12-17T00:00:00.123456+00:00'],
    ['2026-01-01','2026-01-01T00:30:00.123456+08:00','2025-12-31T16:30:00.123456Z'],
    ['2024-02-29','2024-02-28T16:00:00.123456-08:00','2024-02-29T00:00:00.123456Z']
  ]) {
    const rows=archivedRows([archivedRow(day,clock),archivedRow('2024-01-02','2024-01-01T16:00:00.000Z')])
    await acceptHistory(historicalReceipt(rows,{priorBuilt}))
  }
})

test('successive consumed carries keep one untouched report while binding each separate occurrence',async()=>{
  const raw=archivedRows([
    archivedRow('2026-12-17','2026-12-17T13:08:05.123000+08:00'),
    archivedRow('2026-12-16','2026-12-15T22:00:00.999999-08:00')
  ])
  const initial=await acceptHistory(historicalReceipt(raw,{priorBuilt:null}))
  const once=await acceptHistory(historicalReceipt(raw,{round:1,priorBuilt:initial.built}))
  const twice=await acceptHistory(historicalReceipt(raw,{round:2,priorBuilt:once.built}))
  assert.equal(initial.reportHash,once.reportHash)
  assert.equal(once.reportHash,twice.reportHash)
  assert.notEqual(initial.run,once.run)
  assert.notEqual(once.run,twice.run)
  assert.ok(initial.built<once.built && once.built<twice.built)
  assert.equal(sha(raw),twice.reportHash)
  assert.ok(raw.includes(Buffer.from('13:08:05.123000+08:00')))
  await rejectHistory(historicalReceipt(raw,{round:2,priorBuilt:once.built,signed:false}),issued)
  const sameInstantDifferentBytes=Buffer.from(raw.toString().replace('13:08:05.123000+08:00','05:08:05.123000Z'))
  const previous=historicalReceipt(raw,{round:2,priorBuilt:once.built})
  await assert.rejects(verifyReportPriorOffline(sameInstantDifferentBytes,previous.s.transport),{code:'PRIOR_NOT_VERIFIED'})
  assert.deepEqual(previous.s.errors,[])
  assert.deepEqual(previous.s.calls.map(c=>c.p),[version])
})

test('a malformed or one-microsecond-future interior issue rejects the entire carried body',async()=>{
  const valid=archivedRow('2026-12-17','2026-12-17T08:00:00.123456+08:00')
  for (const bad of [
    archivedRow('2026-12-17','2026-12-17T08:00:00.123457+08:00'),
    archivedRow('2026-12-17','2026-12-16T16:00:00.123457-08:00'),
    archivedRow('2026-12-17','2026-12-17T00:00:00.123457Z'),
    archivedRow('2026-12-16','2026-12-16T10:00:00.0000000+08:00'),
    archivedRow('2026-12-16','2026-12-16T10:00:00.1234560Z'),
    archivedRow('2026-12-16','2026-12-16T10:00:00.123456'),
    archivedRow('2026-12-16','2026-12-16T10:00+08:00'),
    archivedRow('2026-12-16','2026-12-16T10:00:00+0800'),
    archivedRow('2026-12-16','2026-12-16T10:00:00+08:60'),
    archivedRow('2026-12-16','2026-12-16T10:00:00-24:00'),
    archivedRow('2026-12-16','2026-12-16T10:00:00.1+08:00\n'),
    archivedRow('2026-02-28','2026-02-29T09:00:00+08:00'),
    archivedRow('2026-04-30','2026-04-31T09:00:00-08:00'),
    archivedRow('2026-12-16','2026-12-16T24:00:00+08:00'),
    archivedRow('2026-12-16','2026-12-16T24:00:00Z'),
    archivedRow('2026-12-16','2026-12-16T23:59:60Z'),
    archivedRow('0000-01-01','0000-01-01T09:00:00Z'),
    archivedRow('2026-12-16',undefined),archivedRow('2026-12-16',0),null
  ]) {
    // UTC valid outer rows ensure the inner error, not an unsupported offset
    // on a preceding row, is what first invalidates the C3 negative control.
    const rows=archivedRows([{...valid,created:'2026-12-17T00:00:00.123456Z'},bad,
      archivedRow('2026-12-15','2026-12-15T03:00:00Z')])
    await rejectHistory(historicalReceipt(rows),'/tidal-macro/store/report.json')
  }
  await rejectHistory(historicalReceipt(archivedRows([])),'/tidal-macro/store/report.json')
})

test('historical offset compat does not admit offset publication, prior, hold, or REST clocks',async()=>{
  const raw=archivedRows([archivedRow('2026-12-17','2026-12-17T00:00:00.123456Z')])
  for (const editMarker of [
    v=>v.built='2026-12-17T13:08:05.123+08:00',
    v=>v.built='2026-12-17T05:08:05.123+00:00',
    v=>v.reportCarry.heldAt='2026-12-17T13:08:00.001+08:00',
    v=>v.reportCarry.priorBuilt='2026-12-17T08:00:00.123456+08:00'
  ]) await rejectHistory(historicalReceipt(raw,{editMarker}),version)
  await rejectHistory(historicalReceipt(raw,{editResponse:({p,payload})=>{
    if (p===sourceJobs) payload.jobs[0].started_at='2026-12-17T13:07:55+08:00'
  }}),sourceJobs)
})

test('C5 admits exact K3 source for the original v2 locator under the full proof bracket',async()=>{
  for (const legacy of [false,true]) {
    const s=setup({legacy})
    assert.deepEqual(await verifyReportPriorOffline(original,s.transport),priorReleaseExpected)
    assert.deepEqual(s.errors,[])
    const source=s.calls.find(c=>c.p==='contents/'+observerPath)
    assert.deepEqual([...source.u.searchParams],[['ref',observerHead]])
    assert.equal(source.options.headers.Accept,'application/vnd.github.raw+json')
    assert.ok(s.calls.some(c=>c.p===issued))
    assert.equal(s.calls.filter(c=>c.p===version).length,2)
    assert.equal(s.calls.at(-1).p,currentStates)
  }
})

test('C5 refuses the stale exact K2 definition or changed bytes even with the right locator',async()=>{
  const changed=Buffer.from(stock.observer)
  changed[changed.indexOf('Only report history')]='o'.charCodeAt(0)
  assert.equal(changed.length,stock.observer.length)
  assert.notEqual(sha(changed),sha(stock.observer))
  for (const legacy of [false,true]) {
    for (const [referenceHead,referenceBytes] of [
      [staleObserverHead,stock.k2Observer],
      [observerHead,stock.k2Observer],
      [observerHead,changed],
      [observerHead,Buffer.concat([stock.observer,Buffer.from('\n')])]
    ]) {
      const calls=await rejects({legacy,referenceHead,referenceBytes})
      assert.equal(calls.at(-1).p,'contents/'+observerPath)
      assert.equal(calls.at(-1).u.searchParams.get('ref'),referenceHead)
      assert.ok(!calls.some(c=>c.p===issued))
    }
  }
})
