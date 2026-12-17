import {bj} from '../lib/events.ts'
import {compareReportClocks as compare,reportSourceClock,workflowReportMicros} from './reportClock.js'
import {originClock,publicationLimit} from './publicationClock.js'
import {admissibleSlices,isHash,sameReceipt,sourceFiles,validSnapshotMarker} from './snapshotPublication.js'

const own=(value,key)=>value!=null && Object.hasOwn(value,key)
export const declaresReportCarry=value=>own(value,'reportCarry')
const names={market:'行情',news:'新闻',both:'行情与新闻'}
const canonicalHold=/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z(?![\s\S])/
const priorClock=/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|\+00:00)(?![\s\S])/
const isTime=value=>!!reportSourceClock(value)
const carries=['kind','heldAt','priorBuilt','reportHash','blocked']
const fail=message=>Object.assign(new Error(message),{inconsistent:true,unverifiedCarry:true})

export function reportCarryError(error) {
  return error?.retryAt ? error : Object.assign(error,{inconsistent:true,unverifiedCarry:true})
}

// The marker is conditional; a legacy unmarked archive remains readable.
// A carry claim may not use the legacy receipt lane or conceal the cutoff.
export function parseReportCarry(marker) {
  if (!declaresReportCarry(marker)) return
  if (!validSnapshotMarker(marker) || !marker.files) throw fail('Carry requires a strong release')
  const c=marker.reportCarry
  if (!c || typeof c!=='object' || Array.isArray(c) || Object.keys(c).length!==carries.length ||
      !carries.every(k=>own(c,k)) || c.kind!=='cutoff' || typeof c.blocked!=='string' || !own(names,c.blocked) ||
      !isHash(c.reportHash) || c.reportHash!==marker.reportHash)
    throw fail('Invalid report carry identity')
  if (typeof c.heldAt!=='string' || !canonicalHold.test(c.heldAt) || workflowReportMicros(c.heldAt)===undefined ||
      typeof c.priorBuilt!=='string' || !priorClock.test(c.priorBuilt) || workflowReportMicros(c.priorBuilt)===undefined ||
      !(compare(c.priorBuilt,c.heldAt)<=0 && compare(c.heldAt,marker.built)<=0))
    throw fail('Invalid report carry clocks')
  const marketMicros=workflowReportMicros(marker.marketAt), newsMicros=workflowReportMicros(marker.newsAt)
  if (marketMicros===undefined || newsMicros===undefined) throw fail('Invalid report carry source cutoff')
  const market=compare(marker.marketAt,c.heldAt)>0, news=compare(marker.newsAt,c.heldAt)>0
  if (c.blocked!==(market?(news?'both':'market'):(news?'news':null))) throw fail('Wrong report carry source classification')
  // Match min((newsAt, marketAt), key=stamp) in pages.yml, deliberately
  // choosing the original news string if the truncated instants tie.
  const earliest=marketMicros<newsMicros?marker.marketAt:marker.newsAt
  if (!own(marker,'freshAt') || marker.freshAt!==earliest) throw fail('Wrong report carry freshness declaration')
  return Object.freeze({...c,marketAt:marker.marketAt,newsAt:marker.newsAt})
}

function checkActive(active,signal) {
  if (signal?.aborted || !active()) throw Error('Superseded request')
}
const maxCarryBytes={market:8*1024**2,news:2*1024**2,calendar:2*1024**2,report:4*1024**2}
export async function reportCarryBytes(response,key,signal,active) {
  const limit=maxCarryBytes[key]
  if (!limit) throw fail('Unknown report carry body')
  const stated=response.headers?.get('Content-Length')
  if (typeof stated==='string' && /^\d+$/.test(stated) && Number(stated)>limit)
    throw fail('Report carry body is too large')
  const reader=response.body?.getReader?.()
  if (!reader) {
    const bytes=new Uint8Array(await response.arrayBuffer())
    checkActive(active,signal)
    if (bytes.length>limit) throw fail('Report carry body is too large')
    return bytes
  }
  const chunks=[]
  let length=0
  try {
    while (true) {
      checkActive(active,signal)
      const {value,done}=await reader.read()
      checkActive(active,signal)
      if (done) break
      length+=value.byteLength
      if (length>limit) throw fail('Report carry body is too large')
      chunks.push(value)
    }
    const bytes=new Uint8Array(length)
    let cursor=0
    for (const chunk of chunks) {bytes.set(chunk,cursor);cursor+=chunk.length}
    return bytes
  } catch(error) {
    try { void reader.cancel().catch(()=>{}) } catch { /* preserve the original error */ }
    throw error
  } finally { reader.releaseLock() }
}

function checkResponseClock(built,date,required=false) {
  const bound=publicationLimit(date)
  if ((required && !Number.isFinite(originClock(date))) ||
      (Number.isFinite(bound) && compare(built,new Date(bound).toISOString())>0)) {
    throw Object.assign(fail('Report carry response clock disagrees'),{clockConflict:true})
  }
}

export function verifyReportCarryTransition(marker,carry,previous,confirmed) {
  // Ordinary successors keep the existing release/timing rules. A newly
  // claimed carry must never use a provisional release as its predecessor.
  if (!carry) {
    if (!previous?.reportCarry) return
    const order=compare(marker.built,previous.built)
    if (order===undefined || order<0) throw fail('Older carry receipt')
    if (order!==1 || !marker.files) throw fail('Report carry has not been superseded by a newer strong release')
    return
  }
  if (!confirmed) return
  if (confirmed.conflicting) throw fail('Report carry has conflicting confirmed predecessors')
  const order=compare(marker.built,confirmed.built)
  if (order===undefined || order<0) throw fail('Older carry receipt')
  if (order===0) {
    if (!confirmed.reportCarry) throw fail('A matching build cannot change to a carry receipt')
    if (!sameCarryMarker(marker,confirmed.carryMarker))
      throw fail('Report carry changed without a newer release')
  }
}

const receiptClocks=['built','marketAt','newsAt','freshAt','snapshot']
function sameCarryMarker(a,b) {
  return !!b && sameReceipt(a,b) && receiptClocks.every(key=>a[key]===b[key]) &&
    carries.every(key=>a.reportCarry[key]===b.reportCarry[key])
}
export function captureCarryMarker(marker) {
  // Keep exactly the validated receipt identity, not an arbitrary version
  // payload. Equal aggregate bytes alone do not bind the file boundaries.
  return Object.freeze({hash:marker.hash,reportHash:marker.reportHash,files:Object.freeze({...marker.files}),
    ...Object.fromEntries(receiptClocks.map(key=>[key,marker[key]])),
    reportCarry:Object.freeze({...marker.reportCarry})})
}
export function reportCarryDirectory(reportUrl,versionUrl) {
  // Only sibling paths from the app configuration, never a path from a
  // marker or an archived report. The reader still enforces same-origin.
  if (typeof versionUrl!=='string' || !versionUrl.endsWith('/version.json')) throw fail('No carry snapshot path')
  const dir=versionUrl.slice(0,-'version.json'.length)
  if (reportUrl!==dir+'report.json') throw fail('Different carry snapshot path')
  return dir
}

// This expensive path exists only for the explicit exceptional marker.
// Check the four exact byte strings, as the writer hashes them, and bracket
// the whole read. The result is a content-consistency receipt, not proof
// that the site deployed at a particular time or who authored a prior issue.
export async function verifyReportCarry({carry,marker,reportBytes,archive,read,digest,reportUrl,versionUrl,
  signal,active,publication,confirmed}) {
  try {
    checkActive(active,signal)
    if (!publication?.paired) throw Object.assign(fail('Report carry lacks paired time evidence'),{clockConflict:true})
    // The same already witnessed carry may be re-read with its original,
    // older predecessor. A different release has no such exemption.
    if (confirmed && compare(marker.built,confirmed.built)!==0) {
      const priorOrder=compare(carry.priorBuilt,confirmed.built)
      if (!(priorOrder>=0)) throw fail('Report carry claims an earlier confirmed publication')
      if (carry.reportHash!==confirmed.reportHash) throw fail(priorOrder===0 ?
        'Report carry contradicts an accepted prior build' : 'Report carry cannot prove a changed unseen prior issue')
    }
    if (!archive.reports.every(r=>compare(r.created,carry.priorBuilt)<=0)) throw fail('Carried issue is later than its prior build')
    const directory=reportCarryDirectory(reportUrl,versionUrl)
    const parts=await Promise.all(sourceFiles.map(key=>read.consume(directory+key+'.json',signal,async response=>{
      checkActive(active,signal)
      const bytes=await reportCarryBytes(response,key,signal,active)
      checkActive(active,signal)
      if (await digest(bytes)!==marker.files[key]) throw fail('Report carry source checksum mismatch')
      checkActive(active,signal)
      checkResponseClock(marker.built,response.headers?.get('Date'))
      const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
      return {bytes,data}
    })))
    checkActive(active,signal)
    const [market,news,calendar]=parts.map(x=>x.data)
    if (!admissibleSlices(market,news,calendar,{}) || !isTime(calendar?.checked) ||
        workflowReportMicros(market?.asOf)===undefined || workflowReportMicros(news?.checked)===undefined ||
        compare(market?.asOf,carry.marketAt)!==0 || compare(news?.checked,carry.newsAt)!==0)
      throw fail('Report carry sources disagree with the release')
    // Same fixed order as scripts/version.mjs, retaining whitespace and
    // original encodings. Never reconstruct the old report from its JSON.
    const inputs=[...parts.map(x=>x.bytes),reportBytes]
    const bytes=new Uint8Array(inputs.reduce((n,part)=>n+part.length,0))
    let cursor=0
    for (const part of inputs) {bytes.set(part,cursor);cursor+=part.length}
    if (await digest(bytes)!==marker.hash) throw fail('Report carry bundle checksum mismatch')
    checkActive(active,signal)
    await read.consume(versionUrl,signal,async response=>{
      const tail=await response.json()
      checkActive(active,signal)
      if (!parseReportCarry(tail) || !sameCarryMarker(marker,tail)) throw fail('Report carry changed during the read')
      checkResponseClock(marker.built,response.headers?.get('Date'),true)
    })
    checkActive(active,signal)
    return carry
  } catch(error) {
    if (signal?.aborted || !active()) throw error
    throw reportCarryError(error)
  }
}

function beijing(value) {
  const time=reportSourceClock(value)
  return time ? bj(time.millis,true)+(time.fraction?'.'+time.fraction:'')+' 北京时间' : '时刻未收录'
}

// Presentation only. Never feed this into the archive digest, the contents,
// source anchors, or the issue fingerprint.
export function reportCarryNotice(carry,issue,{retained=false}={}) {
  if (!carry) return
  const title=retained ? '保留上次核对的沿用原稿' : '日报沿用上次发布的原稿'
  const explanation=(retained?'上次核对的批次':'本批')+names[carry.blocked]+
    '截止晚于日报签发时刻，未生成新稿。行情与新闻'+(retained?'在该已核批次另有更新；本次日报未获新凭据。':'按本批更新。')
  const edition=issue ? '当前阅读 '+issue.day+' 期：原签发 '+beijing(issue.created)+
    '，原行情截止 '+beijing(issue.asOf)+'，原新闻截止 '+beijing(issue.newsAsOf)+'。' :
    '沿用的是整个旧日报存档，历史期别和来源未改。'
  const proof='尝试签发 '+beijing(carry.heldAt)+'；上次发布构建 '+beijing(carry.priorBuilt)+
    '（构建时间不是日报签发）。'+(retained?'该已核批次':'本批')+'行情 '+beijing(carry.marketAt)+'，新闻 '+beijing(carry.newsAt)+
    '；仅核对文件一致性，不作部署时间证明。'
  return {title,explanation,edition,proof}
}
