import fs from 'node:fs/promises'
import {resolve} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import assert from 'node:assert/strict'
import fixed from '../content/recovered-reports.json' with {type:'json'}
import {validReport,revisionHours,revisionLimit} from './reportArchive.js'

assert(fixed.length===2 && fixed.every(validReport),'Invalid recovered issues')
const byTime=(a,b)=>Date.parse(b.created)-Date.parse(a.created)
const same=(a,b)=>a?.created===b.created && isDeepStrictEqual(a,b)
const recovered=r=>fixed.some(f=>same(f,r))
const maxReportBytes=64*1024*1024
const digest=raw=>createHash('sha256').update(raw).digest('hex')
const sha=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
const ci=process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_REPOSITORY?.toLowerCase()==='disketr/tidal-macro'
const run=process.env.GITHUB_RUN_ID+':'+process.env.GITHUB_RUN_ATTEMPT
const receipt=store=>resolve(store,'../../.report-ready.json')

function validate(archive) {
  const {reports,revisions=[],recovered:saved=[]}=archive
  assert(Object.keys(archive).every(k=>['reports','revisions','recovered','retained'].includes(k)))
  assert(!Object.hasOwn(archive,'retained') || archive.retained===true)
  assert(Array.isArray(reports) && reports.every(validReport),'Invalid daily issues')
  assert(Array.isArray(revisions) && revisions.length<=revisionLimit && revisions.every(validReport),'Invalid revisions')
  assert(Array.isArray(saved) && saved.length<=fixed.length && saved.every(recovered),'Unknown restored issue')
  const days=new Map(reports.map(r=>[r.day,r]))
  assert(days.size===reports.length,'Duplicate daily head')
  const seen=new Map()
  for (const r of [...reports,...revisions,...saved]) {
    assert(days.has(r.day) && byTime(days.get(r.day),r)<=0,'Missing or outdated daily head')
    const group=seen.get(r.created) || []
    assert(!group.some(a=>same(a,r)),'Duplicate edition')
    group.push(r)
    seen.set(r.created,group)
  }
}

// Fixed copies are the two original public Pages records, not reconstructed
// from today's feeds. Do not backdate them into pre-incident fixture builds.
export function appendIssue(archive,issue) {
  validate(archive)
  const days=new Map(archive.reports.map(r=>[r.day,r]))
  const prior=days.get(issue?.day)
  if (issue) {
    assert(validReport(issue),'Invalid new issue')
    assert(archive.reports.every(r=>byTime(issue,r)<=0),'Refusing to replace a newer issue')
    days.set(issue.day,issue)
  }
  const reports=[...days.values()].sort(byTime)
  assert(reports.length,'No reports available')
  const cutoff=Date.parse(reports[0].created)-revisionHours*3600000
  const revisions=[...(prior?[prior]:[]),...(archive.revisions || [])]
    .filter(r=>Date.parse(r.created)>=cutoff && !same(issue,r) && !recovered(r))
    .sort(byTime).slice(0,revisionLimit)
  const saved=fixed.filter(r=>{
    const head=days.get(r.day)
    return head && byTime(head,r)<=0 && !same(head,r)
  }).sort(byTime)
  return {reports,revisions,recovered:saved}
}

function parse(raw) {
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(raw))
}
function metadata(value) {
  return sha(value?.hash) && (!Object.hasOwn(value,'reportHash') || sha(value.reportHash)) &&
    Number.isFinite(Date.parse(value.built))
}

// Recovery is anonymous, bounded and restricted to the existing public site.
// Do not follow links carried in a report or a redirect to another origin.
async function readPublished(name,limit,signal,retry=true) {
  const url='https://disketr.github.io/tidal-macro/store/'+name+'.json?ts='+Date.now()
  const attempt=AbortSignal.any([signal,AbortSignal.timeout(10000)])
  let response
  try {
    response=await fetch(url,{redirect:'error',cache:'no-store',credentials:'omit',signal:attempt})
  } catch (error) {
    if (!retry || signal.aborted || !['TimeoutError','TypeError'].includes(error.name)) throw error
  }
  if (!response || (retry && [502,503,504].includes(response.status) && !response.headers.has('Retry-After'))) {
    await response?.body?.cancel()
    await delay(350,undefined,{signal})
    return readPublished(name,limit,signal,false)
  }
  if (response.status!==200 || response.redirected || !response.body) {
    await response.body?.cancel()
    throw Error('Cannot restore published '+name+' (HTTP '+response.status+')')
  }
  if (Number(response.headers.get('Content-Length'))>limit) {
    await response.body.cancel()
    throw Error('Published '+name+' exceeds recovery limit')
  }
  const chunks=[]
  let size=0
  for await (const chunk of response.body) {
    size+=chunk.byteLength
    if (size>limit) throw Error('Published '+name+' exceeds recovery limit')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

export async function loadArchive(store,preview=false) {
  const file=resolve(store,'report.json')
  if (ci && !preview) await fs.rm(receipt(store),{force:true})
  let raw=await fs.readFile(file).catch(e=>{if(e.code!=='ENOENT') throw e})
  if (!ci || preview) return raw ? parse(raw) : {reports:[]}

  const signal=AbortSignal.timeout(30000)
  let previous
  try {previous=parse(await fs.readFile(resolve(store,'../../.previous.json')))} catch {}
  if (!metadata(previous)) previous=parse(await readPublished('version',4096,signal))
  assert(metadata(previous),'Cannot verify last publication')
  if (!raw || !previous.reportHash || digest(raw)!==previous.reportHash) {
    raw=await readPublished('report',maxReportBytes,signal)
    if (previous.reportHash) {
      assert.equal(digest(raw),previous.reportHash,'Published report checksum mismatch')
    } else {
      // One-time migration: the previous producer only recorded the SHA-256
      // over these four files in this order. Never trust an old cache alone.
      const hash=createHash('sha256')
      for (const k of ['market','news','calendar']) hash.update(await readPublished(k,16000000,signal))
      assert.equal(hash.update(raw).digest('hex'),previous.hash,'Published snapshot checksum mismatch')
    }
  }
  const archive=parse(raw)
  validate(archive)
  assert(archive.reports.length,'Empty publication')
  return archive
}

export async function saveArchive(store,archive,issue) {
  const result=appendIssue(archive,issue)
  if (!issue && archive.retained) result.retained=true
  const raw=Buffer.from(JSON.stringify(result))
  assert(raw.length<=maxReportBytes,'Archive exceeds recovery limit; preserve existing publication')
  const dest=resolve(store,'report.json'),temp=dest+'.tmp-'+process.pid
  await fs.writeFile(temp,raw)
  await fs.rename(temp,dest)
  // Outside public/ and the Actions cache. refresh.py can proceed after a
  // failed child process; the stamp step must not publish an old cache then.
  if (ci) await fs.writeFile(receipt(store),JSON.stringify({run,reportHash:digest(raw)}))
}

// Only after loadArchive has positively verified the previous publication.
// A bad new issue must not block unrelated market/news/calendar updates.
export async function retainPublished(store,archive,error) {
  if (!ci || !archive.reports.length) throw error
  await saveArchive(store,{...archive,retained:true})
  console.warn('::warning::New report unavailable. Keeping verified issues and their original timestamps.')
}

export async function checkedReportHash(store,raw) {
  const reportHash=digest(raw)
  if (ci) {
    const saved=JSON.parse(await fs.readFile(receipt(store),'utf8'))
    assert(saved.run===run && saved.reportHash===reportHash,'Archive not prepared for this release')
  }
  return reportHash
}
