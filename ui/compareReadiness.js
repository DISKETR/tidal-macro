// Consumers use exact unit and source declarations (notably "%").
// Reject noncanonical outer whitespace, including Unicode space and BOM,
// rather than silently changing a declaration or admitting a different mode.
const edgeWhitespace=/^[\p{White_Space}\uFEFF]|[\p{White_Space}\uFEFF]$/u
const declared=value=>typeof value==='string' && value.length>0 && !edgeWhitespace.test(value)

// feeds/market.py binds cpi to CUUR0000SA0 and publishes year-over-year
// changes in percent, dated to the first of the statistical month. A
// different unit, series, cadence or source link cannot authorize a
// different transformation. Do not normalize or replace the supplied data.
export const isCpiMonthStart=date=>typeof date==='string' && /^\d{4}-(?:0[1-9]|1[0-2])-01$/.test(date)

const cpiCode='CUUR0000SA0'
const cpiDeclaration={
  unit:'%',frequency:'月度',source:'BLS · '+cpiCode,
  url:'https://data.bls.gov/timeseries/'+cpiCode,
}
const comparisonMetadata=(key,item)=>key==='cpi'
  ? Object.entries(cpiDeclaration).every(([field,expected])=>item[field]===expected)
  // A generic series must still declare its measurement, e.g. a ratio in 倍.
  : ['unit','frequency','source'].every(field=>declared(item[field]))

function observationRow(row) {
  if(!Array.isArray(row) || typeof row[0]!=='string' || !/^\d{4}-\d\d-\d\d$/.test(row[0]) ||
    !Number.isFinite(row[1])) return false
  const timestamp=Date.parse(row[0])
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0,10)===row[0]
}

// Comparison passes verified history; the rate view also checks raw records.
// In either case no accepted array row means no calculable mode, even if
// metadata names a unit.
export function comparisonIssues(series,keys) {
  const missing=[], metadata=[]
  for(const key of keys) {
    const item=series[key]
    if (!Array.isArray(item?.points) || !item.points.some(row=>
      observationRow(row) && (key!=='cpi' || isCpiMonthStart(row[0])))) missing.push(key)
    else if (!comparisonMetadata(key,item)) metadata.push(key)
  }
  return {missing,metadata}
}

export function comparisonIssueText({missing,metadata},name,subject) {
  const labels=keys=>keys.map(name).join('、')
  const pieces=[]
  if (missing.length) pieces.push(subject+'缺少 '+labels(missing)+' 的有效读数')
  if (metadata.length) pieces.push(labels(metadata)+' 的单位、频率或来源缺失或不规范，口径待核实')
  return pieces.join('；')
}

// An explicit source/measurement unit can still describe an empty series.
// This is a source declaration, not evidence for a transformed reading.
export function comparisonDeclaredUnit(item) {
  return declared(item?.source) && declared(item?.unit) ? item.unit : ''
}

export const pausedPair={count:0,value:NaN,dates:[],rolling:[],spans:[],rollingDates:[]}
