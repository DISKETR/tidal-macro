import {bj} from '../lib/events.ts'
import {bjTime} from './freshness.js'
import {stamp} from './closed.js'
import {sha256Bytes} from './version.js'
import {decodeReportRelease,reportRelease} from './evidence.js'

const second=1000,minute=60000,maxWait=30*24*60*minute
const lastDisplayable=Date.UTC(9999,11,31,15,59,59)
const retryKey='tidal-macro:public-store-retry-until'
const files=['market','news','calendar']
const isHash=value=>typeof value==='string' && /^[0-9a-f]{64}$/.test(value)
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
  return error?.inconsistent ? '发布内容未通过一致性核对。' : ''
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
  subtle=globalThis.crypto?.subtle,events=globalThis.window}={}) {
  const failures=new Map()
  const listeners=new Set()
  let until=0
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
    for (const listener of listeners) listener()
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
    if (started<until) throw limited(until)
    if (signal?.aborted) throw Error('Superseded request')
    const response=await request(url,{cache:'no-store',redirect:'error',mode:'same-origin',signal})
    if (response.status===429) {
      const now=clock()
      const attempt=(failures.get(url) || 0)+1
      failures.set(url,attempt)
      publish(Math.max(shared(now),retryTime(response.headers.get('Retry-After'),response.headers.get('Date'),now,attempt)))
      persist(until)
      throw limited(until)
    }
    if (!response.ok || response.redirected) throw Object.assign(Error('HTTP '+response.status),{status:response.status})
    if (signal?.aborted) throw Error('Superseded request')
    const data=await decode(response)
    if (signal?.aborted) throw Error('Superseded request')
    if (started>=until) failures.delete(url)
    return data
  }
  function read(url,signal,expectedHash) {
    return consume(url,signal,async response=>{
      if (expectedHash===undefined) return response.json()
      // Hash the decoded HTTP representation bytes, not JSON reserialization.
      // This detects stale or edited content even when every clock agrees.
      const bytes=new Uint8Array(await response.arrayBuffer())
      if (signal?.aborted) throw Error('Superseded request')
      if (await rawHash(bytes,subtle)!==expectedHash) throw inconsistent('Snapshot checksum mismatch')
      if (signal?.aborted) throw Error('Superseded request')
      return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    })
  }
  return Object.assign(read,{consume,subscribeRetry,getRetryUntil:()=>until})
}

function versionValid(meta) {
  return isHash(meta?.hash) && (!Object.hasOwn(meta,'reportHash') || isHash(meta.reportHash)) &&
    (!Object.hasOwn(meta,'files') || (meta.files && Object.keys(meta.files).length===files.length &&
      Number.isFinite(stamp(meta.built)) && isHash(meta.reportHash) &&
      files.every(key=>Object.hasOwn(meta.files,key) && isHash(meta.files[key])))) &&
    [meta.built,meta.marketAt,meta.newsAt].every(t=>t===undefined || Number.isFinite(stamp(t)))
}

// A higher observed build becomes the rollback floor. Corroborate it
// with this very marker's HTTP Date before allowing it to advance the floor.
// An omitted/unusable Date retains the original clock compatibility.
function readSnapshotVersion(read,url,signal) {
  if (!read.consume) return read(url,signal)
  return read.consume(url,signal,async response=>{
    const version=await response.json()
    if (!versionValid(version)) throw inconsistent('Invalid release')
    const serverDate=response.headers?.get('Date')
    const built=stamp(version.built)
    if (Number.isFinite(built)) {
      try {
        if (version.reportHash) reportRelease(version,serverDate)
        else if (built>fixedDate(serverDate)+2*minute) throw Error()
      } catch {
        throw inconsistent('Invalid snapshot publication clock')
      }
    }
    return version
  })
}

const sameTime=(value,actual)=>value===undefined || stamp(value)===stamp(actual)
const advances=(value,old)=>stamp(value)>=stamp(old)
const sameRelease=(a,b)=>a?.hash===b?.hash && a?.reportHash===b?.reportHash &&
  files.every(key=>a?.files?.[key]===b?.files?.[key])
const consistentTimes=(meta,market,news)=>sameTime(meta.marketAt,market.asOf) && sameTime(meta.newsAt,news.checked)
const older=(next,prior)=>Number.isFinite(stamp(prior?.built)) && !advances(next.built,prior.built)
function newer(next,prior) {
  const candidate=stamp(next.built),known=stamp(prior?.built)
  return Number.isFinite(candidate) && (!Number.isFinite(known) || candidate>known)
}
function requireActive(active,signal) {
  if (signal?.aborted || !active()) throw Error('Superseded request')
}

// Keep the last outcome across remounts alongside, not inside, the
// last verified archive. A newer failure must never redisplay an older
// recovery notice while the next request is pending.
export function createReportViewState(embedded) {
  let archive,notice='',failed=false
  return {
    get archive() {return archive},
    get failed() {return failed},
    view:()=>archive ? {...archive,notice} : notice
      ? {reports:embedded(),notice} : {loading:true,reports:[]},
    accept(value,message='') {
      archive=value
      notice=message
      failed=false
    },
    reject(message) {
      notice=message
      failed=true
    }
  }
}

// Report polling is separate from the three dashboard slices. Its own hash
// binds it to a released artifact without downloading the other slices.
export async function readPublishedReport({read,url,versionUrl,signal,active,previousRelease,validate}) {
  requireActive(active,signal)
  let release
  if (versionUrl) try {
    release=await read.consume(versionUrl,signal,async marker=>{
      try {
        const result=reportRelease(await marker.json(),marker.headers.get('Date'))
        if (previousRelease && (!result || older(result,previousRelease))) throw Error('Invalid report release')
        return result
      } catch(error) {
        if (signal?.aborted) throw error
        throw inconsistent(error.message)
      }
    })
  } catch(error) {
    if (error?.status===404) error.missingReceipt=true
    throw error
  }
  requireActive(active,signal)
  const archive=await read.consume(url,signal,async response=>{
    // Response receipt and decoding are separate. A missing hash cannot turn
    // an unverified versioned directory into a legacy report-only response.
    const bytes=await response.arrayBuffer()
    requireActive(active,signal)
    try {
      const {data,built}=await decodeReportRelease(bytes,release)
      requireActive(active,signal)
      return validate(data,built)
    } catch(error) {
      if (signal?.aborted || !active()) throw error
      if (error.message==='Unverified report publication') error.missingReceipt=true
      else error.inconsistent=true
      throw error
    }
  })
  requireActive(active,signal)
  return {archive,release}
}

// Do not commit three independent slices as they arrive. A matching release
// on both sides of a refresh guards against an in-flight Pages deployment.
// Non-Pages API mode has no release marker; still require a valid whole batch.
export async function readBatch({read,url,pages,previous,force,signal,active,onStableBuild}) {
  const get=(key,expectedHash)=>{
    requireActive(active,signal)
    const endpoint=url(key)
    return key==='version'?readSnapshotVersion(read,endpoint,signal):read(endpoint,signal,expectedHash)
  }
  let version=pages ? await get('version') : null
  requireActive(active,signal)
  if (pages) {
    if (!versionValid(version) || older(version,previous.version) ||
        (previous.version?.files && !version.files)) throw inconsistent('Invalid release')
    if (sameRelease(version,previous.version)) {
      if (!consistentTimes(version,previous.market,previous.news)) throw inconsistent('Mixed releases')
      // The exact same files can be republished. Keep the highest confirmed
      // build so a different, older release cannot replace them later.
      const advanced=newer(version,previous.version)
      if (!force) return advanced?{...previous,version}:previous
      // A manual verification can still fail later. These release bytes are
      // already known, so that failure must not forget the observed build.
      if (advanced) onStableBuild?.(version)
    }
  }
  const [market,news,calendar]=await Promise.all(files.map(key=>get(key,version?.files?.[key])))
  if (!Array.isArray(market?.series?.btc?.points) || !Array.isArray(news?.items) || !news.items.length ||
      !Array.isArray(calendar?.items) || !calendar.items.length ||
      !advances(market.asOf,previous.market.asOf) || !advances(news.checked,previous.news.checked) ||
      !advances(calendar.checked,previous.calendar.checked)) throw Error('Incomplete or older snapshot')
  if (pages) {
    const after=await get('version')
    requireActive(active,signal)
    if (!versionValid(after) || !sameRelease(after,version) ||
        ![version,after].every(meta=>consistentTimes(meta,market,news)))
      throw inconsistent('Mixed releases')
    if (newer(after,version)) version=after
  }
  return {market,news,calendar,version}
}

function snapshotContext(previous) {
  const {market,news,calendar,online}=previous
  return (online?'保留上次联网快照。':'使用页面内嵌快照。')+
    '行情批次 '+bjTime(market.asOf)+' · 消息 '+bjTime(news.checked)+' · 日历 '+bjTime(calendar.checked)+'（北京时间）'
}

export function snapshotMessage(error,previous) {
  return (rateMessage(error) || releaseMessage(error) || '服务暂不可用，')+snapshotContext(previous)
}

export function createSnapshotRefresh(React,read) {
  const RateNotice=createRateNotice(React,read)
  return function useSnapshotRefresh({pages,url,initial,commit,beginSync,setLocal,notify}) {
    const current=React.useRef({previous:initial,id:0})
    const [notice,setNotice]=React.useState('')
    async function refresh(manual=false) {
      const state=current.current
      if (state.busy && !manual) return
      if (location.protocol==='file:') {
        setLocal(true)
        if (manual) notify('这里显示本地快照。可在市场总览开启 BTC 与 ETH 联网报价。')
        return
      }
      const id=++state.id
      const sync=beginSync()
      const active=()=>state.id===id && sync.active()
      // A manual refresh cancels the previous generation, not the shared
      // startup clock. Keep the original 8s first-batch and 20s later limits.
      state.cancel?.()
      const controller=new AbortController()
      const cancel=()=>controller.abort()
      state.cancel=cancel
      sync.signal?.addEventListener('abort',cancel,{once:true})
      if (sync.signal?.aborted) cancel()
      const timer=sync.signal ? null : setTimeout(cancel,20000)
      let waitingForRate=false
      state.busy=true
      try {
        if (navigator.onLine===false) throw Error('Offline')
        const next=await readBatch({read,url,pages,signal:controller.signal,active,
          previous:state.previous,force:manual || state.failed,
          onStableBuild:version=>{ state.previous={...state.previous,version} }})
        if (!active() || controller.signal.aborted) return
        const previous=state.previous
        const updated=files.some(key=>previous[key]!==next[key])
        if (next!==previous) state.previous={...next,online:true}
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
        if (!active()) return
        waitingForRate=!!error?.retryAt
        state.failed=true
        setLocal(true)
        setNotice(error?.retryAt ? {retryAt:error.retryAt,text:snapshotContext(state.previous)}
          : snapshotMessage(error,state.previous))
        if (manual) notify(error?.retryAt?'服务限流（429），以页面提示的时间为准。':
          (releaseMessage(error) || '服务暂不可用。')+'继续显示已保存的快照。')
      } finally {
        sync.signal?.removeEventListener('abort',cancel)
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
