import {validDay} from './freshness.js'
import {globalInfo} from './globalMarkets.js'
import {archiveReleaseId} from './releaseStudyArchive.js'
import {ranges} from './state.js'
import {STOCK_CODES} from './stockDirectory.js'
import {sourceIsoUTC} from '../lib/sourceRecords.js'
import {evidenceMetrics,evidenceOK,evidencePairOK} from './trackingEvidence.js'
import {outcomes,mistakes} from './trackingRecap.js'

export const trackingKey='tidal-macro:tracking.v1'
const studyKey='macro-study.v1'
const maxLength=2_000_000
const lists=['watches','notes','judgments']
const empty=()=>({version:1,watches:[],notes:[],judgments:[]})
const isObject=value=>value!==null && typeof value==='object' && !Array.isArray(value)
const exact=(value,keys)=>isObject(value) && Object.keys(value).length===keys.length &&
  keys.every(key=>Object.hasOwn(value,key))
const endOfYear9999=Date.parse('9999-12-31T23:59:59.999+08:00')
const timestamp=ms=>Number.isSafeInteger(ms) && ms>=0 && ms<=endOfYear9999
const future=(ms,at)=>timestamp(ms) && ms%60000===0 && ms>at

// datetime-local has no offset. Never use the browser's local time zone.
export const trackingTime=ms=>timestamp(ms) ? new Date(ms+8*3600000).toISOString().slice(0,16) : ''
function parseMinute(value) {
  if (typeof value!=='string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return NaN
  const ms=Date.parse(value+':00+08:00')
  return trackingTime(ms)===value ? ms : NaN
}

export function trackingState(record,now=Date.now()) {
  const latest=record.reviews.at(-1)
  const nextAt=latest ? latest.nextAt : record.reviewAt
  return {nextAt,status:nextAt===null ? 'closed' : now>=nextAt ? 'due' : 'open'}
}

// References never contain text, query strings or URLs. A public destination
// must independently resolve its current calendar entry before navigating.
export function trackingSourceOK(source) {
  if (source===null) return true
  if (typeof source?.id!=='string') return false
  const {kind,id}=source
  if (kind==='market') return exact(source,['kind','id','days','deskDay']) &&
    !!globalInfo(id) && ranges.has(source.days) && (source.deskDay===null || validDay(source.deskDay))
  if (!exact(source,['kind','id'])) return false
  if (kind==='stock') return STOCK_CODES.includes(id)
  if (kind!=='release') return false
  const release=/^(?:auto|bea)-(pce|gdp)-(\d{4}-\d\d-\d\d)$/.exec(id)
  return !!release && validDay(release[2]) && archiveReleaseId(release[1],release[2])===id
}

const fields={
  target:['观察对象或主题',80],text:['笔记',1500],benchmark:['比较基准',160],
  evidence:['事前证据',1500],judgment:['原始判断',1500],invalidation:['失效条件',1500],
  conclusion:['复查结论',1500]
}
const details=['benchmark','evidence','judgment','invalidation']
function textIssue(row,keys) {
  for (const key of keys) {
    const [label,max]=fields[key]
    if (typeof row[key]!=='string' || !row[key].trim()) return '请填写'+label+'。'
    if (row[key].length>max) return label+'最多可填 '+max+' 个字符。'
  }
}

// The two extensions are optional on v1 records. Existing free-text
// conclusions never acquire a score or a market receipt on read.
const bounded=(text,max)=>typeof text==='string' && !!text.trim() && text.length<=max
function planOK(plan,now) {
  if (!exact(plan,['signal','metric','baseline','report'])) return false
  const {signal,metric,baseline,report}=plan
  return bounded(signal,1500) && (metric===null || evidenceMetrics.some(m=>m.id===metric)) &&
    (baseline===null || evidenceOK(baseline,metric,now)) &&
    (report===null || exact(report,['day','created','hash','title']) && validDay(report.day) &&
      typeof report.hash==='string' && /^[0-9a-f]{64}$/.test(report.hash) &&
      trackingTime(Date.parse(report.created)).slice(0,10)===report.day &&
      bounded(report.title,1500) && Date.parse(sourceIsoUTC(report.created))<=now)
}

function auditOK(audit,plan,dueAt,now) {
  if (now<dueAt || !exact(audit,['outcome','mistake','point','manual'])) return false
  const {outcome,mistake,point,manual}=audit
  if (typeof outcome!=='string' || !Object.hasOwn(outcomes,outcome) ||
      (outcome==='missed' ? typeof mistake!=='string' || !Object.hasOwn(mistakes,mistake) : mistake!==null)) return false
  if (point===null) return bounded(manual,1500) || (outcome==='unclear' && manual===null)
  return manual===null && evidenceOK(point,plan?.metric,now,dueAt) && evidencePairOK(plan?.baseline,point)
}

function reviewOK(review,previous,plan,dueAt) {
  const keys=['createdAt','result','conclusion','nextAt']
  if (isObject(review) && Object.hasOwn(review,'audit')) {
    if (!auditOK(review.audit,plan,dueAt,review.createdAt)) return false
    keys.push('audit')
  }
  return exact(review,keys) &&
    timestamp(review.createdAt) && review.createdAt>=previous && !textIssue(review,['conclusion']) &&
    (review.result==='closed' ? review.nextAt===null :
      review.result==='continue' && future(review.nextAt,review.createdAt))
}

const base=['id','createdAt','target','source']
const keys={watches:base,notes:[...base,'text'],judgments:[...base,...details,'reviewAt','reviews']}
const targetKey=target=>target.trim().toLowerCase()

function validData(data) {
  if (!exact(data,['version',...lists]) || data.version!==1) return false
  const ids=new Set(),watched=new Set()
  for (const list of lists) {
    if (!Array.isArray(data[list])) return false
    for (const row of data[list]) {
      const planned=list==='judgments' && isObject(row) && Object.hasOwn(row,'plan')
      if (!exact(row,planned ? [...keys[list],'plan'] : keys[list]) || typeof row.id!=='string' ||
          !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(row.id) ||
          ids.has(row.id) || !timestamp(row.createdAt) || !trackingSourceOK(row.source) ||
          textIssue(row,['target']) || row.target!==row.target.trim()) return false
      ids.add(row.id)
      if (list==='watches') {
        const key=targetKey(row.target)
        if (watched.has(key)) return false
        watched.add(key)
      }
      if (list==='notes' && textIssue(row,['text'])) return false
      if (list==='judgments') {
        if (textIssue(row,details) || !future(row.reviewAt,row.createdAt) || !Array.isArray(row.reviews)) return false
        if (planned && !planOK(row.plan,row.createdAt)) return false
        let previous=row.createdAt,dueAt=row.reviewAt
        for (const review of row.reviews) {
          if (previous===null || !reviewOK(review,previous,row.plan,dueAt)) return false
          previous=review.result==='closed' ? null : review.createdAt
          dueAt=review.nextAt
        }
      }
    }
  }
  return true
}

function freeze(value) {
  if (value && typeof value==='object') {
    for (const item of Object.values(value)) freeze(item)
    Object.freeze(value)
  }
  return value
}

// Only mutate an independently parsed, verified copy. Caller-supplied IDs,
// timestamps and original text in review actions can never replace a record.
function apply(data,action,now) {
  const {type,id,list}=action
  if (type==='delete') {
    if (action.confirmed!==true || !lists.includes(list)) return {error:'请确认要删除的记录。'}
    const index=data[list].findIndex(row=>row.id===id)
    if (index<0) return {error:'找不到要删除的记录。'}
    data[list].splice(index,1)
    return {id}
  }
  if (type==='review') {
    const row=data.judgments.find(row=>row.id===id)
    const dueAt=row && trackingState(row,now).nextAt
    if (dueAt==null) return {error:'判断不存在或已结案。'}
    const {result,conclusion}=action
    const error=textIssue(action,['conclusion'])
    if (error) return {error}
    if (!['continue','closed'].includes(result)) return {error:'请选择继续跟踪或结案。'}
    if (now<(row.reviews.at(-1) || row).createdAt) return {error:'复查不能早于记录时间，请检查设备时钟。'}
    // A pending transaction can cross the deadline after the form submits.
    // Keep old unclassified reviews readable, enforce the plan on new writes.
    if (row.plan && !Object.hasOwn(action,'audit')) {
      if (now>=dueAt) return {error:'已到复查时间，请补充到期自评。草稿已保留。'}
      if (result==='closed') return {error:'请在到期自评后结案，提前笔记可选继续跟踪。'}
    }
    const nextAt=result==='continue' ? parseMinute(action.nextAt) : null
    if (result==='continue' && !future(nextAt,now)) return {error:'下次复查时间须晚于当前北京时间。'}
    const review={createdAt:now,result,conclusion,nextAt}
    if (Object.hasOwn(action,'audit')) {
      if (!auditOK(action.audit,row.plan,dueAt,now))
        return {error:'请核对复查时间、到期证据与误判环节。'}
      review.audit=action.audit
    }
    row.reviews.push(review)
    return {id}
  }
  if (!['watch','note','judgment'].includes(type)) return {error:'不支持此操作。'}
  const required=type==='watch' ? [] : type==='note' ? ['text'] : details
  const error=textIssue(action,['target',...required])
  if (error) return {error}
  const source=action.source??null
  if (!trackingSourceOK(source)) return {error:'关联来源无效，请重新选择。'}
  const row={id:crypto.randomUUID(),createdAt:now,target:action.target.trim(),source}
  for (const key of required) row[key]=action[key]
  if (type==='watch') {
    if (data.watches.some(watch=>targetKey(watch.target)===targetKey(row.target))) return {error:'已在观察清单中。'}
    data.watches.unshift(row)
  } else if (type==='note') {
    data.notes.unshift(row)
  } else {
    row.reviewAt=parseMinute(action.reviewAt)
    if (!future(row.reviewAt,now)) return {error:'复查时间须晚于当前北京时间。'}
    if (Object.hasOwn(action,'plan')) {
      if (!planOK(action.plan,now)) return {error:'请核对观察信号、日报时间与事前行情。'}
      row.plan=action.plan
    }
    row.reviews=[]
    data.judgments.unshift(row)
  }
  return {id:row.id}
}

const blocked='浏览器无法读取本地记录，请检查存储权限。'
const damaged='本地跟踪记录损坏或版本不兼容，已停止写入，原数据未覆盖。'
const changed='记录已在其他页面更新，请核对后再试。'
const full='本地存储空间不足，未保存。请先释放空间。'
const local=()=>globalThis.localStorage
const failure=(error,snapshot)=>({ok:false,error,snapshot})
const unreadable=error=>freeze({...empty(),ok:false,error})

// One readwrite transaction owns both the comparison and the write. Opening
// and closing per operation also lets another tab clear or upgrade the DB.
async function transact(write,visit) {
  const factory=globalThis.indexedDB
  if (!write && factory.databases && !(await factory.databases()).some(db=>db.name===trackingKey))
    return visit(null)
  return new Promise((resolve,reject)=>{
    const open=factory.open(trackingKey,1)
    let cancelled=false,missing=false
    open.onblocked=()=>{
      cancelled=true
      reject(new DOMException('Blocked','InvalidStateError'))
    }
    open.onupgradeneeded=()=>{
      // A first read alone should leave no new database behind.
      if (cancelled || !write) {
        missing=!cancelled
        open.transaction.abort()
      } else open.result.createObjectStore('records')
    }
    open.onerror=event=>{
      event.preventDefault()
      if (missing && open.error.name==='AbortError') resolve(visit(null))
      else reject(open.error)
    }
    open.onsuccess=()=>{
      const db=open.result
      db.onversionchange=()=>db.close()
      try {
        if (cancelled) return
        const tx=db.transaction('records',write ? 'readwrite' : 'readonly')
        const store=tx.objectStore('records')
        const request=store.openCursor('current')
        let result
        tx.onabort=()=>reject(tx.error)
        tx.oncomplete=()=>resolve(result)
        request.onsuccess=()=>{
          try {
            const cursor=request.result
            // A stored null/undefined must never masquerade as a missing key.
            const raw=cursor ? (cursor.value??false) : null
            result=visit(raw,next=>{
              if (next===null) store.delete('current')
              else store.put(next,'current')
            })
          } catch (error) {
            tx.abort()
            reject(error)
          }
        }
      } catch (error) { reject(error) }
      finally { db.close() }
    }
  })
}

function storageError(error) {
  if (error?.name==='QuotaExceededError') return full
  if (error?.name==='VersionError' || error?.name==='NotFoundError') return damaged
  if (error?.name==='InvalidStateError') return '本地记录暂时不可用，请关闭其他页面后重试。'
  return blocked
}

export function createTrackingStore({transaction=transact,clock=Date.now,
  channel=()=>new BroadcastChannel(trackingKey)}={}) {
  // The view receives immutable records, never the serialized authorization
  // token. A stale confirmation cannot delete a later revision of a record.
  const originals=new WeakMap(),listeners=new Set()
  let updates
  function decode(raw) {
    try {
      if (raw!==null && (typeof raw!=='string' || raw.length>maxLength)) throw Error()
      const data=raw===null ? empty() : JSON.parse(raw)
      if (!validData(data)) throw Error()
      const snapshot=freeze({...data,ok:true,error:''})
      originals.set(snapshot,raw)
      return snapshot
    } catch { return unreadable(damaged) }
  }
  async function read() {
    try { return await transaction(false,decode) }
    catch (error) { return unreadable(storageError(error)) }
  }
  async function write(snapshot,action) {
    try {
      const result=await transaction(true,(raw,save)=>{
        const current=decode(raw)
        if (!current.ok) return failure(current.error,current)
        if (originals.get(snapshot)!==raw) return failure(changed,current)
        const data=raw===null ? empty() : JSON.parse(raw)
        const {id,error}=apply(data,action,clock())
        if (error) return failure(error,current)
        const next=lists.some(list=>data[list].length) ? JSON.stringify(data) : null
        if (next && next.length>maxLength) return failure(full,current)
        const after=decode(next)
        if (!after.ok) return failure('记录未通过校验，未保存。',current)
        save(next)
        return {ok:true,error:'',snapshot:after,id}
      })
      if (result.ok) {
        // Notify only after transaction completion. Never broadcast a record.
        try {
          const sender=updates || channel()
          sender.postMessage('changed')
          if (!updates) sender.close()
        } catch { /* On resume the view also rereads the database. */ }
      }
      return result
    } catch (error) {
      const message=storageError(error)
      return failure(message,originals.has(snapshot) ? snapshot : unreadable(message))
    }
  }
  function subscribe(listener) {
    listeners.add(listener)
    if (!updates) {
      try {
        updates=channel()
        updates.onmessage=async event=>{
          if (event.data!=='changed') return
          const next=await read()
          for (const notify of listeners) notify(next)
        }
      } catch { /* Storage transactions remain safe without notifications. */ }
    }
    return ()=>{
      listeners.delete(listener)
      if (!listeners.size) {
        updates?.close()
        updates=null
      }
    }
  }
  return {read,write,subscribe}
}

// The existing study page owns this key. No migration, editing or deletion.
export function readStudyNotes(storage=local) {
  let raw
  try { raw=storage().getItem(studyKey) }
  catch { return {ok:false,error:blocked,notes:[]} }
  if (raw===null) return {ok:true,error:'',notes:[]}
  try {
    if (typeof raw!=='string' || raw.length>maxLength) throw Error()
    const {notes}=JSON.parse(raw)
    if (!isObject(notes)) throw Error()
    const items=[]
    for (const target of Object.keys(notes).sort().reverse()) {
      const text=notes[target]
      if (typeof text!=='string' || !target.trim() || Object.hasOwn(Object.prototype,target)) throw Error()
      if (text.trim()) items.push({target,text})
    }
    return {ok:true,error:'',notes:items}
  } catch { return {ok:false,error:'学习笔记格式异常，原数据未修改。',notes:[]} }
}
