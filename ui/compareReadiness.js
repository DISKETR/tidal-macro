// Consumers use exact unit and source declarations (notably "%").
// Reject noncanonical outer whitespace, including Unicode space and BOM,
// rather than silently changing a declaration or admitting a different mode.
const edgeWhitespace=/^[\p{White_Space}\uFEFF]|[\p{White_Space}\uFEFF]$/u
const declared=value=>typeof value==='string' && value.length>0 && !edgeWhitespace.test(value)

// Only called on the same verified history used by the comparison. A source
// with no accepted row has no calculable mode, even if it names a unit.
export function comparisonIssues(series,keys) {
  const missing=[], metadata=[]
  for(const key of keys) {
    const item=series[key]
    if (!item?.points?.some(row=>Number.isFinite(row?.[1]))) missing.push(key)
    // Every shipped series declares these fields, even dimensionless indexes
    // and ratios ("点", "倍", "分"). An empty field is not a dimensionless marker.
    else if (!['unit','frequency','source'].every(field=>
      declared(item[field]))) metadata.push(key)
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
