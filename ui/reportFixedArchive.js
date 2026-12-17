import {hasPin,matchesRecord,reportLinks,selectArchive} from './evidence.js'
import {hasUnadmittedReportProof} from './reportMarkdown.js'
import {fixedReportArchiveId,fixedReportTag,reportArchiveCatalogue} from './reportArchiveCatalogue.js'
import {sha256Bytes} from './version.js'

const fixedHash=/^[0-9a-f]{64}$/
export const reportSourceUrl=entry=>'https://github.com/DISKETR/tidal-macro/actions/runs/'+entry.source
export const historicalChoices=day=>reportArchiveCatalogue.filter(e=>e.day===day)
export const issuePin=({issued,hash})=>({issued,hash})

function quotePin(entry,key) {
  if (!Object.hasOwn(entry.quotes,key)) return
  const [observed,hash]=entry.quotes[key]
  return {issued:entry.issued,metric:key,observed,hash}
}

function retainedIdentity(day,query) {
  if (!day || !hasPin(query)) return
  const params=new URLSearchParams(query)
  if (params.getAll('hash').length!==1 || !fixedHash.test(params.get('hash'))) return
  for(const entry of reportArchiveCatalogue) {
    if (day!==entry.day) continue
    const pin=params.has('metric')?quotePin(entry,params.get('metric')):issuePin(entry)
    if (matchesRecord(params,pin)) return entry
  }
}

function inertReport(doc,entry) {
  const containers=doc?.querySelectorAll?.('[id="'+fixedReportArchiveId+'"]')
  if (containers?.length!==1) return
  const [box]=containers
  if (box.tagName!=='TEMPLATE' || box.parentElement!==doc.body) return
  const members=Array.from(box.content?.children || [])
  if (members.length!==reportArchiveCatalogue.length || members.some(node=>node.tagName!=='TEMPLATE' ||
      !reportArchiveCatalogue.some(e=>node.id===fixedReportTag(e.hash))) ||
      new Set(members.map(node=>node.id)).size!==members.length) return
  const source=members.find(node=>node.id===fixedReportTag(entry.hash))
  if (source?.content?.childElementCount!==0) return
  const raw=source.content.textContent
  if (typeof raw!=='string' || raw.length>entry.bytes || raw.includes('<')) return
  const bytes=new TextEncoder().encode(raw)
  if (bytes.length!==entry.bytes || sha256Bytes(bytes)!==entry.payloadSha256) return
  const report=JSON.parse(raw)
  if (report?.day!==entry.day || !Array.isArray(report.sections) || report.sections.length!==7 ||
      !Array.isArray(report.metrics) || hasUnadmittedReportProof(report)) return
  const {issue,quotes}=reportLinks(report)
  if (issue?.issued!==entry.issued || issue.hash!==entry.hash || quotes.size!==Object.keys(entry.quotes).length ||
      Object.keys(entry.quotes).some(key=>{
        const expected=quotePin(entry,key), got=quotes.get(key)
        return !got || got.issued!==expected.issued || got.observed!==expected.observed || got.hash!==expected.hash
      })) return
  return report // Closed over by Report; no entry in or change to the Q31 date index.
}

// No DOM access or parse until the ordinary date index has settled and a
// complete identity for one of the two separately reviewed pins misses it.
export function createReportSelection(documentRef=()=>globalThis.document) {
  const remembered=new Map()
  return (reports,day,query,loading=false)=>{
    if (loading) return {}
    const normal=selectArchive(reports,day,query)
    if (normal.report) return normal
    const entry=retainedIdentity(day,query)
    if (!entry) return {}
    if (!remembered.has(entry.hash)) {
      let original
      try {original=inertReport(documentRef(),entry)} catch {}
      remembered.set(entry.hash,original)
    }
    const original=remembered.get(entry.hash)
    if (!original) return {}
    const exact=selectArchive([original],day,query)
    return exact.report?{...exact,retained:entry}:{}
  }
}
