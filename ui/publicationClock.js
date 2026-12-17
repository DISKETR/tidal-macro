import {stamp} from './closed.js'

export const publicationGrace=120000

export function originClock(header) {
  const served=Date.parse(header)
  return Number.isFinite(served) && new Date(served).toUTCString()===header ? served : NaN
}

export function publicationLimit(header) {
  const origin=originClock(header)
  return Number.isFinite(origin)?origin+publicationGrace:Infinity
}

// A single canonical Date bounds its current response, not absolute time
// forever. Keep unmatched evidence until a later byte-verified pair can
// jointly disprove it. Both lanes use the same grace, never their sum.
export function planPublication(previous,built,serverDate,{otherDate,identity,strong=true}={}) {
  const cap=publicationLimit(serverDate)
  const candidate=stamp(built)
  if (!Number.isFinite(candidate)) return {clock:previous,attested:false,correcting:false,cap,priorCap:Infinity}
  if (candidate>cap) throw Error('Invalid publication clock')
  const peer=publicationLimit(otherDate)
  const observed=Number.isFinite(cap)
  const agreed=Math.min(cap,peer)
  const paired=strong && observed && Number.isFinite(peer) && candidate<=agreed
  const pairHistory=previous?.pairCap ?? -Infinity
  const singleHistory=previous?.singleCap ?? -Infinity
  const crossHistory=previous?.secondary ?? -Infinity
  // The lower bound of a verified pair can support past witnesses. For
  // removal, both current clocks must exclude a witness, not just one.
  const priorCap=observed ? paired ? Math.max(cap,peer,pairHistory,crossHistory) :
    Math.max(cap,pairHistory,singleHistory,crossHistory) : Infinity
  const pending=previous?.pending
  let plausible=pending
  while (plausible && plausible.time>priorCap) plausible=plausible.previous
  const hard=previous?.hard
  const floor=Math.max(hard ?? -Infinity,plausible?.time ?? -Infinity)
  if (candidate<floor) {
    const error=Error('Older report publication')
    if (observed && floor>cap) error.clockConflict=true
    throw error
  }
  const exact=identity && previous?.receipt?.identity===identity &&
    previous.receipt.time===candidate && previous.receipt.attested
  const conflicted=observed && Number.isFinite(peer) && candidate>agreed
  const attested=!conflicted && (observed || !!exact)
  const olderSingle=previous?.singleReceipt
  const single=strong && observed && !Number.isFinite(peer) && !!identity
  const distinct=single && olderSingle && candidate>olderSingle.time && identity!==olderSingle.identity
  // Two completed, distinct releases may support this particular build if
  // it fits both clocks. Their common range cannot lend time to a future
  // candidate. A repeated body, even retagged with a new build, cannot vote.
  const supported=distinct && candidate<=Math.min(cap,olderSingle.cap)
  const confirming={
    hard:paired?candidate:hard,
    confirmed:attested?candidate:previous?.confirmed,
    pairCap:paired?Math.max(pairHistory,agreed):previous?.pairCap,
    singleCap:paired?undefined:observed?Math.max(singleHistory,cap):previous?.singleCap,
    singleReceipt:paired?undefined:single && (!olderSingle || distinct) ? {identity,time:candidate,cap} : olderSingle,
    secondary:paired?undefined:supported?Math.max(crossHistory,candidate):previous?.secondary,
    pending:paired?undefined:plausible?.time===candidate || hard===candidate ? plausible :
      {time:candidate,previous:plausible},
    tentative:attested?undefined:true,
    receipt:identity?{identity,time:candidate,attested}:undefined
  }
  return {clock:confirming,attested,observed,paired,correcting:plausible!==pending,cap,priorCap,
    priorBuilt:Number.isFinite(floor)?new Date(floor).toISOString():undefined}
}
