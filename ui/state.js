import {researchHash,researchId} from './nvdaRoute.js'
import {symbolOK} from './watchlist.js'
import {stockDirectoryRecord} from './stockDirectory.js'
import {atlasEntryAnchor,cancelStudyVisit,completeStudyVisit,focusRouteHeading,mayRestore,prepareStudyVisit,pushVisit,rememberVisit,restoreVisit,saveVisit,studyReturn,syncVisit,useRestoreGuard,visitIdentity,writingNativeFragment} from './visit.js'
import {hypothesis} from './replayTraining.js'
import {sectorOptions} from './sectors.js'
import {isKnownMarketSeries,rememberMarketSeries} from './market.js'
import {validDay} from './freshness.js'
import {bj,cpiProfiles} from '../lib/events.ts'
import {common, association} from '../lib/research.ts'
import {chartLock} from './chartContext.js'
import {globalInfo} from './globalMarkets.js'
import {hasPin} from './evidence.js'

export const ranges = new Map([[7,'7日'],[30,'1月'],[90,'3月'],[365,'1年'],[1095,'3年'],[1825,'5年']])
export const windows = [5,10,20,30,60,90]
const unique = items => [...new Set(items)]
// Market cursors only belong to an unpinned desk. Never interpret an
// incomplete or malformed evidence citation as a current market link.
export function deskId(focus,query) {
  if (!focus?.startsWith('desk-') || hasPin(query)) return null
  const id=focus.slice(5)
  return globalInfo(id) ? id : null
}
const releaseRoute=(page,focus)=>['graph','replay'].includes(page) && focus?.startsWith('release:')
const scenarioRoute=(page,focus)=>page==='graph' && !focus?.startsWith('cpi:') && !releaseRoute(page,focus)
export function readRoute(hash) {
  const [path,...rest] = hash.slice(1).split('?')
  const query=rest.join('?')
  const [page, encoded] = path.split('/')
  try {
    if (page==='market-stock') {
      const params=new URLSearchParams(query)
      const symbol=params.get('symbol')
      return [page,!path.includes('/') && params.size===1 && stockDirectoryRecord(symbol) ? symbol : '','']
    }
    if (page==='stock') {
      const symbol=(new URLSearchParams(query).get('symbol')??decodeURIComponent(encoded||'')).toUpperCase()
      return [page,symbolOK(symbol)?symbol:'','']
    }
    const focus=decodeURIComponent(encoded || '')
    if (page==='asset' && focus.startsWith('desk-') && path.split('/').length!==2) return [page,'',query]
    // A malformed deep link must not select the release before the extra slash.
    if (releaseRoute(page,focus) && path.split('/').length!==2) return [page,'release:',query]
    return [page || 'home', focus, query]
  } catch {
    return ['home', '', '']
  }
}

function cpiCaseOn(page,focus) {
  const id=page==='graph' && focus?.startsWith('cpi:') ? focus.slice(4)
    : page==='replay' ? focus || 'cpi26' : ''
  return Object.hasOwn(cpiProfiles,id) ? id : ''
}

// Share only a legacy reference on the explicit same-case control. The
// router never stores or transfers the user's actual practice choice.
export function carryHypothesis(page,focus,target,id,key) {
  const event=cpiCaseOn(page,focus)
  if (!event || key!=='case-next:'+event) return false
  return page==='graph' && target==='replay' && id===event ||
    page==='replay' && target==='graph' && id==='cpi:'+event
}

function basket(assets,hidden,valid,fallback) {
  const selected=unique(assets.filter(valid)).slice(0,6)
  const kept=selected.length ? selected : fallback
  const obscured=unique(hidden.filter(key=>kept.includes(key)))
  return {assets:kept,hidden:obscured.length<kept.length ? obscured : []}
}

export function comparisonState(page, focus, query, series, observed) {
  // A batch can change observations but not a shared basket's identity.
  const valid=key=>isKnownMarketSeries(key,series,observed)
  const q = new URLSearchParams(query)
  const selectedHypothesis=cpiCaseOn(page,focus) && hypothesis(q.get('hypothesis'))
  const through = q.get('through')
  const deskDay=page==='asset' && deskId(focus,query) && q.getAll('on').length===1 && q.get('on')
  const sectorDays=Number(q.get('sectorDays'))
  const node=Number(q.get('node'))
  const scenario=scenarioRoute(page,focus)
  const span = Number(q.get('span'))
  const days = Number(q.get('days'))
  const window = Number(q.get('window'))
  const pairDays = Number(q.get('pairDays'))
  const mainDays = ranges.has(days) ? days : page === 'cross' ? 365 : 90
  const lag = Number(q.get('lag'))
  const defaults = page === 'cross'
    ? ['btc', valid(focus) && focus !== 'btc' ? focus : 'nasdaq']
    : ['btc','nasdaq','gold','usd']
  return {
    ...(validDay(deskDay) ? {deskDay} : {}),
    ...(page==='cross' && focus==='sectors' ? sectorOptions(q) : {}),
    ...(page==='cross' && focus==='sectors' && ranges.has(sectorDays) ? {sectorDays} : {}),
    ...(scenario && Number.isSafeInteger(node) && node>0 ? {node} : {}),
    ...(scenario && q.get('direction')==='reverse' ? {reverse:true} : {}),
    ...(page==='replay' && focus==='similar' && q.has('date') ? {matchDate:q.get('date')} : {}),
    ...(page==='replay' && focus==='similar' && q.get('mode')==='btc' ? {btcOnly:true} : {}),
    ...(page==='replay' && focus==='similar' && q.get('mode')==='relative' ? {relative:true} : {}),
    ...(!releaseRoute(page,focus) && [5,60,240,1440,10080].includes(span) ? {span} : {}),
    ...(selectedHypothesis ? {hypothesis:selectedHypothesis,...(selectedHypothesis==='lower'?{lower:true}:{})} : {}),
    ...(validDay(through) ? {through} : {}),
    ...chartLock(q.get('chartFrom'),q.get('chartTo'),mainDays),
    ...(ranges.has(pairDays) ? {pairDays} : {}),
    days: mainDays,
    ...basket((q.get('assets') || '').split(','),(q.get('hidden') || '').split(','),valid,defaults),
    window: windows.includes(window) ? window : 20,
    lag: Number.isInteger(lag) && Math.abs(lag) <= 10 ? lag : 0,
  }
}

export function routeHash(page, focus, state) {
  if (page==='asset' && focus===researchId) return researchHash
  if (page==='stock') return '#stock'+(symbolOK(focus)?'?symbol='+encodeURIComponent(focus):'')
  if (page==='watchlist') return '#watchlist'
  if (page==='stocks') return '#stocks'
  if (page==='market-stock') return '#market-stock'+(stockDirectoryRecord(focus)?'?symbol='+encodeURIComponent(focus):'')
  const q = new URLSearchParams()
  if (state) {
    q.set('days', state.days)
    if (page==='asset' && deskId(focus) && validDay(state.deskDay)) q.set('on',state.deskDay)
    if (state.through) q.set('through',state.through)
    q.set('assets', state.assets.join(','))
    if (state.hidden.length) q.set('hidden', state.hidden.join(','))
    if (state.window !== 20) q.set('window', state.window)
    if (state.lag) q.set('lag', state.lag)
    const lock=chartLock(state.chartFrom,state.chartTo,state.days)
    if (lock) {
      q.set('chartFrom',lock.chartFrom)
      q.set('chartTo',lock.chartTo)
    }
    if (ranges.has(state.pairDays)) q.set('pairDays',state.pairDays)
    if (page==='cross' && focus==='sectors') {
      if (state.sectorDays) q.set('sectorDays',state.sectorDays)
      if (state.group) q.set('group',state.group)
      if (state.subject) q.set('subject',state.subject)
      if (state.basis) q.set('basis',state.basis)
      if (state.sessions) q.set('sessions',state.sessions)
    } else if (page==='replay' && focus==='similar') {
      if (state.matchDate!=null) q.set('date',state.matchDate)
      if (state.btcOnly) q.set('mode','btc')
      else if (state.relative) q.set('mode','relative')
    } else if (['graph','replay','calendar'].includes(page)) {
      if (scenarioRoute(page,focus)) {
        if (state.node) q.set('node',state.node)
        if (state.reverse) q.set('direction','reverse')
      }
      if (state.span && !releaseRoute(page,focus)) q.set('span',state.span)
      const chosen=hypothesis(state.hypothesis) || (state.lower?'lower':null)
      if (chosen && cpiCaseOn(page,focus)) q.set('hypothesis',chosen)
    }
  }
  return '#' + page + (focus ? '/' + encodeURIComponent(focus) : '') + (q.size ? '?' + q : '')
}

export const visibleAssets = state => state.assets.filter(key => !state.hidden.includes(key))

export function patchComparison(state,patch) {
  const next={...state,...patch}
  if (next.days!==state.days || next.assets.join()!==state.assets.join() || next.through!==state.through) {
    if (!Object.hasOwn(patch,'chartFrom')) delete next.chartFrom
    if (!Object.hasOwn(patch,'chartTo')) delete next.chartTo
  }
  if (!Object.hasOwn(patch,'pairDays') &&
      visibleAssets(next).slice(0,2).join()!==visibleAssets(state).slice(0,2).join()) delete next.pairDays
  return next
}

export function removeAsset({assets,hidden},key) {
  const remaining=assets.filter(k=>k!==key)
  // If the last visible item is removed, show only the first survivor.
  const reveal=remaining.every(k=>hidden.includes(k)) ? remaining[0] : null
  return {assets:remaining,hidden:hidden.filter(k=>k!==key && k!==reveal)}
}

export function throughDate(series,keys,date) {
  if (!date) return series
  const selected={...series}
  for (const key of keys) {
    const s=Object.hasOwn(series,key) && series[key]
    if (Array.isArray(s?.points)) selected[key]={...s,points:s.points.filter(([stamp])=>stamp<=date)}
  }
  return selected
}

// Keep the comparison in the URL, including on intervening routes. Range changes
// replace the current entry. Page changes keep native Back/Forward semantics.
export function createRouter(React, pages) {
  return function useRoute(series,loading) {
    // Stamp the current entry when the router mounts, not when views are created.
    const [{hash,entry,spot,sameAddress},setRoute]=React.useState(()=>syncVisit('init'))
    const [name,focus,query]=readRoute(hash)
    const page = Object.hasOwn(pages, name) ? name : 'home'
    const known=React.useRef(new Set())
    const navigationTurn=React.useRef(0)
    const valid=key=>isKnownMarketSeries(key,series,known.current)
    const selection=comparisonState(page,focus,query,series,known.current)
    React.useLayoutEffect(()=>rememberMarketSeries(known.current,series),[series])
    React.useLayoutEffect(() => {
      const sync = event => {
        // navigate() publishes this synchronous fragment visit after the new
        // entry has its state. Later native Back/Forward remains observable.
        if (writingNativeFragment()) return
        const next=syncVisit(event.type)
        setRoute(current=>current.entry===next.entry && current.hash===next.hash ? current : next)
      }
      // popstate also fires for two visits to the same metric URL.
      window.addEventListener('popstate',sync)
      window.addEventListener('hashchange',sync)
      return () => {
        window.removeEventListener('popstate',sync)
        window.removeEventListener('hashchange',sync)
      }
    }, [])
    const anchor=spot && !spot.collection ? entry+' '+spot.key : sameAddress && !spot ? entry+' heading' : null
    const guard=useRestoreGuard(React,anchor)
    React.useLayoutEffect(()=>{
      if (hash!==location.hash || entry!==visitIdentity()) return
      const learning=studyReturn()?.spot
      const latest=learning ?? history.state?.tidalSpot
      const matched=spot && !spot.collection && latest?.key===spot.key
      const state=guard.current
      // A verified, static learning origin is rendered before the feed
      // arrives. Give it native keyboard order in this commit, not on sync.
      // Use the exact recovered spot, not a similarly named history marker.
      const staticStudy=page==='learn' && !!learning && spot===learning
      if (staticStudy && state?.learnRestored) return
      // A filter/selection can clear a data-dependent anchor during startup.
      if (matched && (staticStudy || !loading) && restoreVisit(latest,state)) {
        if (staticStudy) state.learnRestored=true
        return
      }
      const revisit=matched && !loading
      if ((revisit || (sameAddress && !spot)) && !history.state?.evidenceLink && document.activeElement===document.body) {
        const heading=page==='story' ? document.querySelector('.viewport h1[data-page-title]') ||
          document.querySelector('header.top .storyContext') : document.querySelector('header.top h1')
        if (heading && mayRestore(guard.current,heading)) focusRouteHeading(heading,guard.current)
      }
    },[hash,entry,spot,sameAddress,loading,page])
    function update(patch) {
      navigationTurn.current++
      const next = patchComparison(selection,patch)
      Object.assign(next,basket(next.assets,next.hidden,valid,selection.assets))
      const asset = page === 'cross' && focus!=='sectors' ? visibleAssets(next)[1] || ''
        : page==='graph' && patch.scene ? patch.scene : focus
      const hash = routeHash(page, asset, next)
      if (!saveVisit({tidalSpot:null},hash)) location.hash=hash
      setRoute(syncVisit('replace'))
    }
    function navigate(target, id = '', patch, key, reportArrival=false, learning) {
      const turn=++navigationTurn.current
      let next = query || page === 'cross' || target === 'cross' ? selection : null
      const sectors=target==='cross' && id==='sectors'
      if (target === 'cross' && !sectors && id && !patch && valid(id)) {
        next = patchComparison(selection,{assets:['btc',id==='btc'?'nasdaq':id],hidden:[],through:null})
      }
      if (patch) next = patchComparison(selection,patch)
      if (next) next={...next,...basket(next.assets,next.hidden,valid,selection.assets)}
      if (next && target==='graph' && page==='graph') {
        // The sidebar starts a fresh scenario, not the nth node of a different one.
        next={...next,node:0,reverse:false}
      }
      if (next && !carryHypothesis(page,focus,target,id,key)) next={...next,hypothesis:null,lower:false}
      if (target === 'cross' && !sectors) id = visibleAssets(next)[1] || ''
      const hash = routeHash(target, id, next)
      // In-place symbol changes keep the original list's return entry and
      // never create a chain of charts to traverse on the way back.
      if(page==='market-stock'&&target===page&&key==='change-public-symbol'&&stockDirectoryRecord(id)){
        if(!saveVisit({tidalSpot:null},hash))location.hash=hash
        setRoute(syncVisit('replace'))
        return
      }
      // Freeze an implicit latest analog date only when inspecting a case.
      const source=key?.startsWith('match:') && !selection.matchDate
        ? routeHash(page,focus,{...selection,matchDate:key.split(':')[1]}) : undefined
      const study=reportArrival && page==='learn' && learning && key
      const prepared=study && prepareStudyVisit(key,hash,learning.puzzle??null)
      const from=!study && key && rememberVisit(page,key,source)
      if (from && releaseRoute(page,focus)) from.release=focus.slice(8)
      if (from && page==='market-stock' && sectors && key==='stock-sector:'+focus) from.stock=focus
      if (from && page==='cross' && focus==='sectors' && key==='sector-context') from.sectorContext=true
      const start=location.hash, currentEntry=visitIdentity()
      const newVisit=start!==hash || !!from
      const stillWanted=()=>turn===navigationTurn.current
      let pushed=false
      if (newVisit) {
        const origin=from ? {tidalFrom:from} : null
        if (reportArrival) pushed=pushVisit(origin,hash,stillWanted)
        else pushVisit(origin,hash)
      }
      // Leave native restoration a readable source position. A navigation
      // that was canceled or diverted must not reset that page's scroll.
      const arrived=!newVisit || ((!reportArrival || pushed) && location.hash===hash &&
        (start!==hash || visitIdentity()!==currentEntry))
      const ownedEntry=visitIdentity()
      if (prepared) {
        if (pushed && arrived && stillWanted() && location.hash===hash) completeStudyVisit(prepared)
        else cancelStudyVisit(prepared)
      }
      if (arrived && (!reportArrival || stillWanted()) &&
          (!prepared || (location.hash===hash && visitIdentity()===ownedEntry))) window.scrollTo(0,0)
      const visited=syncVisit('push')
      setRoute(visited)
      // This receipt is local to a caller's actual navigation. Do not
      // carry the search intent in history or hand it to a superseding go.
      if (reportArrival && arrived && stillWanted() && visited.hash===hash && visited.entry &&
          (!newVisit || visited.entry!==currentEntry))
        return {hash:visited.hash,entry:visited.entry}
    }
    function selectIndicator(id) {
      if (page!=='atlas' || id===focus) return
      navigationTurn.current++
      const {atlasGroup,atlasQuery}=history.state?.tidalView || {}
      const hash=routeHash('atlas',id,query ? selection : null)
      const entry=visitIdentity()
      const origin=rememberVisit('atlas',atlasEntryAnchor(id))
      pushVisit({atlasChoice:id,tidalFrom:origin ?? {page:'atlas',entry},tidalView:{atlasGroup,atlasQuery}},hash)
      setRoute(syncVisit('push'))
    }
    return {page, focus, hash, entry, selection, query, update, navigate, selectIndicator}
  }
}

export function metricMode(key, series) {
  if (key === 'etf' || key.endsWith('Flow')) return 'level'
  return series?.unit === '%' || series?.unit === 'bp' || series?.points?.some(([,v]) => v <= 0) ? 'diff' : 'ret'
}

export function paired(series, keys, {days, pairDays, window, lag}) {
  const {dates, values} = common(keys.map(key => series[key]), pairDays || days)
  const modes = keys.map(key => metricMode(key, series[key]))
  const {positions,...result}=association(values[0] || [], values[1] || [], window, lag, modes[1], modes[0], true)
  const first=positions[0], last=positions.at(-1)
  // association() records transformed indices. Returns and differences
  // use rows i and i+1; a flow uses only the observation at i+1.
  const spans=first ? first.map((start,i)=>[
    dates[start+(modes[i]==='level'?1:0)],dates[last[i]+1]
  ]) : []
  const rollingDates=dates.filter((_,i)=>Number.isFinite(result.rolling[i]))
  return {...result,dates,modes,spans,rollingDates}
}

export function rangeSuggestion(series, keys, state) {
  for (const [days, name] of ranges) {
    if (days <= (state.pairDays || state.days)) continue
    const result = paired(series, keys, {...state, pairDays:days})
    if (result.rolling.some(Number.isFinite)) return {days, name, count: result.count}
  }
}

export function calendarValues(event, now) {
  const missing = v => v == null || String(v).trim() === ''
  const qualitative = ['etp24', 'tariff'].includes(event.id)
  const pending = Date.parse(event.iso) > now
  const forecast = missing(event.forecast) ? qualitative ? '不适用' : '未收录' : event.forecast
  const result = missing(event.result) ? pending ? '未公布' : '未收录' : event.result
  const delta = !missing(event.delta) ? event.delta : missing(event.forecast) || qualitative
    ? '不适用' : pending && missing(event.result) ? '未公布' : '未收录'
  return {forecast, result, delta}
}

export function dailyQuote(series) {
  const day = series.points.at(-1)?.[0]
  const prior = series.points.at(-2)?.[0]
  const stamp = series.asOf
  const time = stamp?.includes('T') && Number.isFinite(Date.parse(stamp))
    ? bj(stamp, true) + ' 北京时间' : '报价时刻未收录'
  const retrieved = series.retrievedAt || stamp
  // A quote from the observation day cannot establish a final close. In
  // particular, a cached quote does not become final at the next midnight.
  const intraday = retrieved?.includes('T') && Number.isFinite(Date.parse(retrieved))
    && new Date(retrieved).toISOString().slice(0,10) === day
  const status = intraday ? '采集时未收盘' : '收盘状态未确认'
  return {day, prior, time, status}
}

export function replayAxis(axis, candles) {
  const prices = candles.flatMap(row => row.slice(1)).filter(Number.isFinite)
  const step = (Math.max(...prices) - Math.min(...prices)) / axis.splitNumber
  // ECharts rounds to a nearby interval. Retain guard digits for that rounding
  // and render full prices rather than rounding adjacent ticks to thousands.
  const digits = step > 0 ? Math.min(12, Math.max(2, 2 - Math.floor(Math.log10(step)))) : 8
  const format = new Intl.NumberFormat('en-US', {maximumFractionDigits: digits})
  return {...axis, axisLabel: {...axis.axisLabel, fontSize: 12, color: '#b8c8da',
    hideOverlap: true, formatter: value => format.format(value)}}
}
