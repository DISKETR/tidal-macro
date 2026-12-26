import {bj} from '../lib/events.ts'
import {readableReportShape} from '../lib/reportShape.js'
import {bjTime} from './freshness.js'
import {stamp} from './closed.js'
import {compareReportClocks,reportSourceClock} from './reportClock.js'
import {captureCarryMarker,declaresReportCarry,parseReportCarry,reportCarryBytes,reportCarryDirectory,reportCarryError,
  verifyReportCarry,verifyReportCarryTransition} from './reportCarry.js'
import {sha256Bytes} from './version.js'
import {publicationLimit,planPublication} from './publicationClock.js'
import {admissibleSlices,composeSnapshotReceipt,isHash,observeStableReceipt,receiptMatchesInputs,
  requiresFileReceipts,sameReceipt,snapshotReceipt,sourceFiles as files,validSnapshotMarker} from './snapshotPublication.js'

const second=1000,minute=60000,maxWait=30*24*60*minute
const lastDisplayable=Date.UTC(9999,11,31,15,59,59)
const retryKey='tidal-macro:public-store-retry-until'
const usableDeadline=(at,now)=>Number.isSafeInteger(at) && at>now && at<=Math.min(now+maxWait,lastDisplayable)
const fixedDate=value=>{
  const time=Date.parse(value)
  return Number.isFinite(time) && new Date(time).toUTCString()===value ? time : NaN
}

// RFC 9110 §5.6.7: accept all three HTTP-date forms, including the obsolete
// forms. Reject the unrelated strings permitted by a loose Date.parse.
function httpDate(value,now) {
  const fixed=fixedDate(value)
  if (Number.isFinite(fixed)) return fixed
  if (typeof value!=='string') return NaN
  const old=/^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday), (\d\d)-([A-Za-z]{3})-(\d\d) (\d\d:\d\d:\d\d) GMT$/.exec(value)
  if (old) {
    const [,weekday,day,month,shortYear,time]=old
    const bound=new Date(now)
    bound.setUTCFullYear(bound.getUTCFullYear()+50)
    const year=Math.floor(bound.getUTCFullYear()/100)*100+Number(shortYear)
    const body=y=>weekday.slice(0,3)+', '+day+' '+month+' '+y+' '+time+' GMT'
    return fixedDate(body(Date.parse(body(year))>bound.getTime()?year-100:year))
  }
  const ascii=/^([A-Za-z]{3}) ([A-Za-z]{3}) ( \d|\d\d) (\d\d:\d\d:\d\d) (\d{4})$/.exec(value)
  return ascii ? fixedDate(ascii[1]+', '+ascii[3].trim().padStart(2,'0')+' '+ascii[2]+' '+ascii[5]+' '+ascii[4]+' GMT') : NaN
}

// HTTP Retry-After can be delay-seconds or an HTTP-date. Prefer the server's
// Date when comparing the latter, so a skewed client does not retry early.
export function retryTime(header,serverDate,now,attempt) {
  const fallback=now+Math.min(15,2**Math.min(attempt,4))*minute
  const value=typeof header==='string' && header.trim()
  if (!value) return fallback
  let at
  if (/^\d+$/.test(value)) at=now+Number(value)*second
  else {
    const server=httpDate(serverDate,now)
    at=now+httpDate(value,Number.isFinite(server)?server:now)-(Number.isFinite(server)?server:now)
  }
  return usableDeadline(at,now) ? Math.max(fallback,at) : fallback
}

function limited(until) {
  const error=new Error('HTTP 429')
  error.retryAt=until
  return error
}

export function rateMessage(error) {
  // A display rounded down to the second would advertise an early retry.
  return error?.retryAt ? '服务限流（429），最早可于 '+bj(Math.ceil(error.retryAt/second)*second,true)+' 北京时间重试。' : ''
}

// Subscribe just the time label in the alert, not the chart or retained issue.
export function createRateNotice(React,read) {
  function Deadline({retryAt}) {
    const latest=React.useSyncExternalStore(read.subscribeRetry,read.getRetryUntil)
    return rateMessage({retryAt:Math.max(retryAt,latest)})
  }
  return function RateNotice({notice}) {
    if (typeof notice==='string') return notice
    return React.createElement(React.Fragment,null,React.createElement(Deadline,{retryAt:notice.retryAt}),notice.text)
  }
}

function inconsistent(message) {
  return Object.assign(new Error(message),{inconsistent:true})
}

export function releaseMessage(error) {
  return error?.missingStrongReceipt?'尚未取得含逐文件摘要的发布标记。':error?.inconsistent?'发布内容未通过一致性核对。':''
}

async function rawHash(bytes,subtle) {
  if (typeof subtle?.digest==='function') {
    try {
      const digest=await subtle.digest('SHA-256',bytes)
      return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
    } catch { /* Some contexts disable Web Crypto. The same SHA-256 still applies. */ }
  }
  return sha256Bytes(bytes)
}

// One cooldown per public store, independent of OKX. The only shared value
// is a short-lived deadline, never a quote, a report, or a page URL.
export function createReader({clock=Date.now,request=(...args)=>globalThis.fetch(...args),storage=()=>globalThis.localStorage,
  subtle=globalThis.crypto?.subtle,events=globalThis.window,
  elapsed=clock===Date.now && globalThis.performance?.now?()=>performance.now():clock}={}) {
  const failures=new Map()
  const listeners=new Set()
  let until=0,elapsedUntil=0,seenStrong=false
  function parseDeadline(value,now) {
    const other=typeof value==='string' && /^\d{1,15}$/.test(value) ? Number(value) : NaN
    return usableDeadline(other,now)?other:0
  }
  function shared(now) {
    try {
      const local=storage(),value=local?.getItem(retryKey)
      const other=parseDeadline(value,now)
      if (other) return other
      if (value!=null) local.removeItem(retryKey)
    } catch { /* Private browsing: continue with this document's cooldown. */ }
    return 0
  }
  function publish(next) {
    if (next<=until) return
    until=next
    const duration=Math.max(0,next-clock())
    elapsedUntil=Math.max(elapsedUntil,elapsed()+duration)
    for (const listener of listeners) listener()
  }
  function activeDeadline(now) {
    const remaining=elapsedUntil-elapsed()
    return remaining>0?Math.max(until,now+remaining):0
  }
  function persist(deadline) {
    try { storage()?.setItem(retryKey,String(deadline)) }
    catch { /* No persistent storage needed. */ }
  }
  function onStorage(event) {
    if (event.key!==retryKey) return
    const now=clock(),stored=shared(now)
    publish(Math.max(stored,parseDeadline(event.newValue,now)))
    // Two tabs may have written from different in-flight responses. Repair
    // a shorter last write while the longer deadline is still known here.
    if (usableDeadline(until,now) && stored<until) persist(until)
  }
  function subscribeRetry(listener) {
    listeners.add(listener)
    if (listeners.size===1) {
      events?.addEventListener('storage',onStorage)
      publish(shared(clock()))
    }
    return ()=>{
      listeners.delete(listener)
      if (!listeners.size) events?.removeEventListener('storage',onStorage)
    }
  }
  async function consume(url,signal,decode) {
    const started=clock()
    publish(shared(started))
    const deadline=activeDeadline(started)
    if (deadline) throw limited(deadline)
    const generation=until
    if (signal?.aborted) throw Error('Superseded request')
    const response=await request(url,{cache:'no-store',redirect:'error',mode:'same-origin',signal})
    if (response.status===429) {
      const now=clock()
      const attempt=(failures.get(url) || 0)+1
      failures.set(url,attempt)
      publish(Math.max(shared(now),retryTime(response.headers.get('Retry-After'),response.headers.get('Date'),now,attempt)))
      persist(until)
      throw limited(activeDeadline(now) || until)
    }
    if (!response.ok || response.redirected) throw Object.assign(Error('HTTP '+response.status),{status:response.status})
    if (signal?.aborted) throw Error('Superseded request')
    const data=await decode(response)
    if (signal?.aborted) throw Error('Superseded request')
    if (generation===until) failures.delete(url)
    return data
  }
  async function decode(response,signal,expectedHash) {
    if (expectedHash===undefined) return response.json()
    const bytes=new Uint8Array(await response.arrayBuffer())
    if (signal?.aborted) throw Error('Superseded request')
    if (await rawHash(bytes,subtle)!==expectedHash) throw inconsistent('Snapshot checksum mismatch')
    if (signal?.aborted) throw Error('Superseded request')
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
  }
  function read(url,signal,expectedHash) {
    return consume(url,signal,response=>decode(response,signal,expectedHash))
  }
  const readBody=(url,signal,expectedHash)=>consume(url,signal,async response=>{
    const date=response.headers?.get('Date')
    return {data:await decode(response,signal,expectedHash),date}
  })
  return Object.assign(read,{consume,readBody,subscribeRetry,getRetryUntil:()=>until,
    sawStrongMarker:()=>seenStrong, noteStrongMarker:()=>{seenStrong=true},bytesDigest:bytes=>rawHash(bytes,subtle)})
}

function inconsistentError(error) {
  error.inconsistent=true
  return error
}

async function readSnapshotVersion(read,url,signal) {
  if (!read.consume) return snapshotReceipt(await read(url,signal),undefined)
  return read.consume(url,signal,async response=>{
    // A network interruption can reject the body after headers arrived.
    // Keep parse failures and all receipt validation outside the retry path.
    if (response.bodyUsed || response.body?.locked) throw inconsistent('Unreadable release')
    let meta
    try {meta=await response.json()}
    catch(error) {
      if (signal?.aborted || error?.name==='TypeError' || error?.name==='NetworkError') throw error
      throw inconsistentError(error)
    }
    try {return snapshotReceipt(meta,response.headers?.get('Date'))}
    catch(error) {throw inconsistentError(error)}
  })
}

const earlier=(next,prior)=>Number.isFinite(stamp(prior)) &&
  (!Number.isFinite(stamp(next)) || stamp(next)<stamp(prior))

function requireActive(active,signal) {
  if (signal?.aborted || !active()) throw Error('Superseded request')
}

// Keep the last outcome across remounts alongside, not inside, the
// last verified archive. A newer failure must never redisplay an older
// recovery notice while the next request is pending.
export function createReportViewState(embedded) {
  let archive,notice='',failed=false,clock
  return {
    get archive() {return archive},
    get failed() {return failed},
    get publicationClock() {return clock},
    view:()=>archive ? {...archive,notice,...(failed && archive.release?.reportCarry ? {carryRetained:true} : {})} : notice
      ? {reports:embedded(),notice} : {loading:true,reports:[]},
    accept(value,message='',publication) {
      archive=value
      clock=publication?.clock || clock
      notice=message
      failed=false
    },
    reject(message) {
      notice=message
      failed=true
    }
  }
}

// Date.parse truncates fractional precision to milliseconds. Keep the final
// microseconds (the release-artifact verifier accepts up to six digits) when
// comparing the archive's own clocks, including explicit UTC offsets.
const reportMicros=(millis,fraction='')=>BigInt(millis)*1000n+BigInt(fraction.slice(3,6).padEnd(3,'0'))
const reportInstant=value=>{
  if (typeof value!=='string') return
  const iso=/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.(\d{1,6}))?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value)
  if (!iso) return
  const millis=stamp(value)
  if (Number.isFinite(millis)) return reportMicros(millis,iso[1])
}
const pastReportLimit=(time,header)=>{
  const limit=publicationLimit(header)
  return Number.isFinite(limit) && time>BigInt(limit)*1000n
}
const reportClockConflict=message=>Object.assign(inconsistent(message),{clockConflict:true})
function requireReportCutoff(value,issued,source) {
  // Keep the source timestamp format (including minute precision), but do
  // not lose a sub-millisecond or even sub-microsecond cutoff after issue.
  const parsed=reportSourceClock(value)
  if (!parsed) throw reportClockConflict('Invalid report '+source+' clock')
  const {millis,fraction}=parsed
  const cutoff=reportMicros(millis,fraction)
  if (cutoff>issued || (cutoff===issued && /[1-9]/.test(fraction.slice(6))))
    throw reportClockConflict('Report '+source+' clock is later than its issue')
}

// Report polling is separate from the three dashboard slices. Its own hash
// normally binds it to a released artifact without downloading the other
// slices. Only a claimed carry opens the full consistency bracket.
export async function readPublishedReport({read,url,versionUrl,signal,active,previousRelease,publicationClock}) {
  requireActive(active,signal)
  let release,markerDate,builtInstant,carry,carryMarker,carryReport
  // Report identity has a separate, exact floor. Generic publication
  // clocks may hold tentative, correctable observations in milliseconds.
  const confirmed=publicationClock?.confirmedReport || (previousRelease?.reportCarry ? previousRelease : undefined)
  if (versionUrl) {
    try {
      await read.consume(versionUrl,signal,async response=>{
        const marker=await response.json()
        if (declaresReportCarry(marker)) {
          carry=parseReportCarry(marker)
          reportCarryDirectory(url,versionUrl)
          carryMarker=marker
        }
        if (!validSnapshotMarker(marker)) throw inconsistent('Invalid report release')
        markerDate=response.headers?.get('Date')
        if (!Object.hasOwn(marker,'reportHash')) {
          if (previousRelease?.reportHash) throw Object.assign(inconsistent('Report receipt disappeared'),{missingReceipt:true})
          return
        }
        builtInstant=reportInstant(marker.built)
        if (builtInstant===undefined || pastReportLimit(builtInstant,markerDate))
          throw reportClockConflict('Invalid report publication clock')
        verifyReportCarryTransition(marker,carry,previousRelease,confirmed)
        release={built:marker.built,reportHash:marker.reportHash}
        if (!carry && !publicationClock && previousRelease && earlier(release.built,previousRelease.built))
          throw inconsistent('Older report release')
      })
    } catch(error) {
      if (error?.status===404) error.missingReceipt=true
      throw carry && !signal?.aborted && active() ? reportCarryError(error) : error
    }
  }
  requireActive(active,signal)
  let publication
  const digest=bytes=>read.bytesDigest?.(bytes) || rawHash(bytes,globalThis.crypto?.subtle)
  const archive=await read.consume(url,signal,async response=>{
    const bytes=carry ? await reportCarryBytes(response,'report',signal,active) : new Uint8Array(await response.arrayBuffer())
    requireActive(active,signal)
    try {
      if (release && await digest(bytes)!==release.reportHash)
        throw Error('Report snapshot checksum mismatch')
      requireActive(active,signal)
      const data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
      // A date-only reader cannot reinterpret a multi-edition index or treat
      // metadata from it as a legacy issue. Never overwrite the old visible
      // edition when the directory is not one we can safely represent.
      if (data && ['revisions','recovered','editions','corrections'].some(k=>Object.hasOwn(data,k)))
        throw Object.assign(Error('Unsupported report index'),{unsupportedReportIndex:true})
      if (!Array.isArray(data?.reports) || !data.reports.length ||
          new Set(data.reports.map(r=>r?.day)).size!==data.reports.length ||
          !data.reports.every(r=>typeof r?.day==='string' && /^\d{4}-\d\d-\d\d$/.test(r.day) &&
                                   readableReportShape(r)))
        throw Error('Unreadable daily reports')
      if (release) {
        if (pastReportLimit(builtInstant,response.headers?.get('Date')))
          throw reportClockConflict('Report body clock disagrees')
        for (const {created,day,asOf,newsAsOf} of data.reports) {
          const issued=reportInstant(created)
          if (issued===undefined) throw reportClockConflict('Invalid report issue clock')
          if (issued>builtInstant) throw reportClockConflict('Report issue clock is later than its build')
          if (bj(created).slice(0,10)!==day) throw reportClockConflict('Report issue day disagrees with its Beijing date')
          requireReportCutoff(asOf,issued,'market')
          requireReportCutoff(newsAsOf,issued,'news')
        }
        publication=planPublication(publicationClock,release.built,markerDate,
          {otherDate:response.headers?.get('Date'),identity:release.reportHash})
        if (publicationClock?.hard!==undefined && previousRelease && previousRelease.reportHash!==release.reportHash &&
            !publication.paired) throw Object.assign(Error('Replacement report lacks paired time evidence'),{clockConflict:true})
        if (!carry && previousRelease?.reportCarry && !publication.paired)
          throw reportCarryError(Object.assign(Error('Successor report lacks paired time evidence'),{clockConflict:true}))
        if (carry) carryReport=bytes
      }
      return {reports:data.reports}
    } catch(error) {
      if (signal?.aborted || !active()) throw error
      throw inconsistentError(error)
    }
  }).catch(error=>{
    if (carry && !signal?.aborted && active()) throw reportCarryError(error)
    throw error
  })
  requireActive(active,signal)
  if (carry) {
    await verifyReportCarry({carry,marker:carryMarker,reportBytes:carryReport,archive,read,digest,
      reportUrl:url,versionUrl,signal,active,publication,confirmed})
    requireActive(active,signal)
    release={...release,reportCarry:carry,carryReceiptHash:carryMarker.hash}
    Object.defineProperty(release,'carryMarker',{value:captureCarryMarker(carryMarker)})
  }
  if (publication?.clock) {
    let witness=confirmed
    if (publication.paired) {
      // The report hash and both Dates bind the report identity, even in
      // a legacy release without receipts for the other three files.
      const order=confirmed ? compareReportClocks(release.built,confirmed.built) : 1
      if (order===1) witness=Object.freeze({...release,...(carry ? {carryMarker:release.carryMarker} : {})})
      else if (order===0 && release.reportHash!==confirmed.reportHash)
        witness=Object.freeze({...confirmed,conflicting:true})
    }
    if (witness) Object.defineProperty(publication.clock,'confirmedReport',{value:witness})
  }
  return Object.defineProperty({archive,release},'publication',{value:publication})
}

// First and last markers both bound the same three received byte strings.
// Already witnessing a valid strong marker freezes protocol within this
// document even when this particular body is stale or a tail changes.
export async function readBatch({read,url,pages,previous,force,signal,active,onStableBuild,
  strict=false,location=globalThis.location,guard}) {
  const mandatory=pages && requiresFileReceipts(location,strict)
  const strongSeen=()=>mandatory || guard?.strong || read.sawStrongMarker?.() || previous.version?.files
  async function marker() {
    requireActive(active,signal)
    const receipt=await readSnapshotVersion(read,url('version'),signal)
    requireActive(active,signal)
    if (receipt.verified) {
      if (guard) guard.strong=true
      read.noteStrongMarker?.()
    } else if (strongSeen()) {
      throw Object.assign(inconsistent('Invalid release: file receipts required'),{missingStrongReceipt:true})
    }
    const floor=previous.clock?.hard ??
      (!Number.isFinite(receipt.served)?previous.clock?.pending?.time:undefined)
    if ((Number.isFinite(floor) && (!Number.isFinite(stamp(receipt.meta.built)) || stamp(receipt.meta.built)<floor)) ||
        (!previous.clock && previous.version && earlier(receipt.meta.built,previous.version.built)))
      throw inconsistent('Invalid release: older build')
    return receipt
  }
  const first=pages?await marker():null
  requireActive(active,signal)
  let recoveringStableClock
  if (first && sameReceipt(first.meta,previous.version)) {
    if (!receiptMatchesInputs(first.meta,previous.market,previous.news)) throw inconsistent('Mixed releases')
    let stable
    try {
      stable=observeStableReceipt(first,previous)
    } catch(error) {
      // A head alone cannot undo its own earlier provisional evidence. Only a
      // forced retry may seek a new pair for this same verified release, and
      // only when the conflict belongs to its sole, uncorroborated witness.
      const clock=previous.clock,pending=clock?.pending,one=clock?.singleReceipt
      const atHard=stamp(first.meta.built)===clock?.hard
      // An inherited pair only follows the same receipt. At its exact hard
      // time a differently branded, single-Date body cannot replace it.
      if (force!==true || !first.verified || !Number.isFinite(first.served) || typeof read.readBody!=='function' ||
          error.clockConflict!==true || error.message!=='Older report publication' ||
          !Number.isFinite(clock?.hard) || !Number.isFinite(clock.pairCap) || clock.secondary!==undefined ||
          (atHard && (previous.paired!==true ||
            compareReportClocks(first.meta.built,new Date(clock.hard).toISOString())!==0)) ||
          !Number.isFinite(pending?.time) || pending.previous!==undefined || one?.time!==pending.time ||
          !Number.isFinite(one.cap) || one.cap!==clock.singleCap || typeof one.identity!=='string' ||
          one.time!==stamp(previous.version.built) || clock.receipt?.time!==one.time ||
          clock.receipt.identity!==one.identity || clock.receipt.attested!==true)
        throw inconsistentError(error)
      recoveringStableClock=error
    }
    if (stable) {
      const advanced=Number.isFinite(stamp(stable.version.built)) &&
        (!Number.isFinite(stamp(previous.version?.built)) || stamp(stable.version.built)>stamp(previous.version.built))
      if (!force) return advanced?withPublication({...previous,version:stable.version},stable):previous
      if (advanced) onStableBuild?.(stable.version,stable)
    }
  }
  const payload=await Promise.all(files.map(key=>{
    requireActive(active,signal)
    const hash=first?.meta.files?.[key]
    return read.readBody?read.readBody(url(key),signal,hash):Promise.resolve(read(url(key),signal,hash)).then(data=>({data}))
  }))
  requireActive(active,signal)
  const [market,news,calendar]=payload.map(v=>v.data)
  if (!admissibleSlices(market,news,calendar,previous)) throw inconsistent('Incomplete or older snapshot')
  if (!first) return {market,news,calendar,version:null}
  const after=await marker()
  requireActive(active,signal)
  if (![first,after].every(receipt=>receiptMatchesInputs(receipt.meta,market,news))) throw inconsistent('Mixed releases')
  let accepted
  try {
    accepted=composeSnapshotReceipt(first,after,previous)
    if (recoveringStableClock && (!accepted.paired || compareReportClocks(first.meta.built,after.meta.built)!==0))
      throw recoveringStableClock
    // An actual response held before the later, identical publication can
    // attest the first marker, never lend its timestamp to a future retag.
    if (payload.some(x=>stamp(accepted.version.built)>publicationLimit(x.date))) {
      if (recoveringStableClock || payload.some(x=>stamp(first.meta.built)>publicationLimit(x.date)))
        throw Error('Snapshot body clock disagrees')
      accepted=observeStableReceipt(first,previous)
      accepted.paired=false
    }
  } catch(error) { throw inconsistentError(error) }
  return withPublication({market,news,calendar,version:accepted.version},accepted)
}

function withPublication(result,proof) {
  // Read only by the refresh session when carrying rollback evidence forward.
  // Keep the public three bodies and marker as the original data interface.
  return Object.defineProperties(result,{
    clock:{value:proof.clock},paired:{value:proof.paired}
  })
}

function snapshotContext(previous) {
  const {market,news,calendar,online}=previous
  return (online?'保留上次联网快照。':'使用页面内嵌快照。')+
    '行情批次 '+bjTime(market.asOf)+' · 消息 '+bjTime(news.checked)+' · 日历 '+bjTime(calendar.checked)+'（北京时间）'
}

export function snapshotMessage(error,previous) {
  return (rateMessage(error) || releaseMessage(error) || '服务暂不可用，')+snapshotContext(previous)
}

// Only a lost connection or the shared startup deadline can interrupt the
// initial signal this way. A normal completion also aborts that signal.
export const startupInterrupted=Symbol('startup interrupted')
const startupDelays=[1500,4000]
const available=()=>!document.hidden && navigator.onLine!==false

function waitForRecovery(delay,lifetime,run) {
  const watch=new AbortController()
  const options={signal:watch.signal}
  let timer
  function stop() {
    clearTimeout(timer)
    watch.abort()
  }
  function arm() {
    clearTimeout(timer)
    if (!available()) return
    timer=setTimeout(()=>{
      if (!available() || watch.signal.aborted) return
      stop()
      run()
    },delay)
  }
  lifetime.addEventListener('abort',stop,options)
  document.addEventListener('visibilitychange',arm,options)
  window.addEventListener('online',arm,options)
  window.addEventListener('offline',arm,options)
  arm()
  return stop
}

// Release the busy slot on deadline even when an old fetch or digest
// finishes late. readBatch independently checks both signal and generation.
function interruptible(batch,signal) {
  return Promise.race([batch,new Promise((_,reject)=>{
    const aborted=()=>reject(signal.reason)
    if (signal.aborted) aborted()
    else signal.addEventListener('abort',aborted,{once:true})
  })])
}

export function createSnapshotRefresh(React,read) {
  const RateNotice=createRateNotice(React,read)
  return function useSnapshotRefresh({pages,url,initial,commit,beginSync,setLocal,notify,strict=false}) {
    const current=React.useRef({previous:initial,id:0})
    const [notice,setNotice]=React.useState('')
    async function refresh(manual=false,attempt=0) {
      const state=current.current
      if ((state.busy || state.waiting) && !manual) return
      state.waiting?.()
      state.waiting=undefined
      if (location.protocol==='file:') {
        setLocal(true)
        if (manual) notify('这里显示本地快照。可在市场总览开启 BTC 与 ETH 联网报价。')
        return
      }
      const id=++state.id
      const sync=beginSync()
      const active=()=>state.id===id && sync.active()
      const startup=!manual && (id===1 || attempt>0) && pages && sync.lifetime && requiresFileReceipts(location)
      function retry() {
        if (!startup || attempt>=startupDelays.length || sync.lifetime.aborted) return
        state.waiting=waitForRecovery(startupDelays[attempt],sync.lifetime,()=>{
          if (state.id!==id || sync.lifetime.aborted) return
          state.waiting=undefined
          refresh(false,attempt+1)
        })
      }
      // A manual refresh cancels the previous generation, not the shared
      // startup clock. Keep the original 8s first-batch and 20s later limits.
      state.cancel?.()
      const controller=new AbortController()
      const cancel=()=>controller.abort()
      let interrupted=false
      const interrupt=()=>{interrupted=true;cancel()}
      const onStartupEnd=()=>sync.signal.reason===startupInterrupted ? interrupt() : cancel()
      state.cancel=cancel
      sync.signal?.addEventListener('abort',onStartupEnd,{once:true})
      if (sync.signal?.aborted) onStartupEnd()
      if (startup) {
        const options={signal:controller.signal}
        sync.lifetime.addEventListener('abort',cancel,options)
        if (attempt) {
          window.addEventListener('offline',interrupt,options)
          document.addEventListener('visibilitychange',()=>{if (document.hidden) interrupt()},options)
        }
      }
      const timer=sync.signal ? null : setTimeout(interrupt,20000)
      let waitingForRate=false
      state.busy=true
      try {
        if (navigator.onLine===false) throw Error('Offline')
        const batch=readBatch({read,url,pages,signal:controller.signal,active,
          previous:state.previous,force:manual || state.failed,strict,
          onStableBuild:(version,proved)=>{ state.previous={...state.previous,...proved,version} }})
        const next=await (startup?interruptible(batch,controller.signal):batch)
        if (!active() || controller.signal.aborted) return
        const previous=state.previous
        const updated=files.some(key=>previous[key]!==next[key])
        if (next!==previous) state.previous={...next,online:true,clock:next.clock,paired:next.paired}
        if (updated) commit(next)
        const resume=updated || manual || state.failed || sync.generation!==state.generation
        state.generation=sync.generation
        state.failed=false
        const legacy=pages && !next.version?.files
        setNotice(legacy?'此发布版本不含逐文件校验，无法确认行情、新闻与日历属于同一批次。':'')
        if (resume) setLocal(false)
        if (manual) {
          notify(legacy?'已读取快照；旧版发布不能确认逐文件一致。':'已读取最新可用快照，时间以每条观测为准。')
          window.dispatchEvent(new Event('tidal:read-report'))
        }
      } catch(error) {
        if (startup && (state.id!==id || sync.lifetime.aborted)) return
        if (startup && interrupted) {
          state.failed=true
          retry()
          return
        }
        if (!active()) return
        waitingForRate=!!error?.retryAt
        state.failed=true
        setLocal(true)
        setNotice(error?.retryAt ? {retryAt:error.retryAt,text:snapshotContext(state.previous)}
          : snapshotMessage(error,state.previous))
        if (startup && !waitingForRate && !error?.inconsistent &&
            (navigator.onLine===false || error?.name==='TypeError' || error?.name==='NetworkError' ||
              error?.status===408 || error?.status>=500 && error.status<600)) retry()
        if (manual) notify(error?.retryAt?'服务限流（429），以页面提示的时间为准。':
          (releaseMessage(error) || '服务暂不可用。')+'继续显示已保存的快照。')
      } finally {
        sync.signal?.removeEventListener('abort',onStartupEnd)
        // An in-flight sibling can still report a longer cooldown. It keeps
        // the original deadline, cannot update this generation, and is never
        // left pending indefinitely when the first slice has already failed.
        if (!waitingForRate || sync.signal) {
          clearTimeout(timer)
          cancel()
        }
        if (state.id===id) {
          state.cancel=undefined
          state.busy=false
        }
      }
    }
    return {refresh,notice:typeof notice==='string'?notice:React.createElement(RateNotice,{notice})}
  }
}
