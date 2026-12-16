// A forecast is explicit. In particular an unset choice is not a higher CPI
// prediction, and the neutral choice says nothing about the price direction.
export const hypotheses=Object.freeze({
  higher:'高于预期',same:'符合预期',lower:'低于预期'
})

export const cpiSignals=Object.freeze([
  '政策利率预期','美债 2 年期收益率','美元指数','纳斯达克综合指数','BTC/USDT'
])

export const hypothesis=value=>typeof value==='string' && Object.hasOwn(hypotheses,value) ? value : null

export function selectedSignals(values) {
  return Array.isArray(values) ? [...new Set(values.filter(v=>cpiSignals.includes(v)))].slice(0,2) : []
}

export function trainingReadiness(choice,note,signals) {
  const direction=hypothesis(choice)
  const signalCount=selectedSignals(signals).length
  const hasReason=typeof note==='string' && !!note.trim()
  const unmet=[
    !direction && '选择一种预判',
    !hasReason && '写下预判依据与失效条件',
    signalCount!==2 && '选择两个核验信号'
  ].filter(Boolean)
  return {ready:!unmet.length,direction,signalCount,hasReason,unmet}
}

export function openTraining(mode,choice,note,signals,released) {
  if (!released) return null
  if (mode==='browse') return {mode}
  const state=trainingReadiness(choice,note,signals)
  if (mode!=='trained' || !state.ready) return null
  return {mode,direction:state.direction,signals:selectedSignals(signals)}
}

// Do not restore from a shared URL or a new document (including refresh).
// Acceptance must belong to the exact case and attempt that revealed it.
export function restoreTraining(payload,eventId,attempt,documentId) {
  if (!payload || payload.eventId!==eventId || payload.attempt!==attempt ||
      payload.documentId!==documentId || !documentId) return null
  if (payload.reveal?.mode==='browse') return {mode:'browse'}
  const direction=hypothesis(payload.reveal?.direction)
  const signals=selectedSignals(payload.reveal?.signals)
  return payload.reveal?.mode==='trained' && direction && signals.length===2
    ? {mode:'trained',direction,signals} : null
}

// A reveal can travel only along explicit drill-downs of this practice.
// Attempts are scoped to a chain in this document, not to the event ID.
export function createTrainingChains(documentId) {
  const active=new Map()
  let sequence=0
  function enter(eventId,saved) {
    const prior=active.get(saved?.chainId)
    if (prior && prior.eventId===eventId && saved.eventId===eventId &&
        saved.documentId===documentId) return prior
    const chain={id:++sequence,eventId,attempt:0}
    active.set(chain.id,chain)
    return chain
  }
  function capture(chain,reveal=null,choice=null) {
    return {chainId:chain.id,eventId:chain.eventId,documentId,attempt:chain.attempt,reveal,choice:hypothesis(choice)}
  }
  function matches(chain,saved) {
    return active.get(chain.id)===chain && saved?.chainId===chain.id &&
      saved.documentId===documentId && saved.eventId===chain.eventId && saved.attempt===chain.attempt
  }
  function restore(chain,saved) {
    return matches(chain,saved) ? restoreTraining(saved,chain.eventId,chain.attempt,documentId) : null
  }
  const restoreChoice=(chain,saved)=>matches(chain,saved) ? hypothesis(saved.choice) : null
  return {enter,capture,restore,restoreChoice,restart:chain=>{chain.attempt++}}
}

// Fixed study windows are time around the event; the chart range is a
// separate close-to-close/readout concern and is intentionally accepted here
// only as timestamps (never price interpolation).
export function fixedWindow(iso,minutes) {
  const at=Date.parse(iso)
  if (!Number.isFinite(at) || !Number.isInteger(minutes) || minutes<=0) return
  return {start:at-minutes*60000,event:at,end:at+minutes*60000}
}

export function selectedCloses(bars) {
  return bars.length ? {start:bars[0].end,end:bars.at(-1).end} : null
}
