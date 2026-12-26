import {stockDirectoryAnchor} from './stockDirectory.js'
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
  if (fields?.tidalFrom?.assetIntent) return pushAssetVisit(fields,url,stillWanted)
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

export const atlasEntryAnchor=id=>'atlas-row:'+id
const atlasRowId=key=>typeof key==='string' && /^atlas-row:[a-z0-9_-]+$/i.test(key) ? key.slice(10) : null
const atlasPath=hash=>typeof hash==='string' && /^#atlas(?:\/[a-z0-9_-]+)?(?:\?|$)/i.test(hash)
const sameAtlasOrigin=(a,b)=>!!a && !!b && a.entry===b.entry && a.hash===b.hash &&
  a.key===b.key && sameNative(a.native,b.native)
function atlasRecordedSource(spot,active) {
  const source=spot?.atlas
  return atlasRowId(spot?.key) && atlasPath(active.hash) &&
    active.entry && sameAtlasOrigin(source,{...active,key:spot.key}) ? source : null
}
function atlasRecordedDeparture(from,hash) {
  const source=from?.atlas
  const id=atlasRowId(source?.key)
  return from?.page==='atlas' && source?.entry && source.entry===from.entry &&
    id && atlasPath(source.hash) && hash.split('?')[0]==='#atlas/'+id ? source : null
}

// A full calendar row offers distinct title, detail, study and replay controls.
// Neither compact entry nor another visit can claim one of these controls.
export const calendarRowAnchor=(id,slot)=>'calendar-row:'+id+':'+slot
const calendarRowId=key=>typeof key==='string' && /^calendar-row:([a-z0-9_-]{1,128}):(wide|num|graph|replay)$/.exec(key)?.[1]
const calendarPath=hash=>typeof hash==='string' && /^#calendar(?:\/[a-z0-9_-]+)?(?:\?|$)/.test(hash)
const sameCalendarOrigin=(a,b)=>!!a && !!b && a.entry===b.entry && a.hash===b.hash &&
  a.key===b.key && sameNative(a.native,b.native)
function calendarRecordedSource(spot,active) {
  const source=spot?.calendar
  return calendarRowId(spot?.key) && calendarPath(active.hash) && active.entry &&
    sameCalendarOrigin(source,{...active,key:spot.key}) ? source : null
}
function calendarRecordedDeparture(from,active) {
  const source=from?.calendar
  const id=calendarRowId(source?.key)
  if (!id || from.page!=='calendar' || !source.entry || source.entry!==from.entry ||
      !active.entry || active.entry===source.entry || !calendarPath(source.hash) ||
      !nextNative(source.native,active.native)) return null
  const path=active.hash.split('?')[0]
  const slot=source.key.split(':')[2]
  if (slot==='graph' || slot==='replay')
    return path==='#'+slot+'/release%3A'+id || path==='#'+slot+'/release:'+id ? source : null
  return path==='#calendar/'+id || path==='#replay/'+id ? source : null
}

// A verified Back owns the exact button, even on a deep-linked calendar
// that normally focuses its expanded event title as soon as the feed arrives.
export function restoringCalendarRow() {
  return !!observed?.calendarReturn && observed.entry===visitIdentity() && observed.hash===location.hash
}

function calendarCanReturn() {
  const active={hash:location.hash,entry:storedEntry(),native:studyNative()}
  const source=calendarRecordedDeparture(history.state?.tidalFrom,active)
  if (!source || history.length<2) return false
  const navigation=globalThis.window?.navigation
  // An implementation may expose the API object but no current entry.
  // Reuse the proven app pair only if neither end supplied native metadata;
  // never erase a native proof or accept a half-observed index.
  const appOnly=[source.native,active.native].every(site=>site?.key===null && site?.index===null)
  if (appOnly) return true
  if (!navigation) return false
  try {
    if (!active.native.key || !(active.native.index>0)) return false
    const previous=navigation.entries().find(item=>item.index===active.native.index-1)
    if (!previous || previous.key!==source.native.key || typeof previous.url!=='string') return false
    const origin=new URL(previous.url), here=new URL(location.href)
    // The prior entry must still be the exact source, not just any Calendar.
    return origin.protocol===here.protocol && origin.origin===here.origin && origin.pathname===here.pathname &&
      origin.hash===source.hash
  } catch { return false }
}

export function backToCalendarRow() {
  return calendarCanReturn() && backTo('calendar')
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
  const active={hash,entry:storedEntry(),native}
  const source=readAssetSource(rawSpot,active)
  // The anchor remains valid only in the exact app/native source visit.
  let assetReturn=null
  if (source && moved && cause==='popstate' && sameAssetSource(previous?.assetFrom,source)) {
    assetReturn={proof:source,spot:copyAssetSpot(rawSpot,source.kind)}
  } else if (source && !moved && previous?.hash===hash && sameNative(previous.native,native) &&
      sameAssetSource(previous.assetReturn?.proof,source)) {
    assetReturn=previous.assetReturn
  }
  const atlasSource=atlasRecordedSource(rawSpot,active)
  // A list row belongs to the visit it actually opened. A reload/direct URL,
  // Forward, or a jump that skips the departure is not that row's Back.
  const atlasReturn=atlasSource && ((moved && cause==='popstate' && sameAtlasOrigin(previous?.atlasFrom,atlasSource)) ||
    (!moved && previous?.hash===hash && sameAtlasOrigin(previous.atlasReturn,atlasSource))) ? atlasSource : null
  const calendarSource=calendarRecordedSource(rawSpot,active)
  const calendarReturn=calendarSource && ((moved && cause==='popstate' &&
    sameCalendarOrigin(previous?.calendarFrom,calendarSource)) || (!moved &&
    previous?.hash===hash && sameCalendarOrigin(previous.calendarReturn,calendarSource))) ? calendarSource : null
  observed={hash,entry,native,studyFrom:from,recovery,assetFrom:readAssetDeparture(departure,active),assetReturn,
    atlasFrom:atlasRecordedDeparture(departure,hash),atlasReturn,
    calendarFrom:calendarRecordedDeparture(departure,active),calendarReturn}
  const spot=studyReturn()?.spot ?? (assetOrigin(rawSpot?.key) ? assetReturn?.spot ?? null
    : atlasRowId(rawSpot?.key) ? atlasReturn ? rawSpot : null
    : calendarRowId(rawSpot?.key) ? calendarReturn ? rawSpot : null : isStudyAnchor(rawSpot?.key) ? null : rawSpot)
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

export function backTo(page, shownFactor) {
  const from=history.state?.tidalFrom
  if (from?.page!==page || history.length<2) return false
  if (shownFactor || (from && Object.hasOwn(from,'factor'))) {
    const live=factorReturnReceipt()
    if (!live || (shownFactor && (!sameAssetSource(shownFactor.source,live.source) ||
        shownFactor.target.entry!==live.target.entry || !sameNative(shownFactor.target.native,live.target.native)))) return false
  }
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

const boardOrigin={field:'board',prefix:'board-tile:'}
const factorOrigin={field:'factor',prefix:'home:factor:',ids:new Set(['us10y','vix','etf','fear'])}
const assetOrigins=[boardOrigin,factorOrigin]
function assetOrigin(key) {
  return typeof key==='string' ? assetOrigins.find(kind=>key.startsWith(kind.prefix)) : null
}
function originAsset(kind,key) {
  const id=typeof key==='string' && key.startsWith(kind.prefix) ? key.slice(kind.prefix.length) : ''
  return validAssetOriginId(kind,id) ? id : null
}
const validAssetOriginId=(kind,id)=>typeof id==='string' && /^[a-z0-9_-]+$/.test(id) &&
  (!kind.ids || kind.ids.has(id))
export const factorReturnAnchor=id=>validAssetOriginId(factorOrigin,id) ? factorOrigin.prefix+id : undefined

const routePath=hash=>typeof hash==='string' ? hash.split('?')[0] : null
const assetOriginHome=hash=>hash==='' || routePath(hash)==='#home'
const assetOriginTarget=(hash,id)=>routePath(hash)==='#asset/'+id
const assetVisit=()=>({entry:storedEntry(),hash:location.hash,native:studyNative()})
const sameNative=(a,b)=>!!a && !!b && a.key===b.key && a.index===b.index
function nextNative(source,target) {
  if (!source || !target || (source.key===null)!==(target.key===null) ||
      (source.index===null)!==(target.index===null)) return false
  // Without Navigation API the different app IDs and token still establish
  // provenance. Where native entries exist, require the adjacent slot.
  return (source.key===null || source.key!==target.key) &&
    (source.index===null || source.index+1===target.index)
}
function validAssetSource(kind,mark) {
  const tokenPrefix=kind.field+':'
  return !!mark?.entry && typeof mark.token==='string' && mark.token.startsWith(tokenPrefix) &&
    /^[A-Za-z0-9:-]{1,128}$/.test(mark.token.slice(tokenPrefix.length)) &&
    validAssetOriginId(kind,mark.id) && assetOriginHome(mark.hash)
}
const copyAssetMark=mark=>({...mark,native:{...mark.native}})
function copyAssetSpot(spot,kind) {
  return {...spot,open:Array.isArray(spot.open) ? [...spot.open] : spot.open,
    [kind.field]:copyAssetMark(spot[kind.field])}
}
function sameAssetPosition(a,b) {
  return a.top===b.top && a.collection===b.collection && Array.isArray(a.open) && Array.isArray(b.open) &&
    a.open.length===b.open.length && a.open.every((panel,index)=>panel===b.open[index])
}
function readAssetSource(spot,active) {
  const kind=assetOrigin(spot?.key)
  if (!kind) return null
  const mark=spot[kind.field]
  return validAssetSource(kind,mark) && originAsset(kind,spot.key)===mark.id && mark.entry===active.entry &&
    mark.hash===active.hash && sameNative(mark.native,active.native) ? {kind,mark:copyAssetMark(mark)} : null
}
function sameAssetSource(a,b) {
  if (!a || !b || a.kind!==b.kind) return false
  const {mark:left}=a, {mark:right}=b
  return left.token===right.token && left.id===right.id && left.entry===right.entry &&
    left.hash===right.hash && sameNative(left.native,right.native)
}
function readAssetDeparture(from,active) {
  // The Board schema remains unchanged, so persisted version-one pairs work.
  // Two competing types never grant permission to choose a source.
  if (from?.page!=='home' || (from.board && from.factor) || from.trigger) return null
  const kind=from.board ? boardOrigin : factorOrigin
  const arrival=from[kind.field], mark=arrival?.source
  if (!validAssetSource(kind,mark) || from.entry!==mark.entry || !active.entry ||
      active.entry===mark.entry || arrival.entry!==active.entry || !sameNative(arrival.native,active.native) ||
      !nextNative(mark.native,active.native) || !assetOriginTarget(arrival.hash,mark.id) ||
      !assetOriginTarget(active.hash,mark.id)) return null
  return {kind,mark:copyAssetMark(mark)}
}

// A contextual button promises Home, unlike unrestricted browser history.
// Its own arrival and the actual previous history slot must still agree.
export function factorReturnReceipt() {
  const from=history.state?.tidalFrom, target=assetVisit()
  const source=readAssetDeparture(from,target)
  if (source?.kind!==factorOrigin || history.length<2 || from.study ||
      from.factor.returnToken!==source.mark.token) return null
  const navigation=globalThis.window?.navigation
  if (navigation) {
    if (!target.native.key || !(target.native.index>0)) return null
    try {
      const previous=navigation.entries().find(item=>item.index===target.native.index-1)
      if (!previous || previous.key!==source.mark.native.key || typeof previous.url!=='string') return null
      const home=new URL(previous.url), here=new URL(location.href)
      if (home.protocol!==here.protocol || home.origin!==here.origin || home.pathname!==here.pathname ||
          !assetOriginHome(home.hash)) return null
      // A range change in that same Home slot is safe to revisit, but
      // restoreVisit still requires the exact saved view to reclaim focus.
    } catch { return null }
  }
  // Without Navigation API only the proven app pair and bound token are
  // available. A partial or empty native listing must not take this path.
  return {source,target}
}

function pushAssetVisit(fields,url,stillWanted) {
  const {tidalFrom:{assetIntent,...from},...destination}=fields
  const factor=assetIntent.source?.kind===factorOrigin
  const start=assetVisit(), provisional=history.state?.tidalSpot
  const source=readAssetSource(provisional,start), mark=source?.mark
  const eligible=!!stillWanted && sameAssetSource(source,assetIntent.source) &&
    from.page==='home' && from.entry===mark.entry && assetOriginTarget(url,mark.id)
  const prior=eligible && readAssetSource(assetIntent.prior,start) ? assetIntent.prior : null
  const guard=prior && watchRestore(document,{formInput:true})
  const current=observed, length=history.length, owner=document.activeElement, x=window.scrollX, y=window.scrollY
  try {
    // Board keeps its original contextual link. New factor visits expose
    // that same link only after confirming actual arrival from the source.
    // An interrupted push never gets a receipt for a different source.
    const arrived=pushVisit(factor ? destination : {...destination,tidalFrom:from},url,stillWanted)
    const active=assetVisit(), live=history.state
    if (eligible && arrived && stillWanted()) {
      const actual=live?.tidalFrom
      const own=factor ? actual===undefined : actual?.page===from.page && actual.entry===from.entry
      if (active.entry && active.entry!==mark.entry && active.hash===url && own && nextNative(mark.native,active.native)) {
        const proof={source:mark,...active,...(factor ? {returnToken:mark.token} : {})}
        saveVisit({tidalFrom:{...from,[source.kind.field]:proof}})
      }
    } else if (!arrived && prior && !guard.interacted && stillWanted() && observed===current &&
        history.length===length && document.activeElement===owner && window.scrollX===x && window.scrollY===y &&
        !document.querySelector('dialog[open]') && live?.evidenceLink===null && live.evidenceTop===null &&
        sameAssetSource(source,readAssetSource(live.tidalSpot,active)) &&
        sameAssetPosition(live.tidalSpot,provisional)) {
      // This attempt did not replace the older Forward slot. Keep its
      // original Board or factor marker without moving the reader.
      saveVisit({tidalSpot:prior})
    }
    return arrived
  } finally { guard?.stop() }
}

export function rememberVisit(page,key,url) {
  const target=trigger(key)
  if (!target) return
  const box=target.getBoundingClientRect(),top=box.top
  const open=Array.from(document.querySelectorAll('details[open][data-panel]'),el=>el.dataset.panel)
  const collection=page==='news' && key!=='global-search' ? 'news' : key.startsWith('match:') ? 'matches'
    : page==='watchlist' && key.startsWith('watch-') ? 'watchlist'
    : page==='stocks' && stockDirectoryAnchor(key.slice('public-stock-directory:'.length))===key ? 'stocks' : undefined
  // An origin has one latest trigger. Do not let an older evidence link
  // compete with a newer chart/search/control return for the same entry.
  const kind=page==='home' && assetOrigin(key)
  const id=kind && originAsset(kind,key)
  if (kind && !id) return
  const origin=id ? assetVisit() : null
  const mark=origin?.entry && assetOriginHome(origin.hash) ? {...origin,id,token:kind.field+':'+entryId()} : null
  const old=mark && history.state?.tidalSpot
  const oldSource=mark && readAssetSource(old,origin)
  const prior=oldSource ? copyAssetSpot(old,oldSource.kind) : null
  const list=page==='atlas' && atlasRowId(key) && target.closest('.atlas .ilist')
  const atlas=list && visitIdentity() ? {entry:visitIdentity(),hash:location.hash,key,native:studyNative()} : null
  const calendar=page==='calendar' && calendarRowId(key) && target.closest('.agenda') &&
    visitIdentity() && calendarPath(location.hash) ? {entry:visitIdentity(),hash:location.hash,key,native:studyNative()} : null
  if (calendarRowId(key) && !calendar) return
  const news=collection==='news' && target.matches?.('.feed .newsline') && visibleNewsRow(target,box)
    ? {doc:docId,entry:visitIdentity(),native:studyNative()} : null
  const tidalSpot={key,top,open,collection,...(news ? {news} : {}),...(mark ? {[kind.field]:mark} : {}),
    ...(atlas ? {atlas,atlasTop:list.scrollTop,atlasLeft:list.scrollLeft} : {}), ...(calendar ? {calendar} : {})}
  if (!saveVisit({tidalSpot,evidenceLink:null,evidenceTop:null},url)) return
  const source=mark && readAssetSource(history.state?.tidalSpot,assetVisit())
  return {page,entry:visitIdentity(),...(key==='global-search' ? {trigger:key} : {}),
    caseId:key.startsWith('replay:') ? key.slice(7) : undefined,...(source ? {assetIntent:{source,prior}} : {}),
    ...(atlas ? {atlas} : {}), ...(calendar ? {calendar} : {})}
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

// A complete headline can touch the screen edge. Check the actual visible
// area, including the sticky header, before and after restoring its position.
function visibleNewsRow(target,box) {
  const view=window.visualViewport
  const top=view?.offsetTop ?? 0,left=view?.offsetLeft ?? 0
  const header=document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0
  if (box.top<Math.max(header,top) || box.bottom>top+(view?.height ?? innerHeight) ||
      box.left<left || box.right>left+(view?.width ?? innerWidth)) return false
  return [box.left+6,box.left+box.width/2,box.right-6].every(x=>
    [box.top+1,box.top+box.height/2,box.bottom-1].every(y=>target.contains(document.elementFromPoint(x,y))))
}

// Anchor to a stable instance, not just the original pixel offset. Quotes,
// feeds and case lists may have moved between visits or changed on reload.
export function focusTrigger(target,top,guard,exactNews=false,missingMatch=false) {
  if (guard && !mayRestore(guard,target)) return false
  if (guard) guard.target=target
  const key=guard && target.dataset?.return
  const analogy=key?.startsWith('replay-analogy:') && /^#graph(?:[/?]|$)/.test(location.hash) &&
    target.matches('.graph .replayAnalogy .analogyEntry')
  const position=()=>{
    const box=target.getBoundingClientRect()
    if (exactNews && Number.isFinite(top)) {
      if (guard.interacted) return
      window.scrollBy({top:box.top-top,behavior:'instant'})
      if (!visibleNewsRow(target,target.getBoundingClientRect()))
        target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
      return
    }
    const header=document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0
    const row=target.closest?.('.market-board[data-active-board] [data-stock-code]')
    const columns=row?.closest('.market-board').querySelector('.mb-head')
    if (columns && Number.isFinite(top)) {
      // A tap can hit the center while the symbol is under the sticky
      // column headers. Restore the exact anchor unless the row is clipped.
      const bounds=row.getBoundingClientRect()
      const sticky=parseFloat(getComputedStyle(columns).top)
      const edge=Number.isFinite(sticky)?Math.max(header,sticky+columns.getBoundingClientRect().height):header
      const wanted=top-(box.top-bounds.top)
      const safe=wanted<edge?edge+6:wanted+bounds.height>innerHeight?innerHeight-bounds.height-6:wanted
      window.scrollBy({top:bounds.top-safe,behavior:'instant'})
    } else if (analogy && Number.isFinite(top)) {
      // Native scroll offsets round to pixels. Keep a readable edge-aligned
      // trigger in place, clamping only when the viewport no longer fits it.
      const bottom=innerHeight-box.height
      const wanted=top<header-1 ? header : top>bottom+1 ? bottom : top
      if (Math.abs(box.top-wanted)>.5) window.scrollBy({top:box.top-wanted,behavior:'instant'})
    } else if (Number.isFinite(top) && top>=header+6 && top+box.height<=innerHeight-6)
      window.scrollBy({top:box.top-top,behavior:'instant'})
    const b=target.getBoundingClientRect()
    const inset=columns ? 0 : analogy ? -1 : 6
    if (b.top<header+inset || b.bottom>innerHeight-inset ||
        (analogy && (b.left<0 || b.right>innerWidth+1)) ||
        !target.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)))
      target.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})
  }
  target.focus({preventScroll:true})
  if (document.activeElement!==target) return false
  position()
  if (missingMatch || analogy) {
    // Native Back can undo position() after popstate. Recheck at hashchange
    // and on the first frame only while the original trigger still owns focus.
    const entry=visitIdentity(),url=location.href,native=studyNative()
    const yieldToReader=()=>{guard.interacted=true}
    const recheck=()=>{
      if (entry && entry===visitIdentity() && url===location.href && sameNative(native,studyNative()) &&
          target.isConnected && target===document.activeElement && target===guard.target &&
          (!analogy || (target.dataset.return===key && history.state?.tidalSpot?.key===key)) &&
          mayRestore(guard,target)) position()
    }
    window.addEventListener('hashchange',recheck,{once:true})
    document.addEventListener('touchstart',yieldToReader,{capture:true,passive:true})
    requestAnimationFrame(()=>{
      window.removeEventListener('hashchange',recheck)
      document.removeEventListener('touchstart',yieldToReader,true)
      recheck()
    })
    return true
  }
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
  if (assetOrigin(spot.key)) {
    const active=assetVisit(), proven=observed?.assetReturn
    const live=readAssetSource(history.state?.tidalSpot,active)
    if (!proven || proven.spot.key!==spot.key || observed.entry!==active.entry || observed.hash!==active.hash ||
        !sameNative(observed.native,active.native) || !sameAssetSource(proven.proof,live)) {
      guard?.stop()
      return false
    }
    spot=proven.spot
  }
  const target=trigger(spot.key)
  if (!target || !mayRestore(guard,target)) return
  if (calendarRowId(spot.key)) {
    const active={hash:location.hash,entry:storedEntry(),native:studyNative()}
    if (!target.closest('.agenda') || !sameCalendarOrigin(observed?.calendarReturn,calendarRecordedSource(spot,active)))
      return false
  }
  if (atlasRowId(spot.key)) {
    const active={hash:location.hash,entry:storedEntry(),native:studyNative()}
    const source=atlasRecordedSource(spot,active), list=target.closest('.atlas .ilist')
    if (!list || !sameAtlasOrigin(observed?.atlasReturn,source)) return false
    // Undo the selected-row viewport adjustment only in the original list.
    // The shared focus guard still defers if the reader has started typing.
    if (Number.isFinite(spot.atlasTop)) list.scrollTop=spot.atlasTop
    if (Number.isFinite(spot.atlasLeft)) list.scrollLeft=spot.atlasLeft
  }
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
  stocks:{filtered:'已保留搜索条件；该标的不在当前结果中。',missing:'该标的不在当前目录中。'},
  news:{
    missing:'刚查看的消息已不在当前快照中。已保留原筛选，可调整条件查看其他消息。',
    filtered:'刚查看的消息已不符合当前筛选。已保留原筛选，可调整条件重新查找。',
  },
  matches:{missing:'刚查看的案例未出现在当前匹配结果中。已保留原观测日和模式。'},
}

// News and analogs can change after Back, including during the first sync.
// Reconcile by stable record ID on each data commit, never by an old row index.
export function useCollectionReturn(React,scope,visible,all,pending,returnKey) {
  const root=React.useRef(null)
  const prior=history.state?.tidalSpot
  const spot=returnKey&&prior?.collection===scope ? {...prior,key:returnKey} : prior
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
    const exactNews=found && scope==='news' && spot.news?.doc===docId && spot.news.entry===visitIdentity() &&
      sameNative(spot.news.native,studyNative()) && target.matches('.feed .newsline')
    const missingMatch=scope==='matches' && outcome.status==='missing'
    if (focusTrigger(target,found?spot.top:undefined,state,exactNews,missingMatch)) state.index=outcome.index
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
