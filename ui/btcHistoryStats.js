import {validDay} from './freshness.js'

const factors=new Set(['real','usd','nasdaq','etf','etfTftc','stable','netflow','oi','fear'])

function reading(row,key) {
  const cell=row && Object.hasOwn(row,key) && row[key]
  return cell && Object.hasOwn(cell,'issue') && cell.issue==='' &&
    Object.hasOwn(cell,'value') && Number.isFinite(cell.value) ? cell.value : null
}

export function btcHistoryDirection(row,id) {
  if (!factors.has(id)) return 'missing'
  const btc=reading(row,'btc'), factor=reading(row,id)
  if (btc===null || factor===null) return 'missing'
  if (btc===0 || factor===0) return 'flat'
  return Math.sign(btc)===Math.sign(factor) ? 'same' : 'opposite'
}

export function btcHistoryStats(rows,id) {
  const counts={total:0,available:0,same:0,opposite:0,flat:0,missing:0}
  if (!Array.isArray(rows)) return counts
  counts.total=rows.length
  for (const row of rows) counts[btcHistoryDirection(row,id)]++
  counts.available=counts.same+counts.opposite+counts.flat
  return counts
}

export function btcHistoryDate(rows,selected) {
  if (!Array.isArray(rows)) return ''
  let latest=''
  for (const row of rows) {
    const date=row?.date
    if (!validDay(date)) continue
    if (date===selected) return date
    if (!latest) latest=date
  }
  return latest
}
