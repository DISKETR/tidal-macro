const record=value=>value!==null && typeof value==='object' && !Array.isArray(value)
const scalar=value=>value==null || typeof value==='string' || typeof value==='number' || typeof value==='boolean'
const clockLabel=value=>value==null || typeof value==='string'
const cacheYears=value=>value==null || typeof value==='string' || Array.isArray(value)
const marketText=['name','source','unit','frequency','delay']
const storyText=['iso','topic','title','raw','source','url','score']
const eventText=['id','iso','title','source','before','topic','url','score','forecast','forecastUrl','result','delta']
const displayable=(row,fields)=>fields.every(key=>scalar(row[key]))

// Reject shapes the consumers cannot iterate, coerce or render. Allow
// missing/empty labels, empty non-BTC series, and gaps in actual readings;
// an admission check must not rewrite them or judge prices and dates.
function marketRows(series) {
  return record(series) && Array.isArray(series.btc?.points) && series.btc.points.length>0 &&
    Object.values(series).every(item=>record(item) && Array.isArray(item.points) &&
      clockLabel(item.asOf) && clockLabel(item.retrievedAt) && cacheYears(item.failedYears) && displayable(item,marketText) &&
      item.points.every(row=>Array.isArray(row) && scalar(row[0]) && scalar(row[1])))
}

function listRows(items,fields) {
  return Array.isArray(items) && items.length>0 &&
    items.every(row=>record(row) && displayable(row,fields))
}

function sourceTiles(sources) {
  // Match the reader's directory fallback. A missing directory means no
  // source tiles; a listed null record can't supply even the URL fallback.
  return Object.values(sources || {}).every(item=>item!=null)
}

function calendarStars(score) {
  if (score==null) return true
  if (typeof score!=='number' && typeof score!=='string') return false
  // Calendar prints the feed grade directly with String.repeat. Keep the
  // existing 0–5 scale, including old numeric/blank strings, without editing
  // the record. News scores are normalized in their own rendering path.
  const level=Number(score)
  return Number.isInteger(level) && level>=0 && level<=5
}

export function readableSnapshotSlices(market,news,calendar) {
  return marketRows(market?.series) && listRows(news?.items,storyText) && listRows(calendar?.items,eventText) &&
    calendar.items.every(event=>calendarStars(event.score)) &&
    sourceTiles(news?.sources) && sourceTiles(calendar?.sources)
}
