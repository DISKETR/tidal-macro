import assert from 'node:assert/strict'

export const frozenMarketTag='<script id="tidal-market" type="application/json">'
export const frozenMarketPackedSHA256='d7f729bbf0e4951acc84800a1b382d74fff3317333e31b848515e45330024ab7'
export const frozenMarketDecodedSHA256='5a4d2b5fd3366e6f380e10894d091bacfe1ad15478e28a592d4011c2ace064cb'
const codec='tidal-market-date-ref'
const format=2

function contentBounds(html) {
  assert.equal(html.split(frozenMarketTag).length,2,'expected one embedded market script')
  const from=html.indexOf(frozenMarketTag)+frozenMarketTag.length
  const to=html.indexOf('</script>',from)
  assert(to>=from,'missing embedded market closing tag')
  return [from,to]
}

export function frozenMarketPayload(html) {
  const [from,to]=contentBounds(html)
  return html.slice(from,to)
}

// Independent fixture oracle: slice each date/value block then flatten, rather
// than use the production decoder. Never derive offline evidence from the live store.
export function decodeFrozenMarketFixture(packed) {
  assert(Array.isArray(packed)&&packed.length===5&&packed[0]===codec&&packed[1]===format)
  const [,,dates,keys,data]=packed
  assert(Array.isArray(dates)&&Array.isArray(keys)&&new Set(keys).size===keys.length)
  const copy=structuredClone(data)
  for (const id of keys) {
    assert(Object.hasOwn(copy.series,id))
    const item=copy.series[id]
    const [runs,values]=item.points
    assert(Array.isArray(runs)&&runs.length%2===0&&Array.isArray(values))
    let pos=0
    const rows=[]
    for(let i=0;i<runs.length;i+=2) {
      const first=runs[i],amount=runs[i+1]
      assert(Number.isSafeInteger(first)&&first>=-1&&Number.isSafeInteger(amount)&&amount>0)
      const block=values.slice(pos,pos+amount)
      assert.equal(block.length,amount)
      if (first===-1) rows.push(block)
      else {
        const labels=dates.slice(first,first+amount)
        assert.equal(labels.length,amount)
        rows.push(labels.map((date,j)=>[date,block[j]]))
      }
      pos+=amount
    }
    assert.equal(pos,values.length)
    item.points=rows.flat()
  }
  const encoded=new Set(keys)
  for (const [id,item] of Object.entries(copy.series)) {
    if (encoded.has(id) || !item || !Object.hasOwn(item,'points')) continue
    const slot=item.points
    assert(slot && typeof slot==='object' && !Array.isArray(slot))
    assert.deepEqual(Object.keys(slot),['literal'])
    item.points=slot.literal
  }
  return copy
}

export function readFrozenMarket(html) {
  return decodeFrozenMarketFixture(JSON.parse(frozenMarketPayload(html)))
}

function usableDateRow(row) {
  if (!Array.isArray(row)||row.length!==2||typeof row[0]!=='string'||!/^\d{4}-\d\d-\d\d$/.test(row[0])) return false
  const t=Date.parse(row[0])
  return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===row[0]
}

// Tool for controlled fixture inputs only. Grow runs over the sorted observed
// dictionary, not calendar arithmetic. Out-of-shape rows are literal values.
export function packFrozenMarket(data) {
  const output=structuredClone(data)
  const validByKey=new Map()
  const labels=new Set()
  for (const [id,item] of Object.entries(output.series)) {
    if (!item||!Object.hasOwn(item,'points')) continue
    const suitable=Array.isArray(item.points)?item.points.map(usableDateRow):[]
    if (!suitable.some(Boolean)) {
      item.points={literal:item.points}
      continue
    }
    suitable.forEach((valid,j)=>{if(valid)labels.add(item.points[j][0])})
    validByKey.set(id,suitable)
  }
  const dates=[...labels].sort(), keys=[...validByKey.keys()]
  const lookup=new Map(dates.map((date,index)=>[date,index]))
  for (const [id,suitable] of validByKey) {
    const item=output.series[id]
    const rows=item.points
    let last=null
    const runs=[], values=[]
    for (let i=0;i<rows.length;i++) {
      const k=suitable[i]?lookup.get(rows[i][0]):-1
      values.push(k===-1?rows[i]:rows[i][1])
      if (k===last) runs[runs.length-1]++
      else runs.push(k,1)
      last=k===-1?-1:k+1
    }
    item.points=[runs,values]
  }
  return [codec,format,dates,keys,output]
}

function stringify(value) {
  if (Object.is(value,-0)) return '-0'
  if (typeof value==='number'&&!Number.isFinite(value)) throw new TypeError('Expected finite JSON number')
  if (Array.isArray(value)) return '['+value.map(stringify).join(',')+']'
  if (value&&typeof value==='object') return '{'+Object.keys(value).map(key=>JSON.stringify(key)+':'+stringify(value[key])).join(',')+'}'
  const text=JSON.stringify(value)
  if (text===undefined) throw new TypeError('Expected JSON data')
  return text
}

export function serializeFrozenMarket(packed) {
  return stringify(packed).replace(/[<\u2028\u2029]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'))
}

export function rewriteFrozenMarketPayload(html,packed) {
  const [from,to]=contentBounds(html)
  return html.slice(0,from)+serializeFrozenMarket(packed)+html.slice(to)
}

export function rewriteFrozenMarket(html,data) {
  return rewriteFrozenMarketPayload(html,packFrozenMarket(data))
}
