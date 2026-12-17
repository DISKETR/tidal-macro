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

// This is the only shape allowed into history. The submission identifier
// can locate a snapshot in this document; it never serializes the note.
function disclosureRecord(reveal) {
  if (reveal?.mode==='browse') return {mode:'browse'}
  const direction=hypothesis(reveal?.direction)
  const signals=selectedSignals(reveal?.signals)
  if (reveal?.mode!=='trained' || !direction || signals.length!==2) return null
  const id=reveal.submissionId
  return Number.isSafeInteger(id) && id>0
    ? {mode:'trained',direction,signals,submissionId:id} : {mode:'trained',direction,signals}
}

// Do not restore from a shared URL or a new document (including refresh).
// Acceptance must belong to the exact case and attempt that revealed it.
export function restoreTraining(payload,eventId,attempt,documentId) {
  if (!payload || payload.eventId!==eventId || payload.attempt!==attempt ||
      payload.documentId!==documentId || !documentId) return null
  return disclosureRecord(payload.reveal)
}

// A reveal can travel only along explicit drill-downs of this practice.
// Attempts are scoped to a chain in this document, not to the event ID.
export function createTrainingChains(documentId) {
  const active=new Map()
  const privateSubmissions=new WeakMap()
  let sequence=0, submissionSequence=0
  function enter(eventId,saved) {
    const prior=active.get(saved?.chainId)
    if (prior && prior.eventId===eventId && saved.eventId===eventId &&
        saved.documentId===documentId) return prior
    const chain={id:++sequence,eventId,attempt:0}
    active.set(chain.id,chain)
    return chain
  }
  function capture(chain,reveal=null,choice=null) {
    return {chainId:chain.id,eventId:chain.eventId,documentId,attempt:chain.attempt,
      reveal:disclosureRecord(reveal),choice:hypothesis(choice)}
  }
  function matches(chain,saved) {
    return active.get(chain.id)===chain && saved?.chainId===chain.id &&
      saved.documentId===documentId && saved.eventId===chain.eventId && saved.attempt===chain.attempt
  }
  function restore(chain,saved) {
    if (!matches(chain,saved)) return null
    const reveal=restoreTraining(saved,chain.eventId,chain.attempt,documentId)
    return reveal?.submissionId && !submission(chain,reveal) ? null : reveal
  }
  function submit(chain,reveal,text) {
    const record=disclosureRecord(reveal)
    if (active.get(chain.id)!==chain || record?.mode!=='trained' || typeof text!=='string' || !text.trim()) return null
    let entries=privateSubmissions.get(chain)
    if (!entries) privateSubmissions.set(chain,entries=new Map())
    const submissionId=++submissionSequence
    // Separate submissions in linked entries can coexist even in the
    // same attempt, until the reader explicitly starts a new attempt.
    entries.set(submissionId,Object.freeze({attempt:chain.attempt,direction:record.direction,
      signals:Object.freeze([...record.signals]),text}))
    return {...record,submissionId}
  }
  function submission(chain,reveal) {
    const item=privateSubmissions.get(chain)?.get(reveal?.submissionId)
    return active.get(chain.id)===chain && item?.attempt===chain.attempt &&
      reveal.mode==='trained' && reveal.direction===item.direction && reveal.signals?.length===item.signals.length &&
      item.signals.every((signal,i)=>signal===reveal.signals[i]) ? item : null
  }
  function restart(chain) {
    privateSubmissions.delete(chain)
    chain.attempt++
  }
  const restoreChoice=(chain,saved)=>matches(chain,saved) ? hypothesis(saved.choice) : null
  return {enter,capture,restore,restoreChoice,submit,submission,restart}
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

const limits={
  fed:'这里只能核对价格，不能验证短端利率、美元或信用利差。',
  etf:'K 线不能核实基金份额、申赎净流量或投资者身份。',
  oi:'K 线没有持仓量、订单簿或逐笔强平量，不能核实清算链。',
  hike:'不能从这一图判断政策指引、实际利率或美元路径。',
  cool:'不能核实经济增长、美元或现货 ETF 申赎。',
  priced:'不能由事后走势证明消息前已计价。',
  cpi:'K 线不替代 CPI 公告，也不能核实同期利率预期。'
}
export function analogyScope(topic,reverse,caseId) {
  return {key:'replay-analogy:'+topic+':'+(reverse?'reverse':'forward')+':'+caseId,
    limit:Object.hasOwn(limits,topic)?limits[topic]:'无法用单个价格序列核实其他变量。'}
}
