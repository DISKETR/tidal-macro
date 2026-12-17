// Choose ink for an already-formatted signed reading. Text which rounded
// to zero (including -0) and missing text carry no direction ink. Plot
// geometry and tooltips still use the untouched raw observations.
const signedMove=/^([+−-])\s*((?:\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?|\.\d+)\s*(?:[%％]|bps?|基点|百分点|个百分点|[MB]|百万美元|美元\/盎司|美元|点)?$/i
export function signedReadingDirection(display) {
  const match=typeof display==='string' && signedMove.exec(display.trim())
  if (!match || !/[1-9]/.test(match[2])) return undefined
  return match[1]==='+' ? 'up' : 'down'
}

export function signedReadingClass(display) {
  const direction=signedReadingDirection(display)
  return direction==='up'?'pos':direction==='down'?'neg':undefined
}
