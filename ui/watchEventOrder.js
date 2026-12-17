// Event time remains the display/compatibility clock; an optional original
// provider clock can order public prices without exposing source trade IDs.
const utc=/^(\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?Z$/
function parts(value) {
  if(typeof value!=='string')return null
  const m=utc.exec(value)
  if(!m)return null
  const ms=Date.parse(m[1]+'Z')
  if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,19)!==m[1])return null
  return {second:m[1],ms,digits:m[2]||''}
}
export function eventWindow(q){
  const coarse=parts(q?.eventTime)
  if(!coarse)return null
  const marker=q.eventOrder, exact=parts(marker?.utc)
  const digits=coarse.digits.padEnd(9,'0')
  const accepted=exact && exact.digits.length===9 && exact.second===coarse.second &&
    exact.digits.slice(0,6)===digits.slice(0,6) &&
    Number.isInteger(marker.precision)&&marker.precision>=0&&marker.precision<=9&&
    /^0*$/.test(exact.digits.slice(marker.precision))
  const start=BigInt(coarse.ms)*1000000n+BigInt(accepted?exact.digits:digits)
  const precision=accepted?marker.precision:coarse.digits.length
  return {start,end:start+10n**BigInt(9-precision),marker:accepted?marker:null}
}
export function eventRelation(next,previous) {
  if(!next||!previous)return null
  if(next.end<=previous.start)return -1
  if(previous.end<=next.start)return 1
  return 0 // overlap does not resolve the order of different executions
}
