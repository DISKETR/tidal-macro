import {stamp} from './closed.js'

// Report sources accept arbitrary ISO fractional precision. Give the native
// parser only milliseconds: some engines misplace long fractions with leading
// zeros. Retain the full digits for the report admission check, never the hash.
export function reportSourceClock(value) {
  const iso=typeof value==='string' &&
    /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)\.(\d+)(Z|[+-]\d\d:\d\d)(?![\s\S])/.exec(value)
  const fraction=iso?.[2] || ''
  // Only exact 24:00 can stand for the following midnight.
  if (iso && iso[1].slice(11,13)==='24' && /[1-9]/.test(fraction)) return
  const millis=stamp(fraction.length>3 ? iso[1]+'.'+fraction.slice(0,3)+iso[3] : value)
  if (Number.isFinite(millis)) return {millis,fraction}
}

// Compare original source clocks at full recorded precision. The leading
// milliseconds are absolute (offset already applied); remaining fractional
// digits are ordered lexically after removing equivalent trailing zeros.
export function compareReportClocks(first,second) {
  const a=reportSourceClock(first), b=reportSourceClock(second)
  if (!a || !b) return undefined
  if (a.millis!==b.millis) return a.millis<b.millis?-1:1
  const tail=x=>x.fraction.slice(3).replace(/0+$/,'')
  const x=tail(a), y=tail(b)
  return x===y?0:x<y?-1:1
}

// The Pages workflow compares source clocks using datetime.fromisoformat:
// ISO input time and offset must be real, and fractional digits after the
// sixth are only dropped for its derived freshAt selection. Leave the
// ordinary report reader and full-precision cutoff comparisons unchanged.
const workflowClock=/^(?!0000-)\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)(?![\s\S])/
export function workflowReportMicros(value) {
  if (typeof value!=='string' || !workflowClock.test(value)) return
  const parsed=reportSourceClock(value)
  if (parsed) return BigInt(parsed.millis)*1000n+BigInt(parsed.fraction.slice(3,6).padEnd(3,'0'))
}
