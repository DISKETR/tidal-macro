// Report moves are already-formatted archival text. This only chooses ink;
// do not change the text shown, exported value, precision, or issue identity.
const signedMove=/^([+−-])\s*((?:\d+|[1-9]\d{0,2}(?:,\d{3})+)(?:\.\d+)?|\.\d+)\s*(?:[%％]|bps?|基点|百分点|个百分点|[MB]|百万美元|美元\/盎司|美元|点)?$/i
export function reportMoveDirection(display) {
  const match=typeof display==='string' && signedMove.exec(display.trim())
  if (!match || !/[1-9]/.test(match[2])) return undefined
  return match[1]==='+' ? 'up' : 'down'
}
