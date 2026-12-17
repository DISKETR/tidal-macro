import {isStudyAnchor,studyPath,studyReturnView} from './studyPlan.js'

// Public links describe the data. Only the current browser history entry
// remembers transient controls, the exact invoking element and its position.
// Do not capture form contents, replay notes or a history stack in the URL.
const docId=globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2)
let sequence=0
const entryId=()=>docId+':'+(++sequence)
function storedEntry() {
  const id=history.state?.tidalEntry
  return typeof id==='string' && id.length ? id : null
}
let softEntry, observed, returning
const dialogs=new Set()

// Safari has no dependency on Navigation API. Each browser history entry
// is marked once; changes to the URL or controls by replaceState keep it.
export function visitIdentity() {
  return storedEntry() || (softEntry?.hash===location.hash ? softEntry.id : null)
}

export function saveVisit(fields,url) {
  const entry=visitIdentity() || entryId()
  try {
    history.replaceState({...history.state,...fields,tidalEntry:entry},'',url ?? location.href)
    return true
  } catch {
    // Offline files can deny history writes. Do not share local fallbacks
    // with a different visited entry.
    return false
  }
}

let nativeFragment
export const writingNativeFragment=()=>nativeFragment!==undefined && nativeFragment===location.hash

// Observe only the opt-in operation, not any subsequent metadata replace.
function reportPush(change,url,stillWanted) {
  if (!stillWanted()) return {owned:false,threw:false}
  const navigation=globalThis.window?.navigation
  let first,reentered=false,threw=false
  const observe=navigation && (event=>{
    if (event.navigationType!=='push' || !event.destination?.sameDocument) return
    if (first) reentered=true
    else first=event
  })
  navigation?.addEventListener('navigate',observe,true)
  try { change() }
  catch { threw=true }
  finally { navigation?.removeEventListener('navigate',observe,true) }
  // An earlier capture listener can enter another fragment before this
  // observer even sees the original cancelled push.
  return {threw,owned:stillWanted() && !reentered &&
    (!first || (!first.defaultPrevented && new URL(first.destination.url).hash===url))}
}

function reportFragment(url,state,stillWanted) {
  const before=nativeFragment
  nativeFragment=url
  try {
    const result=reportPush(()=>{location.hash=url},url,stillWanted)
    if (!result.owned || result.threw || location.hash!==url) return false
    // A cold, read-only fallback can visibly arrive, but it does not
    // establish the normal History API's relationship to its source.
    if (!state) return !storedEntry()
    try { history.replaceState(state,'',url) }
    catch {
      // On read-only files syncVisit can still report a soft identity.
      return stillWanted() && location.hash===url && !storedEntry()
    }
    return stillWanted() && location.hash===url && storedEntry()===state.tidalEntry
  } finally { nativeFragment=before }
}

export function pushVisit(fields,url,stillWanted) {
  if (fields?.tidalFrom?.boardIntent) return pushBoardVisit(fields,url,stillWanted)
  const state={...fields,tidalEntry:entryId()}
  const changedFragment=()=>typeof url==='string' && url.startsWith('#') && url!==location.hash &&
    new URL(url,location.href).hash===url
  // A native fragment visit during initial load can replace the old entry.
  // Prefer explicit pushes until load and for deliberate same-URL visits.
  const complete=typeof document!=='undefined' && document.readyState==='complete'
  if (stillWanted) {
    if (complete && changedFragment()) return reportFragment(url,state,stillWanted)
    const sourceHash=location.hash,sourceEntry=visitIdentity()
    const result=reportPush(()=>history.pushState(state,'',url),url,stillWanted)
    if (!result.owned) return false
    if (!result.threw) return location.hash===url && storedEntry()===state.tidalEntry
    // Only a denied write while still at its original visit warrants retry.
    // A cancelled or redirected operation must not trigger a new navigation.
    return changedFragment() && sourceHash===location.hash && sourceEntry===visitIdentity() &&
      reportFragment(url,null,stillWanted)
  }
  if (complete && changedFragment()) {
    const before=nativeFragment
    nativeFragment=url
    try {
      location.hash=url
      if (location.hash!==url) return false
      history.replaceState(state,'',url)
      return true
    } catch { return false }
    finally { nativeFragment=before }
  }
  try {
    history.pushState(state,'',url)
    return true
  } catch {
    location.hash=url
    return false
  }
}

export function observeVisitChanges(listener) {
  dialogs.add(listener)
  return ()=>dialogs.delete(listener)
}

// The router calls this once for an app transition and for native traversal.
// Native popstate and its following hashchange both see the same stamped
// entry. Close old dialogs before React tries to restore destination focus.
export function syncVisit(cause) {
  const hash=location.hash
  if (!storedEntry() && (cause==='popstate' || softEntry?.hash!==hash)) {
    softEntry={hash,id:entryId()}
    saveVisit({})
  }
  const entry=visitIdentity()
  const previous=observed
  const moved=previous?.entry!==entry
  const native=studyNative()
  const {tidalSpot:rawSpot,tidalFrom:departure}=history.state || {}
  const from=studyDeparture(departure,{hash,entry,native})
  const recovery= cause==='popstate' && moved ? returnFromStudy(previous,{hash,entry,native})
    : !moved && previous?.hash===hash ? previous.recovery : null
  const tile=typeof rawSpot?.key==='string' && rawSpot.key.startsWith(boardPrefix)
  const active={hash,entry:storedEntry(),native}
  const board=readBoardSource(rawSpot,active)
  // Persist the verified return across popstate/hashchange and the initial
  // loading commit, but not a different native slot or a changed source.
  let boardReturn=null
  if (board && moved && cause==='popstate' && sameBoardSource(previous?.boardFrom,board)) {
    boardReturn=copyBoardSpot(rawSpot)
  } else if (board && !moved && previous?.hash===hash && sameNative(previous.native,native) &&
      sameBoardSource(previous.boardReturn?.board,board)) {
    boardReturn=previous.boardReturn
  }
  observed={hash,entry,native,studyFrom:from,recovery,boardFrom:readBoardDeparture(departure,active),boardReturn}
  const spot=studyReturn()?.spot ?? (tile ? boardReturn : isStudyAnchor(rawSpot?.key) ? null : rawSpot)
  const sameAddress=!!previous && moved && previous.hash===hash && cause==='popstate'
  if (moved) {
    if (returning) {
      if (cause==='popstate' && (!returning.expected || returning.expected===entry)) returning.entry=entry
      clearTimeout(returning.expiry)
      returning=null
    }
    for (const dismiss of dialogs) dismiss(entry)
    if ((sameAddress || (cause==='popstate' && (spot || history.state?.evidenceLink))) &&
        !document.querySelector('dialog[open]')) {
      // A reused DOM control still focuses the old visit. The actual new
      // anchor has priority, otherwise leave a surviving topbar launcher.
      const active=document.activeElement
      if (spot || history.state?.evidenceLink || active?.closest?.('.viewport')) active?.blur?.()
    }
  }
  return {hash,entry,spot,sameAddress}
}

// A shortcut pressed between an explicit Back and popstate is for its
// destination. Bind that one open to the incoming entry rather than skipping
// arbitrary native Back/Forward closes afterwards.
export const dialogOrigin=()=>returning || {entry:visitIdentity()}

export function backTo(page) {
  const from=history.state?.tidalFrom
  if (from?.page!==page || history.length<2) return false
  if (returning) return true
  const mark={entry:visitIdentity(),expected:from.entry}
  returning=mark
  // Session restoration can retain a return marker without its old entry.
  mark.expiry=setTimeout(()=>{if(returning===mark) returning=null},2000)
  history.back()
  return true
}

export function reportReturnOrigin(from) {
  // Search may also have started on the report page, but only a report
  // citation carries its fixed edition. Never invent one for a direct share.
  if (from?.page==='report' && from.trigger!=='global-search' && typeof from.origin==='string' &&
      from.origin.startsWith('#report/')) return from.origin
  return null
}

const trigger = key => key==='global-search' ? document.getElementById('global-search')
  : Array.from(document.querySelectorAll('.viewport [data-return]'))
  .find(el=>el.dataset.return===key)

function studyNative() {
  const item=globalThis.window?.navigation?.currentEntry
  return {key:typeof item?.key==='string' ? item.key : null,
    index:Number.isInteger(item?.index) && item.index>=0 ? item.index : null}
}
const studyToken=token=>typeof token==='string' && /^[A-Za-z0-9:-]{1,128}$/.test(token)
function sourceStudy(intent,active) {
  return !!active.entry && intent && studyToken(intent.token) && intent.entry===active.entry &&
    intent.source===active.hash && intent.native===active.native.key &&
    studyPath(intent.source)==='#learn' && Object.hasOwn(intent,'puzzle') && Number.isFinite(intent.top) &&
    studyReturnView(intent.key,intent.target,intent.puzzle)
}

// Keep this separate from the ordinary return marker. A competing push may
// win before the source slot can be touched again, leaving an unowned intent.
export function prepareStudyVisit(key,target,puzzle) {
  const entry=storedEntry(),source=location.hash, native=studyNative()
  const control=trigger(key)
  if (!entry || !control) return null
  const intent={token:'study:'+entryId(),entry,source,native:native.key,target,key,puzzle,
    top:control.getBoundingClientRect().top}
  if (!sourceStudy(intent,{entry,hash:source,native})) return null
  const previous=history.state?.tidalStudyPending??null
  if (!saveVisit({tidalStudyPending:intent}) || visitIdentity()!==entry || location.hash!==source ||
      history.state?.tidalStudyPending?.token!==intent.token) return null
  return {intent,previous}
}
export function cancelStudyVisit(prepared) {
  const {intent,previous}=prepared
  const active={entry:storedEntry(),hash:location.hash,native:studyNative()}
  if (sourceStudy(intent,active) && history.state?.tidalStudyPending?.token===intent.token)
    saveVisit({tidalStudyPending:previous})
}
export function forgetStudyVisit() {
  const pending=history.state?.tidalStudyPending
  if (sourceStudy(pending,{entry:storedEntry(),hash:location.hash,native:studyNative()}))
    saveVisit({tidalStudyPending:null})
}

// Only a successfully owned arrival writes a departing-page receipt. In
// particular, the tentative native push itself never carries this receipt.
export function completeStudyVisit(prepared) {
  const {intent}=prepared
  const entry=storedEntry(),native=studyNative()
  if (!entry || entry===intent.entry || location.hash!==intent.target) return false
  const study={token:intent.token,key:intent.key,source:intent.source,sourceNative:intent.native,
    target:intent.target,entry,native:native.key}
  return saveVisit({tidalFrom:{page:'learn',entry:intent.entry,study}}) &&
    storedEntry()===entry && location.hash===intent.target && studyNative().key===native.key &&
    history.state?.tidalFrom?.study?.token===study.token
}

function studyDeparture(from,active) {
  const proof=from?.study
  // Allow a view to change its range in place; an atlas/lesson ID change
  // or a new History slot is not the destination that accepted the intent.
  if (from?.page!=='learn' || !proof || !studyToken(proof.token) || !from.entry ||
      from.entry===active.entry || proof.entry!==active.entry || proof.native!==active.native.key ||
      studyPath(proof.source)!=='#learn' || !studyPath(active.hash) ||
      studyPath(proof.target)!==studyPath(active.hash)) return null
  const previous=active.native.index!==null && globalThis.window?.navigation?.entries?.()
    .find(item=>item.index===active.native.index-1)
  if (proof.sourceNative && previous &&
      (previous.key!==proof.sourceNative || new URL(previous.url,location.href).hash!==proof.source)) return null
  return {...proof,originEntry:from.entry}
}
function returnFromStudy(previous,active) {
  const proof=previous?.studyFrom
  const intent=history.state?.tidalStudyPending
  const view=sourceStudy(intent,active)
  if (!proof || !view || proof.originEntry!==intent.entry || proof.token!==intent.token ||
      proof.key!==intent.key || proof.source!==intent.source || proof.sourceNative!==intent.native ||
      proof.target!==intent.target || (previous.native.index!==null && active.native.index!==null &&
        previous.native.index!==active.native.index+1)) return null
  return {token:proof.token,target:intent.target,puzzle:intent.puzzle,view,spot:{key:intent.key,top:intent.top}}
}
export function hasStudyDeparture() {
  return !!studyDeparture(history.state?.tidalFrom,
    {entry:storedEntry(),hash:location.hash,native:studyNative()})
}
export function studyReturn() {
  const back=observed?.recovery
  const pending=history.state?.tidalStudyPending
  if (back && observed.entry===visitIdentity() && observed.hash===location.hash &&
      pending?.token===back.token && pending.key===back.spot.key &&
      pending.target===back.target && pending.puzzle===back.puzzle && sourceStudy(pending,{entry:storedEntry(),hash:location.hash,native:studyNative()})) return back
}

const boardPrefix='board-tile:'
function boardTile(key) {
  const id=typeof key==='string' && key.startsWith(boardPrefix) ? key.slice(boardPrefix.length) : ''
  return /^[a-z0-9_-]+$/.test(id) ? id : null
}
const routePath=hash=>typeof hash==='string' ? hash.split('?')[0] : null
const boardHome=hash=>hash==='' || routePath(hash)==='#home'
const boardAsset=(hash,id)=>routePath(hash)==='#asset/'+id
const boardVisit=()=>({entry:storedEntry(),hash:location.hash,native:studyNative()})
const sameNative=(a,b)=>!!a && !!b && a.key===b.key && a.index===b.index
function nextNative(source,target) {
  if (!source || !target || (source.key===null)!==(target.key===null) ||
      (source.index===null)!==(target.index===null)) return false
  // Without Navigation API the app's different entry IDs and token still
  // establish provenance. With native entries, require the adjacent slot.
  return (source.key===null || source.key!==target.key) &&
    (source.index===null || source.index+1===target.index)
}
function isBoardSource(mark) {
  return !!mark?.entry && typeof mark.token==='string' && /^board:[A-Za-z0-9:-]{1,128}$/.test(mark.token) &&
    typeof mark.id==='string' && /^[a-z0-9_-]+$/.test(mark.id) && boardHome(mark.hash)
}
function copyBoardSpot(spot) {
  return {...spot,open:Array.isArray(spot.open) ? [...spot.open] : spot.open,
    board:{...spot.board,native:{...spot.board.native}}}
}
function sameBoardPosition(a,b) {
  return a.top===b.top && a.collection===b.collection && Array.isArray(a.open) && Array.isArray(b.open) &&
    a.open.length===b.open.length && a.open.every((panel,index)=>panel===b.open[index])
}
function readBoardSource(spot,active) {
  const mark=spot?.board
  return isBoardSource(mark) && boardTile(spot.key)===mark.id && mark.entry===active.entry &&
    mark.hash===active.hash && sameNative(mark.native,active.native) ? mark : null
}
function sameBoardSource(a,b) {
  return !!a && !!b && a.token===b.token && a.id===b.id && a.entry===b.entry &&
    a.hash===b.hash && sameNative(a.native,b.native)
}
function readBoardDeparture(from,active) {
  const board=from?.board, source=board?.source
  if (from?.page!=='home' || !isBoardSource(source) || from.entry!==source.entry || !active.entry ||
      active.entry===source.entry || board.entry!==active.entry || !sameNative(board.native,active.native) ||
      !nextNative(source.native,active.native) || !boardAsset(board.hash,source.id) || !boardAsset(active.hash,source.id)) return null
  return source
}
function pushBoardVisit(fields,url,stillWanted) {
  const {boardIntent,...from}=fields.tidalFrom
  const start=boardVisit()
  const provisional=history.state?.tidalSpot
  const source=readBoardSource(provisional,start)
  const eligible=!!stillWanted && sameBoardSource(source,boardIntent.source) &&
    from.page==='home' && from.entry===source.entry && boardAsset(url,source.id)
  const prior=eligible && readBoardSource(boardIntent.prior,start) ? boardIntent.prior : null
  const guard=prior && watchRestore(document,{formInput:true})
  const current=observed, length=history.length, owner=document.activeElement, x=window.scrollX, y=window.scrollY
  try {
    // The provisional push has no board certificate. An interrupted navigate
    // can keep its ordinary Back link without authorizing a different card.
    const arrived=pushVisit({...fields,tidalFrom:from},url,stillWanted)
    const active=boardVisit(), live=history.state
    if (eligible && arrived && stillWanted()) {
      const actual=live?.tidalFrom
      if (active.entry && active.entry!==source.entry && active.hash===url &&
          actual?.page===from.page && actual.entry===from.entry && nextNative(source.native,active.native)) {
        saveVisit({tidalFrom:{...from,board:{source,...active}}})
      }
    } else if (!arrived && prior && !guard.interacted && stillWanted() && observed===current &&
        history.length===length && document.activeElement===owner && window.scrollX===x && window.scrollY===y &&
        !document.querySelector('dialog[open]') && live?.evidenceLink===null && live.evidenceTop===null &&
        sameBoardSource(source,readBoardSource(live.tidalSpot,active)) &&
        sameBoardPosition(live.tidalSpot,provisional)) {
      // A canceled attempt must not invalidate the existing Forward pair.
      // Restore only this slot's untouched older marker, never its position.
      saveVisit({tidalSpot:prior})
    }
    return arrived
  } finally { guard?.stop() }
}

export function rememberVisit(page,key,url) {
  const target=trigger(key)
  if (!target) return
  const top=target.getBoundingClientRect().top
  const open=Array.from(document.querySelectorAll('details[open][data-panel]'),el=>el.dataset.panel)
  const collection=page==='news' && key!=='global-search' ? 'news' : key.startsWith('match:') ? 'matches'
    : page==='watchlist' && key.startsWith('watch-') ? 'watchlist' : undefined
  // An origin has one latest trigger. Do not let an older evidence link
  // compete with a newer chart/search/control return for the same entry.
  const id=page==='home' && boardTile(key)
  const origin=id ? boardVisit() : null
  const board=id && origin.entry && boardHome(origin.hash) ? {...origin,id,token:'board:'+entryId()} : null
  const old=board && history.state?.tidalSpot
  const prior=board && readBoardSource(old,origin) ? copyBoardSpot(old) : null
  const tidalSpot={key,top,open,collection,...(board ? {board} : {})}
  if (!saveVisit({tidalSpot,evidenceLink:null,evidenceTop:null},url)) return
  const source=board && readBoardSource(history.state?.tidalSpot,boardVisit())
  return {page,entry:visitIdentity(),...(key==='global-search' ? {trigger:key} : {}),
    caseId:key.startsWith('replay:') ? key.slice(7) : undefined,...(source ? {boardIntent:{source,prior}} : {})}
}

// An asynchronous restore belongs to the current visit only. A real
// interaction, or focus moving into another control, makes it the user's turn.
const interactions=['keydown','pointerdown','focusin','wheel']
let routeHeadingFocus=null

// Mark only the router's synchronous fallback, never other focus on this
// heading. A delayed view may replace this interim focus if still untouched.
export function focusRouteHeading(heading,guard) {
  const previous=routeHeadingFocus
  routeHeadingFocus={target:heading,entry:visitIdentity()}
  try {
    guard.target=heading
    heading.tabIndex=-1
    heading.focus({preventScroll:true})
  } finally {
    routeHeadingFocus=previous
  }
}

export function watchRestore(root,{routeHeading=false,formInput=false,modalReturn,modalCommit,onCancel}={}) {
  const state={target:null,routeFallback:null,interacted:false}
  const types=formInput ? [...interactions,'touchstart','input','change'] : interactions
  const cancel=event=>{
    if (event.type==='change' && modalCommit?.(event)) return
    if (event.type==='focusin') {
      const header=routeHeading && routeHeadingFocus?.target===event.target &&
        routeHeadingFocus.entry===visitIdentity()
      if (header || modalReturn?.(event.target)) {
        if (!state.interacted) state.routeFallback=event.target
        return
      }
    }
    if (!state.interacted && (event.type!=='focusin' || (event.target!==state.target && event.target!==root.body))) {
      state.interacted=true
      onCancel?.()
    }
  }
  for (const type of types) root.addEventListener(type,cancel,{capture:true,passive:true})
  state.stop=()=>{
    state.interacted=true
    for (const type of types) root.removeEventListener(type,cancel,true)
  }
  return state
}

export function mayRestore(state,target,root=document) {
  if (!state || state.interacted || root.querySelector('dialog[open]')) return false
  const active=root.activeElement
  if (active && active!==root.body && active!==target && active!==state.target && active!==state.routeFallback) {
    state.interacted=true
    return false
  }
  return true
}

export function useRestoreGuard(React,key) {
  const reference=React.useRef(null)
  React.useLayoutEffect(()=>{
    if (!key) return
    const state=watchRestore(document)
    reference.current=state
    return ()=>{state.stop();reference.current=null}
  },[key])
  return reference
}

// Anchor to a stable instance, not just the original pixel offset. Quotes,
// feeds and case lists may have moved between visits or changed on reload.
export function focusTrigger(target,top,guard) {
  if (guard && !mayRestore(guard,target)) return false
  if (guard) guard.target=target
  const position=()=>{
    const box=target.getBoundingClientRect()
    const header=document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0
    if (Number.isFinite(top) && top>=header+6 && top+box.height<=innerHeight-6)
      window.scrollBy({top:box.top-top,behavior:'instant'})
    const b=target.getBoundingClientRect()
    if (b.top<header+6 || b.bottom>innerHeight-6 ||
        !target.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)))
      target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
  }
  target.focus({preventScroll:true})
  if (document.activeElement!==target) return false
  position()
  // Some browsers finish their native scroll restoration after popstate.
  requestAnimationFrame(()=>{
    if (target===document.activeElement && !guard?.interacted) position()
  })
  return true
}

function openPanels(root,open) {
  if (!Array.isArray(open)) return
  const saved=new Set(open)
  for (const row of root.querySelectorAll('details[data-panel]'))
    row.open=saved.has(row.dataset.panel)
}

export function restoreVisit(spot,guard) {
  if (!spot || spot.collection) return
  if (typeof spot.key==='string' && spot.key.startsWith(boardPrefix)) {
    const active=boardVisit(), proven=observed?.boardReturn
    const live=readBoardSource(history.state?.tidalSpot,active)
    if (!proven || proven.key!==spot.key || observed.entry!==active.entry || observed.hash!==active.hash ||
        !sameNative(observed.native,active.native) || !sameBoardSource(proven.board,live)) {
      guard?.stop()
      return false
    }
    spot=proven
  }
  const target=trigger(spot.key)
  if (!target || !mayRestore(guard,target)) return
  openPanels(document,spot.open)
  if (spot.key==='global-search') {
    guard.target=target
    target.focus({preventScroll:true})
    return document.activeElement===target
  }
  return focusTrigger(target,spot.top,guard)
}

export function collectionOutcome(spot,scope,visible,all,pending) {
  if (!scope || spot?.collection!==scope) return null
  if (pending) return {status:'pending'}
  const index=visible.indexOf(spot.key)
  return index>=0 ? {status:'visible',index}
    : {status:all?.includes(spot.key) ? 'filtered' : 'missing'}
}

// Do not relabel the nearest meeting as a date the reader selected before
// a new snapshot arrived. Keep that date available to recover by identity.
export function resolveMeeting(watch,selected) {
  const meetings=Array.isArray(watch?.meetings) ? watch.meetings.filter(row=>typeof row?.meeting==='string') : []
  const id=selected || meetings[0]?.meeting || watch?.meeting || ''
  const record=meetings.find(row=>row.meeting===id) || (!selected && watch?.meeting===id ? watch : null)
  return {id,meetings,record,missing:!!selected && !record}
}

export function newsSourceChoices(stories,selected) {
  // A trimmed feed can remove the only item (and option) for this source.
  // Keep the existing filter visible until the user chooses another one.
  return [...new Set(['全部来源',...stories.map(item=>item.source),selected])]
}

const notices={
  watchlist:{missing:'刚查看的股票已不在当前自选列表。'},
  news:{
    missing:'刚查看的消息已不在当前快照中。已保留原筛选，可调整条件查看其他消息。',
    filtered:'刚查看的消息已不符合当前筛选。已保留原筛选，可调整条件重新查找。',
  },
  matches:{missing:'刚查看的案例未出现在当前匹配结果中。已保留原观测日和模式。'},
}

// News and analogs can change after Back, including during the first sync.
// Reconcile by stable record ID on each data commit, never by an old row index.
export function useCollectionReturn(React,scope,visible,all,pending) {
  const root=React.useRef(null)
  const spot=history.state?.tidalSpot
  const outcome=collectionOutcome(spot,scope,visible,all,pending)
  const key=outcome ? spot.key : null
  const message=notices[scope]?.[outcome?.status]
  const messageId=scope+'-return-status'
  const restoration=useRestoreGuard(React,key ? visitIdentity()+' '+key : null)

  React.useLayoutEffect(()=>{
    const state=restoration.current
    if (!outcome || outcome.status==='pending' || !root.current) return
    const found=outcome.status==='visible'
    const target=found
      ? Array.from(root.current.querySelectorAll('[data-return]')).find(el=>el.dataset.return===key)
      : root.current.querySelector('[data-return-heading]')
    if (!target || !mayRestore(state,target)) return
    if (document.activeElement===target && target===state.target && outcome.index===state.index) return
    if (found) openPanels(root.current,spot.open)
    if (focusTrigger(target,found?spot.top:undefined,state)) state.index=outcome.index
  })

  return {
    ref:root,
    heading:{tabIndex:-1,'data-return-heading':'','aria-describedby':message?messageId:undefined},
    message,
    messageId,
  }
}

function useVisitValue(React,read,write,fallback) {
  const entry=visitIdentity()
  const [local,setLocal]=React.useState(null)
  const value=local?.unsaved && local.entry===entry ? local.value : read() ?? fallback
  return [value,next=>{
    if (entry!==visitIdentity()) return
    // Read the history entry on every render. React state is a fallback
    // when a local file blocks the write and prompts the immediate repaint.
    setLocal({entry,value:next,unsaved:!write(next)})
  }]
}

export function useEntryField(React,key,fallback) {
  return useVisitValue(React,()=>history.state?.[key],next=>saveVisit({[key]:next}),fallback)
}

export function useEntryState(React,key,fallback) {
  return useVisitValue(React,()=>history.state?.tidalView?.[key],next=>
    saveVisit({tidalSpot:null,tidalView:{...history.state?.tidalView,[key]:next}}),fallback)
}

export function createVisitControls(React) {
  function useValue(key,fallback) {
    return useEntryState(React,key,fallback)
  }

  // Standalone scenarios have copyable links. Home, story and metric graphs
  // instead belong to their parent entry. Repeated metric ids are not node ids.
  function useScenario(start,selection,update,lookup) {
    const [saved,save]=useValue('scenario',null)
    const local=saved?.start===start ? saved : {}
    const choice=selection || local
    const topic=selection ? start : local.topic || start
    const reverse=!!choice.reverse
    const count=reverse ? 4 : lookup(topic).steps.length
    const node=Number.isInteger(choice.node) && choice.node>=0 && choice.node<count ? choice.node : 0
    function choose(scene,index=0,rev=false) {
      if (selection) update({scene,node:index,reverse:rev})
      else save({start,topic:scene,node:index,reverse:rev})
    }
    return [topic,node,reverse,choose]
  }

  function useNewsReturn(visible,all,pending,compact) {
    return useCollectionReturn(React,compact?null:'news',visible.map(item=>item.url),all.map(item=>item.url),pending)
  }

  return {useValue,useScenario,useNewsReturn,newsSourceChoices,resolveMeeting,returnNews:go=>backTo('news') || go('news')}
}
