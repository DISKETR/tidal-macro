import {stamp} from './closed.js'

const grace=120000

export function originClock(header) {
  const served=Date.parse(header)
  return Number.isFinite(served) && new Date(served).toUTCString()===header ? served : NaN
}

export function publicationLimit(header) {
  const origin=originClock(header)
  return Number.isFinite(origin)?origin+grace:Infinity
}

// A receipt without Date is useful for ordering, but cannot permanently
// contradict a later genuine origin clock. Keep only small scalar witnesses.
export function planPublication(previous,built,serverDate) {
  const cap=publicationLimit(serverDate)
  const candidate=stamp(built)
  if (!Number.isFinite(candidate)) return {clock:previous,attested:false,correcting:false,cap}
  if (candidate>cap) throw Error('Invalid publication clock')
  // Newest first. A no-Date poll stages one node only for a distinct
  // advance; a later real Date can walk past whichever times it disproves.
  // Never evict an older, still plausible witness by count.
  const tentative=previous?.tentative
  let plausible=tentative
  while (plausible && plausible.time>cap) plausible=plausible.previous
  const floor=Math.max(previous?.confirmed ?? -Infinity,plausible?.time ?? -Infinity)
  if (candidate<floor) throw Error('Older report publication')
  const attested=Number.isFinite(cap)
  const confirming=attested ? {confirmed:candidate} : {
    confirmed:previous?.confirmed,tentative:tentative?.time===candidate ? tentative : {time:candidate,previous:tentative}
  }
  return {clock:confirming,attested,correcting:plausible!==tentative,cap,
    priorBuilt:Number.isFinite(floor)?new Date(floor).toISOString():undefined}
}
