import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readdir,readFile} from 'node:fs/promises'
import {version} from '../ui/version.js'
import {fixedReportArchiveId,fixedReportTag,reportArchiveCatalogue} from '../ui/reportArchiveCatalogue.js'

const directory=new URL('../content/report-editions/',import.meta.url)
const scope=new Map([
  [49699302055,['136.json','2a02bfc011612d6ea354947aa0a4180b2f22167ba050b1d45bcf9aef8cf91c9e']],
  [49701538574,['137.json','18aae8adc2f63950d4e5817ac7ef5f33fce3c8113614aa47c195fd340dd048aa']],
])
const allowedFields=['asOf','chart','created','day','lead','metrics','mode','newsAsOf','note','sections','theme']
const assets=['btc','eth','gold','nasdaq','spx','us10y','usd','vix']
const reportDigest=raw=>createHash('sha256').update(raw).digest('hex')
const entities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}
const escapeHTML=text=>text.replace(/[&<>"']/g,c=>entities[c])

// Compare a strict, exact standalone projection of only the two audited
// issues. Repeat keys, a BOM, whitespace reformatting, any extra data, or a
// divergent pin can never quietly produce a different archival artifact.
export function verifyRetainedReport(bytes,entry) {
  assert(bytes.length===entry.bytes && entry.bytes<=16*1024 && reportDigest(bytes)===entry.payloadSha256,
    'Reviewed report original bytes differ')
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  assert(!/[<\u2028\u2029]/.test(text),'Unexpected markup in the reviewed original')
  const original=JSON.parse(text)
  assert.equal(JSON.stringify(original),text,'Original JSON must be exact and have unique keys')
  assert.deepEqual(Object.keys(original).sort(),allowedFields,'Unexpected report fields')
  assert.equal(original.created,entry.issued,'Report signature time differs')
  assert.equal(original.day,entry.day,'Report day differs')
  const times=[original.asOf,original.newsAsOf,original.created].map(Date.parse)
  assert(times.every(Number.isFinite) && times[0]<=times[2] && times[1]<=times[2] &&
    new Date(times[2]+8*3600000).toISOString().slice(0,10)===entry.day,'Unexpected original time boundary')
  assert.equal(original.sections.length,7)
  assert.equal(original.sections.flatMap(section=>section.rows).length,22)
  assert(original.sections.every(section=>section.rows.every(row=>row.links.every(
    link=>typeof link.url==='string' && link.url.startsWith('https://') && !Object.hasOwn(link,'proof')))),
    'A reviewed legacy report cannot publish new attached proof')
  assert.equal(version('report',original),entry.hash,'Canonical original report pin differs')
  assert.deepEqual(Object.keys(entry.quotes).sort(),assets)
  assert.deepEqual(original.metrics.map(row=>row.key).sort(),assets)
  for(const [metric,pin] of Object.entries(entry.quotes)) {
    assert.equal(original.metrics.find(row=>row.key===metric).date,pin[0],'Original metric observation differs')
    assert.equal(version('metric',[entry.hash,metric]),pin[1],'Canonical original metric pin differs')
  }
  return text
}

export async function buildReportArchive() {
  assert.equal(reportArchiveCatalogue.length,scope.size,'Historical publication is limited to two reviewed reports')
  const names=await readdir(directory)
  assert.deepEqual(names.sort(),[...scope.values()].map(([name])=>name).sort(),'Report archive must not contain extra source material')
  const expectedFields=['bytes','day','hash','issued','payloadSha256','quotes','source']
  const roots=new Set(),runs=new Set(),hashes=new Set()
  let size=0
  const parts=[]
  for(const entry of reportArchiveCatalogue) {
    const [name,reviewedPayload]=scope.get(entry.source) || []
    assert(name && !runs.has(entry.source) && !roots.has(entry.hash),'Conflicting reviewed provenance')
    assert.equal(entry.payloadSha256,reviewedPayload,'Payload has no independent publication admission')
    assert.deepEqual(Object.keys(entry).sort(),expectedFields)
    runs.add(entry.source);roots.add(entry.hash)
    const bytes=await readFile(new URL(name,directory))
    const text=verifyRetainedReport(bytes,entry)
    size+=bytes.length
    for(const h of [entry.hash,...Object.values(entry.quotes).map(q=>q[1])]) {
      assert(!hashes.has(h),'Conflicting original or evidence pin');hashes.add(h)
    }
    // An inert template adds no script. Entity encoding is reversed by
    // the HTML parser; the reader hashes original textContent, not markup.
    parts.push('<template id="'+fixedReportTag(entry.hash)+'">'+escapeHTML(text)+'</template>')
  }
  assert(size<=32*1024,'Reviewed report payload budget exceeded')
  const html='<template id="'+fixedReportArchiveId+'">\n'+parts.join('\n')+'\n</template>'
  assert(Buffer.byteLength(html)<=64*1024,'Reviewed archive markup budget exceeded')
  return html
}
