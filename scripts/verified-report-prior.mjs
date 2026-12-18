import {createHash,randomUUID} from 'node:crypto'
import {performance} from 'node:perf_hooks'

const repo='DISKETR/tidal-macro'
const repoId=1496372932
const sourceId=453623303
const sourcePath='.github/workflows/pages.yml'
const sourceName='Refresh and publish Macro'
const observerPath='.github/workflows/pages-release-receipt.yml'
const observerName='Observe published Macro report receipt'
const receiptJob='Observe exact original deploy and public report bytes'
// Exact #35 locator-v2 definition, including its publisher workflow byte pin.
// Its commit can change for unrelated reasons. The workflow bytes cannot.
const observerSha='7da5afbfeaa74edc2233f701bf0131cc2876358ca9719184f85cb06246d4ec9a'
const legacyWriterSha='15742f8618153ddcd1a5d95c7f4445afa056ea8ed4f5154291827fff64c8d55f'
const site='https://disketr.github.io/tidal-macro/'
const api='https://api.github.com/repos/'+repo+'/'
const environment='github-pages'
const maxBytes=64*1024*1024 // #35's original-report bound
const usualBytes=1024*1024
const perPage=100
const maxRequests=45
const quotaReserve=10
const maxNeighbours=3
// Exhaust both snapshots. Reserve three Pages reads, ten fixed API reads,
// up to three competing statuses and the optional legacy writer. Never use
// a partial scan (including on quota pressure) as evidence of "latest".
const maxPages=Math.floor((maxRequests-3-10-maxNeighbours-1)/2)
// This is a bounded, serial exception path inside a 10-minute build. A single
// public metadata response has taken >4s. Never retry, sleep or alter the
// publisher's normal cadence, source-clock limits or freshness requirements.
const totalMs=90000
const callMs=8000
const microsPerMs=1000n
const microsPerSecond=1000000n
const maxEpochMicros=BigInt(Number.MAX_SAFE_INTEGER) // preserve the existing absolute clock range
const dateAllowance=3n*microsPerSecond // HTTP whole-second dates and runner skew, not source tolerance.
const restVersion='2022-11-28'
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
const hash=(value,length=64)=>typeof value==='string' && value.length===length && /^[0-9a-f]+$/.test(value)
const id=value=>Number.isSafeInteger(value) && value>0
const object=value=>value!==null && typeof value==='object' && !Array.isArray(value)
const requireEvidence=(value,reason)=>{if (!value) throw Error(reason)}

function wallMicros(ms) {
  requireEvidence(Number.isSafeInteger(ms),'wall clock precision')
  return BigInt(ms)*microsPerMs
}

const fractionMicros=digits=>BigInt(digits.slice(0,6).padEnd(6,'0'))

function utc(value) {
  const stamp=typeof value==='string' &&
    /^(\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,6}))?Z(?![\s\S])/.exec(value)
  requireEvidence(stamp,'timestamp')
  const [,whole,fraction='']=stamp
  const ms=Date.parse(whole+'Z')
  requireEvidence(Number.isFinite(ms) && new Date(ms).toISOString().slice(0,19)===whole,'timestamp')
  // Absolute proof clocks use integer microseconds; Number epoch milliseconds
  // are exact only without the added sub-millisecond part.
  const at=wallMicros(ms)+fractionMicros(fraction)
  requireEvidence(at>=-maxEpochMicros && at<=maxEpochMicros,'timestamp precision')
  return at
}

// Only signed historical report rows use the report writer's issue-clock
// grammar. Keep publisher/REST clocks on utc(), and preserve the original bytes.
function historicalIssue(value) {
  const stamp=typeof value==='string' &&
    /^(\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d)(?:\.(\d{1,6}))?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)(?![\s\S])/.exec(value)
  requireEvidence(stamp && !stamp[1].startsWith('0000-'),'historical issue timestamp')
  const [,civil,fraction='',zone]=stamp
  const local=Date.parse(civil+'Z')
  requireEvidence(Number.isFinite(local) && new Date(local).toISOString().slice(0,19)===civil,
    'historical issue civil date')
  const offsetMinutes=zone==='Z' ? 0n :
    (BigInt(zone.slice(1,3))*60n+BigInt(zone.slice(4)))*(zone[0]==='-' ? -1n : 1n)
  const at=wallMicros(local)+fractionMicros(fraction)-offsetMinutes*60n*microsPerSecond
  requireEvidence(at>=-maxEpochMicros && at<=maxEpochMicros,'historical issue timestamp precision')
  return at
}

// A whole-second REST step completion describes that second, not its first
// millisecond. A more precise timestamp covers only its own reported quantum.
function endExclusive(value,end) {
  const dot=value.indexOf('.')
  const precision=dot<0 ? 0 : value.length-dot-2
  return end+microsPerSecond/10n**BigInt(precision)
}

function wholeSecond(instant) {
  // BigInt division truncates toward zero; the query must floor even pre-epoch.
  const seconds=instant/microsPerSecond-(instant%microsPerSecond<0n ? 1n : 0n)
  return new Date(Number(seconds)*1000).toISOString().slice(0,19)+'Z'
}

const newestFirst=(a,b)=>a.created===b.created ? a.id-b.id : a.created>b.created ? -1 : 1
// Internal normalised timeline only; original marker/report bytes stay exact.
const timeline=rows=>JSON.stringify(rows,(_,value)=>typeof value==='bigint'?value.toString():value)

function json(bytes) {
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  const result=JSON.parse(text)
  // JSON.parse accepts duplicate keys; publisher evidence throughout is unambiguous.
  // After syntax validation only a quoted token followed by ":" is an object key.
  const scopes=[]
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"|[{}\[\]]/gs)) {
    const t=token[0]
    if (t==='{') scopes.push(new Set())
    else if (t==='[') scopes.push(null)
    else if (t==='}' || t===']') scopes.pop()
    else if (scopes.at(-1)) {
      let p=token.index+t.length
      while (' \t\r\n'.includes(text[p] ?? '\0')) p++
      if (text[p]===':') {
        const key=JSON.parse(t)
        requireEvidence(!scopes.at(-1).has(key),'duplicate evidence key')
        scopes.at(-1).add(key)
      }
    }
    requireEvidence(scopes.length<=48,'evidence depth')
  }
  return result
}

// No server URL is followed. Validate *all* advertised relationships against
// the fixed query and consistent end page, then generate each request locally.
function deploymentPages(header,page,last,length) {
  requireEvidence(length>0 && length<=perPage,'deployment page length')
  if (header===null) {
    // A full page without any navigation could be a truncated Link header.
    requireEvidence(page===1 && length<perPage,'missing pagination')
    return 1
  }
  const rel=new Map()
  for (const field of header.split(',')) {
    const f=/^\s*<([^<>\s]+)>;\s*rel="(next|prev|first|last)"\s*$/.exec(field)
    requireEvidence(f && !rel.has(f[2]),'pagination')
    const dest=new URL(f[1])
    const params=dest.searchParams
    const number=params.get('page')
    requireEvidence(dest.href===f[1] && dest.origin==='https://api.github.com' &&
      !dest.username && !dest.password && !f[1].includes('#') &&
      (dest.pathname.toLowerCase()==='/repos/'+repo.toLowerCase()+'/deployments' ||
        dest.pathname==='/repositories/'+repoId+'/deployments') &&
      params.size===3 && params.get('environment')===environment && params.get('per_page')===String(perPage) &&
      /^[1-9]\d{0,5}$/.test(number),'deployment pagination scope')
    rel.set(f[2],Number(number))
  }
  const end=last??rel.get('last')
  requireEvidence(end>1 && end<=maxPages && page<=end &&
    (page===1 ? !rel.has('prev') && !rel.has('first') : rel.get('prev')===page-1 && rel.get('first')===1) &&
    (page<end ? rel.get('next')===page+1 && rel.get('last')===end && length===perPage :
      !rel.has('next') && (!rel.has('last') || rel.get('last')===end)),'incomplete deployment navigation')
  return end
}

function makeReader({fetcher,now,elapsed,nonce}) {
  const start=elapsed()
  requireEvidence(Number.isFinite(start),'monotonic clock')
  const startedAt=wallMicros(now())
  let lastTick=start
  let wall=startedAt
  let latestDate=startedAt
  const tick=()=>{
    const next=elapsed()
    requireEvidence(Number.isFinite(next) && next>=lastTick,'monotonic clock regressed')
    return lastTick=next
  }
  const observeWall=()=>{
    const current=wallMicros(now())
    requireEvidence(current>=wall,'wall clock regressed')
    return wall=current
  }
  let count=0
  let remaining=Infinity
  let required=0
  async function consume(address,kind,accept,limit,expected) {
    const called=tick()
    const budget=Math.min(callMs,totalMs-(called-start))
    requireEvidence(budget>0 && ++count<=maxRequests && (kind==='pages' || remaining>quotaReserve),'request budget')
    const controller=new AbortController()
    const inTime=()=>{
      const time=tick()
      return !controller.signal.aborted && time-called<=budget && time-start<=totalMs
    }
    const timer=setTimeout(()=>controller.abort(),Math.max(1,Math.floor(budget)))
    try {
      const headers={Accept:accept,'Accept-Encoding':'identity','Cache-Control':'no-cache, max-age=0',
        'User-Agent':'tidal-macro-prior-verification'}
      if (kind!=='pages') headers['X-GitHub-Api-Version']=restVersion
      const response=await fetcher(address,{method:'GET',headers,signal:controller.signal,credentials:'omit',
        redirect:'error',referrerPolicy:'no-referrer',cache:'no-store'})
      requireEvidence(inTime() && response.status===200 && !response.redirected &&
        response.url===address && response.headers.get('Retry-After')===null,'unavailable evidence')
      const date=response.headers.get('Date')
      const ms=Date.parse(date ?? '')
      const age=response.headers.get('Age')
      requireEvidence(Number.isFinite(ms) && new Date(ms).toUTCString()===date &&
        (age===null || age==='0'),'noncurrent response')
      const at=wallMicros(ms),observed=observeWall()
      requireEvidence(at>=observed-dateAllowance && at<=observed+dateAllowance,'noncurrent response')
      if (at>latestDate) latestDate=at
      if (kind!=='pages') {
        const rate=response.headers.get('X-RateLimit-Remaining')
        requireEvidence(typeof rate==='string' && /^[1-9]\d{0,8}$/.test(rate),'anonymous rate budget')
        remaining=Math.min(remaining-1,Number(rate))
        required=Math.max(0,required-1)
        requireEvidence(remaining>=quotaReserve+required,'insufficient anonymous budget')
      }
      const type=(response.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase()
      const encoding=response.headers.get('Content-Encoding')
      const length=response.headers.get('Content-Length')
      requireEvidence((kind==='raw'
        ? ['text/plain','application/octet-stream','application/vnd.github.raw+json','application/vnd.github.raw'].includes(type)
        : type==='application/json') && (encoding===null || encoding==='identity'),'unexpected evidence media')
      requireEvidence(length===null || (/^(?:0|[1-9]\d{0,9})$/.test(length) &&
        Number(length)<=limit && (expected===undefined || Number(length)===expected)),'evidence length')
      requireEvidence(response.body && inTime(),'missing evidence body')
      const chunks=[]
      let size=0
      for await (const part of response.body) {
        requireEvidence(part instanceof Uint8Array && part.byteLength>0 && inTime(),'evidence deadline')
        size+=part.byteLength
        requireEvidence(size<=limit,'evidence size')
        chunks.push(part)
      }
      requireEvidence(size>0 && inTime() &&
        (length===null || size===Number(length)) && (expected===undefined || size===expected),'incomplete evidence')
      return {bytes:Buffer.concat(chunks,size),at,link:response.headers.get('Link')}
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
  }
  return {
    reserve(n) {
      required=Math.max(required,n)
      requireEvidence(remaining>=quotaReserve+required && count+required+2<=maxRequests,'insufficient request budget')
    },
    done() {
      const observed=observeWall()
      const spent=tick()-start
      requireEvidence(spent<=totalMs,'publication deadline')
      // A stale/frozen wall clock cannot rewind proof lifetime. Taking the
      // ceiling at this conversion is conservative at the strict expiry edge.
      const progressed=startedAt+BigInt(Math.ceil(spent*Number(microsPerMs)))
      return [observed,latestDate,progressed].reduce((a,b)=>a>b?a:b)
    },
    async gh(path,query={},limit=usualBytes) {
      const url=new URL(api+path)
      for (const [key,value] of Object.entries(query)) url.searchParams.set(key,value)
      const raw=await consume(url.href,'gh','application/vnd.github+json',limit)
      // All other endpoints are singular or require one complete response.
      requireEvidence(path==='deployments' || raw.link===null,'unexpected pagination')
      return {data:json(raw.bytes),link:raw.link,at:raw.at}
    },
    async pinnedSource(kind,head) {
      requireEvidence(kind==='observer' || kind==='legacy','unknown reference source')
      const url=new URL(api+'contents/'+(kind==='observer'?observerPath:'scripts/version.mjs'))
      url.searchParams.set('ref',head)
      const raw=await consume(url.href,'raw','application/vnd.github.raw+json',64000)
      requireEvidence(raw.link===null && sha(raw.bytes)===(kind==='observer'?observerSha:legacyWriterSha),'unreviewed reference source')
    },
    async page(part,expected) {
      requireEvidence(part==='version' || part==='report','invalid site evidence route')
      const url=new URL('store/'+part+'.json',site)
      url.searchParams.set('prior_verify',nonce+'-'+count)
      const raw=await consume(url.href,'pages','application/json',expected ?? 4096,expected)
      requireEvidence(raw.link===null,'site evidence pagination')
      return raw
    }
  }
}

const exactFields=(value,keys)=>object(value) && Object.keys(value).length===keys.length &&
  keys.every(k=>Object.hasOwn(value,k))

// These producer clocks, unlike REST clocks, can use offsets and arbitrary
// fractions. Parse only whole seconds natively. Removing trailing zeroes makes
// fractional strings directly comparable without losing a sub-millisecond tail.
function sourceClock(value) {
  const match=typeof value==='string' &&
    /^(\d{4}-\d\d-\d\d)T((?:[01]\d|2[0-3]):[0-5]\d)(?::([0-5]\d)(?:\.(\d+))?)?(Z|[+-]\d\d:\d\d)(?![\s\S])/.exec(value)
  requireEvidence(match,'invalid source clock')
  const [,date,time,second='00',digits='',offset]=match
  utc(date+'T00:00:00Z') // Date.parse alone can silently normalise a bad day.
  const whole=Date.parse(date+'T'+time+':'+second+offset)
  const part=digits.replace(/0+$/,'')
  requireEvidence(Number.isFinite(whole) && !date.startsWith('0000-'),'invalid source clock')
  return {whole,part}
}

const compare=(a,b)=>a.whole-b.whole || (a.part===b.part ? 0 : a.part>b.part ? 1 : -1)
const utcPrior=value=>utc(typeof value==='string'?value.replace(/\+00:00$/,'Z'):value)

function verifyCarry(v,built,market,news) {
  const carry=v.reportCarry
  requireEvidence(exactFields(carry,['kind','heldAt','priorBuilt','reportHash','blocked']) &&
    carry.kind==='cutoff' && carry.reportHash===v.reportHash,'invalid carry identity')
  const at=utc(carry.heldAt)
  requireEvidence(/\.\d{3}Z$/.test(carry.heldAt) && utcPrior(carry.priorBuilt)<=at && at<=built,
    'invalid carry order')
  const held=sourceClock(carry.heldAt)
  const late=[compare(market,held)>0,compare(news,held)>0]
  requireEvidence((late[0] || late[1]) &&
    carry.blocked===(late[0] ? late[1]?'both':'market' : 'news'),'invalid carry cutoff')
}

function verifiedMarker(bytes) {
  const v=json(bytes)
  requireEvidence(object(v) && hash(v.hash) && (v.snapshot==='' || hash(v.snapshot,40)),'invalid publication marker')
  const strong=Object.hasOwn(v,'reportHash')
  requireEvidence(strong===Object.hasOwn(v,'files'),'partial publication receipt')
  if (strong) requireEvidence(hash(v.reportHash) && exactFields(v.files,['calendar','market','news']) &&
    Object.values(v.files).every(h=>hash(h)),'invalid independent report digest')
  else requireEvidence(exactFields(v,['built','freshAt','hash','marketAt','newsAt','snapshot']),'unknown legacy marker')
  const built=utc(v.built)
  const market=sourceClock(v.marketAt),news=sourceClock(v.newsAt)
  // pages.yml writes one of the original strings with Python fromisoformat
  // (microsecond truncation) and stable min((newsAt,marketAt)). This projection
  // is ONLY for freshAt; compare() still uses every digit for source cutoffs.
  const writerClock=({whole,part})=>wallMicros(whole)+fractionMicros(part)
  const earliest=writerClock(market)<writerClock(news)?v.marketAt:v.newsAt
  requireEvidence(v.freshAt===earliest,'inconsistent release freshness')
  if (Object.hasOwn(v,'reportCarry')) verifyCarry(v,built,market,news)
  return {v,strong,built}
}

async function deploymentList(read,{legacy,expected}) {
  const rows=[]
  const seen=new Set()
  let last
  for (let page=1;page<=maxPages;page++) {
    const out=await read.gh('deployments',{environment,per_page:perPage,page})
    const {data,link}=out
    requireEvidence(Array.isArray(data),'deployment list')
    last=deploymentPages(link,page,last,data.length)
    if (expected) {
      requireEvidence(last===Math.ceil(expected.length/perPage) &&
        data.length===Math.min(perPage,expected.length-rows.length),'deployment count changed')
    } else if (page===1) {
      // Rest of both scans, both active statuses, every allowed neighbour,
      // exact run/jobs/artifact, optional old writer and four observer reads.
      read.reserve((last-1)+last+2+maxNeighbours+3+Number(legacy)+4)
    }
    for (const d of data) {
      requireEvidence(object(d) && id(d.id) && !seen.has(d.id) && d.environment===environment &&
        d.original_environment===environment && d.production_environment===false && d.transient_environment===false &&
        typeof d.ref==='string' && typeof d.task==='string' && hash(d.sha,40),'deployment identity')
      const created=utc(d.created_at),updated=utc(d.updated_at)
      requireEvidence(created<=updated && updated<=out.at+dateAllowance,'deployment clock')
      seen.add(d.id)
      rows.push({id:d.id,sha:d.sha,ref:d.ref,task:d.task,created,updated})
    }
    if (page===last) {
      rows.sort(newestFirst)
      requireEvidence(rows.length>0 && (rows.length===1 || rows[0].created>rows[1].created),'ambiguous current deployment')
      return rows
    }
  }
  throw Error('deployment list budget')
}

const logPattern=/^https:\/\/github\.com\/disketr\/tidal-macro\/actions\/runs\/([1-9]\d{0,15})\/job\/([1-9]\d{0,15})(?![\s\S])/i
const states=new Set(['success','inactive','error','failure','pending','in_progress','queued','waiting'])

async function deploymentsStatus(read,deployment) {
  const {data,at}=await read.gh('deployments/'+deployment.id+'/statuses',{per_page:20})
  requireEvidence(Array.isArray(data) && data.length>0 && data.length<20,'incomplete deployment status')
  const ids=new Set()
  const rows=data.map(s=>{
    requireEvidence(object(s) && id(s.id) && !ids.has(s.id) && states.has(s.state) &&
      s.environment===environment && typeof s.deployment_url==='string' &&
      [api+'deployments/'+deployment.id,'https://api.github.com/repositories/'+repoId+'/deployments/'+deployment.id]
        .some(url=>url.toLowerCase()===s.deployment_url.toLowerCase()),'deployment status identity')
    const created=utc(s.created_at),updated=utc(s.updated_at)
    requireEvidence(deployment.created<=created && created<=updated && updated<=at+dateAllowance,'deployment status clock')
    ids.add(s.id)
    return {id:s.id,state:s.state,created,updated,log:s.log_url,target:s.target_url,site:s.environment_url}
  }).sort(newestFirst)
  requireEvidence(rows[0].updated===deployment.updated && (rows.length===1 || rows[0].created>rows[1].created) &&
    rows.every(row=>row.updated<=rows[0].updated),'ambiguous latest deployment status')
  return rows
}

function currentStatus(rows) {
  const [status,...previous]=rows
  const known=typeof status.log==='string' && logPattern.exec(status.log)
  requireEvidence(previous.every(s=>['pending','waiting','queued','in_progress'].includes(s.state) &&
    s.log===status.log && s.target===status.log),'conflicting deployment history')
  requireEvidence(status.state==='success' && known && status.target===status.log &&
    (status.site===site || status.site===site.slice(0,-1))&& id(Number(known[1]))&&id(Number(known[2])),
    'no exact successful Pages deployment')
  return {run:Number(known[1]),job:Number(known[2]),status}
}

// The pinned observer checks the full repository's default branch, source
// definition, bytes, workflow ID and event. REST run repository projections
// omit default_branch; contradictory evidence is not the same as omission.
const repoMatches=r=>object(r) && r.id===repoId && typeof r.full_name==='string' &&
  r.full_name.toLowerCase()===repo.toLowerCase() && (!Object.hasOwn(r,'default_branch') || r.default_branch==='main') &&
  object(r.owner) && typeof r.owner.login==='string' && r.owner.login.toLowerCase()==='disketr'
const baseRun=(r,wid,path)=>object(r) && r.workflow_id===wid && (r.path===path || r.path===path+'@main') &&
  r.head_branch==='main' &&
  r.run_attempt===1 && id(r.id) && id(r.run_number) && hash(r.head_sha,40) && r.status==='completed' &&
  r.conclusion==='success' && repoMatches(r.repository) && repoMatches(r.head_repository)

function timeWindow(run,at) {
  const created=utc(run.created_at),start=utc(run.run_started_at),end=utc(run.updated_at)
  requireEvidence(created<=start && start<=end && end<=at+dateAllowance,'workflow timing')
  return {created,start,end}
}

// A workflow definition name is not an Actions run-name. Only the exact
// declaration or this occurrence's verified trigger title may appear here.
const displayMatches=(value,definition,title)=>value===definition || value===title

async function successfulJobs(read,run,window,count,definition) {
  const {data}=await read.gh('actions/runs/'+run.id+'/attempts/1/jobs',{per_page:10})
  requireEvidence(object(data) && Array.isArray(data.jobs) &&
    data.total_count===count && data.jobs.length===count,'incomplete exact-attempt jobs')
  const jobs=new Map(),ids=new Set()
  for (const j of data.jobs) {
    requireEvidence(object(j) && id(j.id) && !ids.has(j.id) && typeof j.name==='string' &&
      !jobs.has(j.name) && j.run_id===run.id && j.run_attempt===1 && j.head_sha===run.head_sha &&
      j.head_branch==='main' && displayMatches(j.workflow_name,definition,run.display_title) &&
      j.status==='completed' && j.conclusion==='success' && Array.isArray(j.steps) &&
      j.steps.every(object),'job identity or failure')
    const start=utc(j.started_at),end=utc(j.completed_at)
    requireEvidence(window.start<=start && start<=end && end<=window.end,'exact job timing')
    ids.add(j.id)
    jobs.set(j.name,{...j,start,end})
  }
  return jobs
}

function step(job,label) {
  requireEvidence(job,'missing exact job')
  const found=job.steps.filter(x=>object(x) && x.name===label)
  requireEvidence(found.length===1 && id(found[0].number) && found[0].status==='completed' &&
    found[0].conclusion==='success' && job.steps.filter(s=>s?.number===found[0].number).length===1,'unconfirmed exact step')
  const s=found[0]
  const start=utc(s.started_at),end=utc(s.completed_at)
  requireEvidence(job.start<=start && start<=end && end<=job.end,'exact step timing')
  return {start,end,until:endExclusive(s.completed_at,end),number:s.number}
}

async function exactArtifact(read,run,name,uploaded,nowLimit,bytesLimit,serverLatest) {
  // Both lists are small, and absence of a second match is part of the proof.
  // The publisher's fixed, public name can be queried. Inspect the observer's
  // entire (single-item) list, so *no* digest or locator is sent out and a
  // second artifact under any other name cannot hide behind a name filter.
  const query=name==='github-pages'?{name,per_page:3}:{per_page:3}
  const {data,at}=await read.gh('actions/runs/'+run.id+'/artifacts',query)
  requireEvidence(object(data) && data.total_count===1 &&
    Array.isArray(data.artifacts) && data.artifacts.length===1,'ambiguous or missing original artifact')
  const a=data.artifacts[0], w=a?.workflow_run
  requireEvidence(object(a) && id(a.id) && a.name===name && a.expired===false &&
    typeof a.digest==='string' && a.digest.startsWith('sha256:') && hash(a.digest.slice(7)) &&
    id(a.size_in_bytes) && a.size_in_bytes<=bytesLimit && object(w) && w.id===run.id &&
    w.repository_id===repoId && w.head_repository_id===repoId && w.head_sha===run.head_sha && w.head_branch==='main',
    'artifact provenance')
  const time=utc(a.created_at),expiry=utc(a.expires_at)
  requireEvidence(uploaded.start<=time && time<uploaded.until && (serverLatest===undefined || time<=serverLatest) &&
    time<=at && time<expiry && nowLimit<expiry && at<expiry,'artifact lifetime')
  return expiry
}

async function originalOccurrence(read,deployment,active,marker) {
  // The run endpoint must still show the first attempt: an accessible
  // historical attempt 1 by itself cannot exclude a subsequent rerun.
  const {data:r,at}=await read.gh('actions/runs/'+active.run)
  requireEvidence(baseRun(r,sourceId,sourcePath) && r.id===active.run && r.head_sha===deployment.sha &&
    displayMatches(r.name,sourceName,r.display_title) && ['schedule','workflow_dispatch'].includes(r.event),'publisher run provenance')
  const title=r.display_title
  requireEvidence(r.event==='schedule'
    ? title==='schedule' && marker.v.snapshot===''
    : (title==='workflow_dispatch' && marker.v.snapshot==='') ||
      (typeof title==='string' && hash(marker.v.snapshot,40) && title==='mac-'+marker.v.snapshot),'publisher trigger identity')
  const w=timeWindow(r,at)
  requireEvidence(w.start<=deployment.created && active.status.updated<=w.end,'publisher deployment timing')
  const jobs=await successfulJobs(read,r,w,2,sourceName)
  const build=jobs.get('build'),deploy=jobs.get('deploy')
  const validate=step(build,'Validate snapshots and stamp version')
  const upload=step(build,'Run actions/upload-pages-artifact@v4')
  const publish=step(deploy,'Publish static report')
  // The environment can be allocated while the deploy job is queued, before
  // a runner starts. Its success is a workflow status event, not a step clock:
  // it can land after the runner finishes, but not outside this occurrence.
  requireEvidence(deploy.id===active.job && validate.start<=marker.built && marker.built<validate.until &&
    validate.number<upload.number && validate.end<=upload.start && build.end<=deploy.start &&
    build.end<=deployment.created && deployment.created<=publish.start && publish.end<=active.status.created,
    'source build or deployment timing')
  const expiry=await exactArtifact(read,r,'github-pages',upload,at,96*1024*1024,active.status.created)
  return {run:r,expiry}
}

function observedName(source,publicAggregate,publicReportHash,publicVersionHash) {
  // Computed locally from public bytes only. Never transmitted as a query.
  const k=['tidal-pages-edge-locator-v2',repoId,sourceId,site,source.id,1,source.head_sha,
    publicAggregate,publicReportHash,publicVersionHash]
  return 'tidal-pages-edge-v2-'+sha(Buffer.from(k.join('\n')+'\n','ascii'))
}

async function verifyObserver(read,wid,source,active,name) {
  const oldest=wholeSecond(active.status.created)
  const {data,at}=await read.gh('actions/workflows/'+wid+'/runs',
    {branch:'main',event:'workflow_run',created:'>='+oldest,per_page:20})
  // An unidentified second observation could refer to a later, competing
  // publication. Don't select just the row whose title we were hoping for.
  requireEvidence(object(data) && Array.isArray(data.workflow_runs) &&
    data.total_count===1 && data.workflow_runs.length===1,'no unique exact observer')
  const title='Observe Macro report source '+source.id+' attempt 1'
  const r=data.workflow_runs[0]
  requireEvidence(baseRun(r,wid,observerPath) && r.id!==source.id && r.display_title===title &&
    displayMatches(r.name,observerName,title) && r.event==='workflow_run','observer run provenance')
  const window=timeWindow(r,at)
  requireEvidence(active.status.created<=window.created && utc(source.updated_at)<=window.created,'observer preceded publisher completion')
  await read.pinnedSource('observer',r.head_sha)
  const jobs=await successfulJobs(read,r,window,1,observerName)
  const receipt=jobs.get(receiptJob)
  const verify=step(receipt,'Verify original occurrence and sample the original report')
  const exported=step(receipt,'Keep the edge-matched summary only')
  requireEvidence(verify.number<exported.number && verify.end<=exported.start,'observer steps out of order')
  return exactArtifact(read,r,name,exported,at,16384)
}

async function verifyPrior(localReportBytes,transport) {
  requireEvidence(localReportBytes instanceof Uint8Array && localReportBytes.byteLength>0 &&
    localReportBytes.byteLength<=maxBytes,'no bounded local original')
  const local=Buffer.from(localReportBytes)
  const read=makeReader(transport)
  const priorMarker=await read.page('version')
  const marker=verifiedMarker(priorMarker.bytes)
  if (marker.strong) requireEvidence(sha(local)===marker.v.reportHash,'local original differs from published marker')
  const registered=await read.gh('actions/workflows/pages-release-receipt.yml')
  const o=registered.data
  requireEvidence(object(o) && id(o.id) && o.id!==sourceId &&
    o.name===observerName && o.path===observerPath && o.state==='active','approved observer unavailable')
  const before=await deploymentList(read,{legacy:!marker.strong})
  const newest=before[0]
  requireEvidence(newest.ref==='main' && newest.task==='deploy','most recent deployment is not main')
  const history=await deploymentsStatus(read,newest)
  const active=currentStatus(history)
  // Newest alone is not enough. An overlapping newer status or the directly
  // preceding occurrence can indicate that the environment is not fenced.
  const nearby=before.slice(1).filter(d=>d.created===before[1].created || d.updated>=newest.created)
  requireEvidence(nearby.length<=maxNeighbours,'contested deployment horizon')
  for (const d of nearby) {
    const rows=await deploymentsStatus(read,d)
    requireEvidence(rows[0].state==='inactive' ||
      (['failure','error'].includes(rows[0].state)&&!rows.some(s=>s.state==='success')),'another live or unresolved deployment')
  }
  const source=await originalOccurrence(read,newest,active,marker)
  // Legacy is allowed only for an actually deployed, separately pinned writer
  // known never to emit reportHash/files. Stripping both fields from a newer
  // publisher cannot turn a strong deployment into a legacy success.
  if (!marker.strong) await read.pinnedSource('legacy',source.run.head_sha)
  const online=await read.page('report',local.byteLength)
  const reportHash=sha(online.bytes)
  requireEvidence(online.bytes.equals(local) && (!marker.strong || reportHash===marker.v.reportHash),
    'public original differs')
  if (marker.v.reportCarry) {
    // The caller already validated the history; an earlier carry asserts a
    // tighter bound than this run's own built time. Check that claim too.
    const prior=utcPrior(marker.v.reportCarry.priorBuilt)
    const {reports}=json(online.bytes)
    requireEvidence(Array.isArray(reports) && reports.length && reports.every(r=>historicalIssue(r?.created)<=prior),
      'previous carry rewrites history')
  }
  // For legacy, this independently verified #35 receipt supplies the link from
  // the selected original artifact to the public report's exact raw byte hash.
  const name=observedName(source.run,marker.v.hash,reportHash,sha(priorMarker.bytes))
  const receiptExpiry=await verifyObserver(read,o.id,source.run,active,name)
  const endMarker=await read.page('version')
  requireEvidence(priorMarker.bytes.equals(endMarker.bytes),'public marker changed')
  const after=await deploymentList(read,{expected:before})
  requireEvidence(timeline(after)===timeline(before),'deployment changed during validation')
  const final=await deploymentsStatus(read,newest)
  requireEvidence(timeline(final)===timeline(history),'deployment status changed during validation')
  const now=read.done()
  requireEvidence(now<source.expiry && now<receiptExpiry,'proof expired during verification')
  return Object.freeze({reportHash,built:marker.v.built,run:source.run.id,buildAttempt:1,deployAttempt:1})
}

class PriorNotVerified extends Error {
  constructor() {
    super('Prior online report could not be verified')
    this.code='PRIOR_NOT_VERIFIED'
  }
}

async function checked(localReportBytes,transport) {
  try {
    return await verifyPrior(localReportBytes,transport)
  } catch {
    // Do not persist network details, response bodies, or service-provided strings.
    throw new PriorNotVerified()
  }
}

// Writer contract: call only for its explicit cutoff hold after validating the
// old directory. Recheck the local file bytes before any later publication.
export function verifyReportPrior(localReportBytes) {
  return checked(localReportBytes,{fetcher:globalThis.fetch,now:Date.now,elapsed:()=>performance.now(),nonce:randomUUID()})
}

// The production entry point does not take a supplied proof, ID, URL, or network
// adapter. Exercising the full verifier without a network belongs in tests only.
export function verifyReportPriorOffline(localReportBytes,transport) {
  return checked(localReportBytes,transport)
}
