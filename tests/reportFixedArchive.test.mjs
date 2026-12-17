import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,readdirSync} from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import {buildReportArchive,verifyRetainedReport} from '../scripts/report-archive.mjs'
import {fixedReportArchiveId,fixedReportTag,reportArchiveCatalogue} from '../ui/reportArchiveCatalogue.js'
import {createReportSelection,issuePin} from '../ui/reportFixedArchive.js'
import {retainedEditionNote} from '../ui/reportMarkdown.js'
import {evidenceHref,issueRecord,linkedMetric,reportLinks,selectArchive} from '../ui/evidence.js'
import {sha256Bytes} from '../ui/version.js'
import {readPublishedReport} from '../ui/refresh.js'

const sha=x=>createHash('sha256').update(x).digest('hex')
const payloads=['136','137'].map(n=>readFileSync('content/report-editions/'+n+'.json'))
const reports=payloads.map(b=>JSON.parse(b))
const [A,B]=reports
const C={...B,created:'2026-12-16T02:56:53.307Z',lead:B.lead+'〔受控临时日报测试文字〕'}
const day=A.day
const [a,b]=reportArchiveCatalogue
const base='days=7&assets=btc%2Cnasdaq%2Cgold%2Cusd'
const originalA='#report/2026-12-16?'+base+'&issued=2026-12-16T02%3A11%3A53.536Z&hash=23838133cbf2e463ecfbfd7c5909d30e5f6c6f26478a1e3b33c8eafd00c964b9'
const originalB='#report/2026-12-16?'+base+'&issued=2026-12-16T02%3A26%3A53.307Z&hash=cbcb02de1aeaa7e9e067c38f7d6621b44532bad1dcf3c41f02e54dcad23db218'
const selection={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
const asQuery=hash=>hash.split('?')[1]
const issueQuery=r=>asQuery(evidenceHref('report',r.day,selection,issueRecord(r)))
const allParts=readFileSync('public/index.html','utf8')
const start='<!-- TIDAL_REPORT_ARCHIVE_START -->'
const end='<!-- TIDAL_REPORT_ARCHIVE_END -->'
const region=allParts.split(start)[1].split(end)[0].trim()
const built=allParts.split('/* TIDAL_UI_START */')[1].split('/* TIDAL_UI_END */')[0]
const escaped={'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"}
const inert=new Map([...region.matchAll(/<template id="(tidal-fixed-report-[a-f0-9]{64})">(.*?)<\/template>/gs)]
  .map(([,id,text])=>[id,text.replace(/&(amp|lt|gt|quot|#39);/g,e=>escaped[e])]))

function fakeDom(seen,replacement={},change=()=>{}) {
  const body={}
  const members=[...inert].map(([id,defaultText])=>{
    const text=Object.hasOwn(replacement,id)?replacement[id]:defaultText
    return {id,tagName:'TEMPLATE',content:{childElementCount:0,get textContent(){seen.push(id);return text}}}
  })
  const roots=[{tagName:'TEMPLATE',parentElement:body,content:{children:members}}]
  change(roots,members)
  return {body,querySelectorAll(query){
    assert.equal(query,'[id="'+fixedReportArchiveId+'"]')
    return roots
  },getElementById(){throw Error('Archive must not use external issue IDs')}}
}

test('the generated HTML carries precisely two independently approved originals and no archive source containers',async()=>{
  assert.equal(region,await buildReportArchive())
  assert.equal(inert.size,2)
  assert(!region.includes('<script') && !region.includes('<img'))
  assert.deepEqual(readdirSync('content/report-editions').sort(),['136.json','137.json'])
  assert(allParts.indexOf(end)<allParts.indexOf('/* TIDAL_UI_START */'))
  const expected=[
    '2a02bfc011612d6ea354947aa0a4180b2f22167ba050b1d45bcf9aef8cf91c9e',
    '18aae8adc2f63950d4e5817ac7ef5f33fce3c8113614aa47c195fd340dd048aa',
  ]
  reportArchiveCatalogue.forEach((entry,i)=>{
    assert.equal(payloads[i].length,14547)
    assert.equal(sha(payloads[i]),expected[i])
    assert.equal(sha(inert.get(fixedReportTag(entry.hash))),expected[i])
    assert.deepEqual(issueRecord(reports[i]),issuePin(entry))
  })
  assert.equal(evidenceHref('report',day,selection,issueRecord(A)),originalA)
  assert.equal(evidenceHref('report',day,selection,issueRecord(B)),originalB)
  assert.deepEqual(A.sections,B.sections)
  assert.deepEqual(A.metrics,B.metrics)
  assert.notEqual(A.created,B.created)
  assert.notEqual(A.asOf,B.asOf)
  assert.notEqual(A.newsAsOf,B.newsAsOf)
  assert(!region.includes('original ZIP') && !region.includes('artifact-id') && !region.includes('GITHUB_TOKEN'))
})

test('build rejects changed payloads, repeated keys even with a test-granted transport digest, and literal markup',()=>{
  const checkVariant=(body,expected)=>{
    const bytes=Buffer.from(body)
    assert.throws(()=>verifyRetainedReport(bytes,{...a,bytes:bytes.length,payloadSha256:sha(bytes)}),expected)
  }
  assert.throws(()=>verifyRetainedReport(payloads[1],a),/bytes differ/)
  const raw=payloads[0].toString()
  checkVariant('{"day":"2026-12-16",'+raw.slice(1),/unique keys/)
  checkVariant(raw.replace(A.lead,'</script><img>'),/Unexpected markup/)
  checkVariant(JSON.stringify({...A,lead:'not an original'}),/Canonical original report pin differs/)
})

test('hot, unpinned, loading and unknown routes do not parse an archive, and old link only falls back to exact bytes',()=>{
  const rows=[], resolve=createReportSelection(()=>fakeDom(rows))
  const p=asQuery(originalA)
  assert.equal(resolve([A],day,p).report,A)
  assert.equal(resolve([B],day,base).report,B)
  assert.deepEqual(resolve([B],day,p,true),{})
  assert.deepEqual(resolve([B],day,p+'&hash='+a.hash),{})
  assert.deepEqual(resolve([B],day,p.replace('issued=','Issued=')),{})
  assert.deepEqual(resolve([B],'2026-12-17',p),{})
  assert.deepEqual(resolve([B],day,p.replace(a.hash,'0'.repeat(64))),{})
  assert.deepEqual(resolve([B],day,p.replace(a.hash,b.hash)),{})
  assert.deepEqual(resolve([B],day,p+'&snapshot=other'),{})
  assert.deepEqual(resolve([B],day,p+'&metric=btc'),{})
  assert.deepEqual(rows,[])
  assert.deepEqual(selectArchive([B],day,p),{}) // previous exact URL loss after B
  const fixed=resolve([B],day,p)
  assert.deepEqual(fixed.report,A)
  assert.equal(fixed.retained,a)
  assert.equal(resolve([C],day,p).report,fixed.report)
  assert.deepEqual(rows,[fixedReportTag(a.hash)])
  assert.equal(resolve([C],day,issueQuery(C)).report,C)
  assert.equal(resolve([C],day,base).report,C)
  assert.deepEqual(resolve([B],day,issueQuery(C)),{})
  assert.equal(resolve([B],day,asQuery(originalB)).report,B)
  assert.deepEqual(rows,[fixedReportTag(a.hash)])
})

test('all 16 admitted old evidence links preserve their 8 archived readings and 14 original in-text link instances',()=>{
  const tries=[],resolve=createReportSelection(()=>fakeDom(tries))
  for(const [i,original] of reports.entries()){
    const {issue,quotes}=reportLinks(original)
    assert.equal(quotes.size,8)
    for(const metric of original.metrics){
      const pin=quotes.get(metric.key)
      const selected=resolve([C],day,asQuery(evidenceHref('report',day,selection,pin)))
      assert.deepEqual(selected.metric,metric)
      assert.deepEqual(selected.report,original)
      assert.equal(evidenceHref('report',day,selection,issueRecord(selected.report)),i===0?originalA:originalB)
      assert.equal(resolve([C],day,new URLSearchParams({...pin,hash:reportArchiveCatalogue[1-i].quotes[pin.metric][1]})).report,undefined)
    }
    const refs=original.sections.flatMap(s=>s.rows).flatMap(r=>r.links.map(l=>linkedMetric(original,r,l)).filter(Boolean))
    assert.equal(refs.length,7)
    refs.forEach(metric=>assert.deepEqual(resolve([C],day,new URLSearchParams(quotes.get(metric.key))).metric,metric))
    assert.equal(issue.hash,reportArchiveCatalogue[i].hash)
  }
  assert.equal(tries.length,2)
})

test('a missing/corrupted inert element and a bad quote observation remain unavailable',()=>{
  for(const text of [null,payloads[1].toString(),payloads[0].toString()+' ']) {
    const reads=[],r=createReportSelection(()=>fakeDom(reads,{[fixedReportTag(a.hash)]:text}))
    assert.deepEqual(r([C],day,asQuery(originalA)),{})
    assert.deepEqual(r([C],day,asQuery(originalA)),{})
    assert.equal(reads.length,1)
  }
  const visits=[],r=createReportSelection(()=>fakeDom(visits))
  const quote=reportLinks(A).quotes.get('btc')
  assert.deepEqual(r([C],day,new URLSearchParams({...quote,observed:'2026-12-15'})),{})
  assert.deepEqual(visits,[])
})

test('duplicate, nested or outside archive containers or child elements cannot displace a verified inert record',()=>{
  for(const change of [
    roots=>roots.push(roots[0]),
    roots=>{roots[0].parentElement={}},
    (_r,m)=>{m[0].content.childElementCount=1},
    (_r,m)=>{m[1].id=m[0].id},
    (_r,m)=>{m[0].tagName='SCRIPT'},
  ]){
    const tried=[]
    assert.deepEqual(createReportSelection(()=>fakeDom(tried,{},change))([C],day,asQuery(originalA)),{})
    assert.deepEqual(tried,[])
  }
  // A top-level element claiming A's ID cannot even be consulted; only
  // children inside the single approved inert template are used.
  const tried=[]
  const result=createReportSelection(()=>fakeDom(tried))([C],day,asQuery(originalA))
  assert.deepEqual(result.report,A)
  assert.deepEqual(tried,[fixedReportTag(a.hash)])
})

function shipped({embedded=[],fetch,wireLocation=false,overrides={},versionUrl='version',reportUrl='report'}={}) {
  const handlers=new Map()
  const pieces=[],effects=[], timers=[], blobs=[], downloaded=[], reading=[], reads=[], focused=[]
  let cursor=0, mount=true
  const jsx=(node,props,...children)=>({node,props:props || {},children})
  const React={Fragment:'Fragment',createElement:jsx,useEffect(fn){if(mount)effects.push(fn)},
    useLayoutEffect(){},useRef:current=>({current}),useMemo:fn=>fn(),
    useState(init){
      const pos=cursor++
      if (!(pos in pieces)) pieces[pos]=typeof init==='function'?init():init
      return [pieces[pos],v=>{pieces[pos]=typeof v==='function'?v(pieces[pos]):v}]
    }}
  const document={...fakeDom(reads,overrides),querySelector(){return null},createElement(){return {
    click(){downloaded.push(this.download)}
  }}}
  const loc=new URL(wireLocation?'https://disketr.github.io/tidal-macro/':'file:///tidal-macro/index.html')
  const window={addEventListener(name,fn){handlers.set(name,fn)},removeEventListener(name){handlers.delete(name)},
    scrollTo(...args){focused.push(args)}}
  const history={state:null,replaceState(state,_,url){this.state=state;if(url)loc.hash=new URL(url,loc.href).hash}}
  const ctx={URL:class extends URL{
    static createObjectURL(v){blobs.push(v);return 'blob:fixed-original'}
    static revokeObjectURL(){}
  },URLSearchParams,TextEncoder,TextDecoder,Date,Blob,AbortController,Response,
  setTimeout(fn){timers.push(fn);return fn},clearTimeout(){},setInterval(){},clearInterval(){},
  location:loc,history,window,fetch:fetch || (()=>{throw Error('Unexpected external read')}),
  navigator:{onLine:wireLocation},document}
  const m=vm.runInNewContext(built+';TidalUI',ctx)
  const render=m.createViews({React,indicators:[],links:{},events:m.events,pages:{},replay:{},
    embeddedReports:embedded,reportUrl,reportVersionUrl:versionUrl,ReportIcon(){},CalendarIcon(){},DownIcon(){},
    DownloadIcon(){},ReportChart(){},exportReport(v){reading.push(v)}}).Report
  function page(hash) {
    loc.hash=hash
    const [route,query]=hash.split('?')
    cursor=0
    const out=render({selection,query:query||'',focus:route.split('/')[1]||'',go(){},now:Date.parse('2026-12-17T00:00:00Z')})
    mount=false
    return out
  }
  return {page,effects,blobs,downloaded,reading,reads,focused,handlers,history}
}
const walk=n=>Array.isArray(n)?n.flatMap(walk):n && typeof n==='object'?[n,...walk(n.children || [])]:[]
const label=(root,s)=>walk(root).find(x=>x.node==='button' && x.children.includes(s))
const parts=(node)=>Array.isArray(node)?node.map(parts).join(''):typeof node==='object'&&node?parts(node.children):typeof node==='string'?node:''
const where=(view,name)=>walk(view).find(x=>Object.hasOwn(x.props,name))

test('the shipped Report has explicit same-day switches; its real archived downloads and links do not change issue or focus',async()=>{
  const r=shipped({embedded:[C]})
  const root=r.page(originalA)
  const status=where(root,'data-report-retained')
  assert.equal(status.props['data-report-retained'],a.hash)
  assert(parts(status).includes(retainedEditionNote))
  assert(walk(status).some(n=>n.node==='a'&&n.props.href.endsWith('/49699302055')))
  const links=walk(root).filter(n=>n.node==='a')
  assert(links.some(n=>n.props.href===originalA && n.props['aria-current']==='true'))
  assert(links.some(n=>n.props.href===originalB))
  assert(links.some(n=>n.props.href==='#report/2026-12-16?'+base&&parts(n).includes('当前版')))
  const orig=label(root,'下载签发原稿'), read=label(root,'导出 Markdown')
  assert(orig && read)
  read.props.onClick()
  orig.props.onClick()
  assert(r.reading[0].note.includes(retainedEditionNote))
  assert.equal(r.reading[0].created,A.created)
  assert.equal(r.blobs[0].type,'text/markdown;charset=utf-8')
  const out=await r.blobs[0].text()
  assert(out.includes(retainedEditionNote))
  assert(out.includes(a.hash) && !out.includes(b.hash))
  const data=JSON.parse(out.split('\n~~~json\n')[1].split('\n~~~\n')[0])
  assert.deepEqual(data,A)
  assert.equal(issueRecord(data).hash,a.hash)
  const quote=reportLinks(A).quotes.get('vix')
  const evidence=r.page(evidenceHref('report',day,selection,quote))
  assert(walk(evidence).some(n=>n.props?.back===originalA && n.props?.metric?.key==='vix'))
  assert(!label(evidence,'下载签发原稿'))
  assert.equal(where(evidence,'data-report-retained').props['data-report-retained'],a.hash)
  const second=r.page(originalB)
  assert.equal(where(second,'data-report-retained').props['data-report-retained'],b.hash)
  assert(!where(r.page('#report/2026-12-16?'+base),'data-report-retained'))
  assert.deepEqual(r.reads,[fixedReportTag(a.hash),fixedReportTag(b.hash)])
  assert.deepEqual(r.focused,[]) // No new report-switch side effect; native focus/return still browser QA.
})

test('the shipped online Report waits while its current read is open; an injected HTTP 429 permits only the admitted exact historic fallback',async()=>{
  const asked=[]
  const failed=shipped({wireLocation:true,embedded:[],fetch:async url=>{
    asked.push(url);return new Response(null,{status:429,headers:{'Retry-After':'30'}})
  }})
  assert.match(parts(failed.page(originalA)),/正在读取日报存档/)
  assert.deepEqual(failed.reads,[])
  failed.effects.forEach(fn=>fn())
  await new Promise(resolve=>setImmediate(resolve))
  const r=failed.page(originalA)
  assert.equal(where(r,'data-report-retained').props['data-report-retained'],a.hash)
  assert.deepEqual(asked,['version'])
  assert.deepEqual(failed.reads,[fixedReportTag(a.hash)])
  const bad=failed.page(originalA.replace(a.hash,'0'.repeat(64)))
  assert.match(parts(bad),/不会以其他版本替代/)
  assert(!label(bad,'下载签发原稿'))
  assert.deepEqual(asked,['version'])
})

test('normal report sharing warns before copied temporary pins expire and cross-day visits retain the existing picker',()=>{
  const r=shipped({embedded:[C,{...C,day:'2026-12-15',created:'2026-12-15T02:33:00Z',
    asOf:'2026-12-15T02:31:00Z',newsAsOf:'2026-12-15T02:31:00Z'}]})
  const reading=r.page('#report/2026-12-16?'+base)
  const body=walk(reading).find(n=>n.props?.issue?.hash===issueRecord(C).hash && n.props?.report?.created===C.created)
  assert(body)
  const child=body.node(body.props)
  const warning=walk(child).find(n=>n.props.id==='report-link-scope')
  assert.match(parts(warning),/日期索引每天仅保留当前一版，普通固定链接更新后可能失效/)
  assert.match(parts(warning),/未核对日报文件摘要，分享前可先下载本期存档副本/)
  assert(label(reading,'下载存档副本') && !label(reading,'下载签发原稿'))
  const picker=walk(reading).find(n=>n.props['aria-label']==='历史日报')
  assert.equal(picker.props.value,'2026-12-16')
  assert(walk(picker).some(n=>n.node==='option' && n.props.value==='2026-12-15'))
  const cross=r.page('#report/2026-12-15?'+base)
  assert(!where(cross,'data-report-retained'))
  assert.equal(walk(cross).find(n=>n.props['aria-label']==='历史日报').props.value,'2026-12-15')
  assert.deepEqual(r.reads,[])
})

test('unchanged Q31 date-only intake releases A then B; the additional specific pin fallback requires no network',async()=>{
  const reads=[]
  const make=async (report,prior)=>{
    const t=Date.parse(report.created)+815
    const body=Buffer.from(JSON.stringify({reports:[report]}))
    const marker={hash:sha(body),reportHash:sha(body),built:new Date(t).toISOString(),
      marketAt:report.asOf,newsAt:report.newsAsOf}
    const headers={Date:new Date(t+1000).toUTCString()}
    const consume=async(path,_signal,fn)=>{
      reads.push(path);return fn(new Response(path==='version'?JSON.stringify(marker):body,{headers}))
    }
    return readPublishedReport({read:{consume},url:'report',versionUrl:'version',active:()=>true,
      previousRelease:prior?.release,publicationClock:prior?.publication?.clock})
  }
  const first=await make(A)
  assert.equal(first.archive.reports[0].created,A.created)
  const second=await make(B,first)
  assert.equal(second.archive.reports[0].created,B.created)
  const lookups=[], select=createReportSelection(()=>fakeDom(lookups))
  assert.equal(select(second.archive.reports,day,base).report.created,B.created)
  assert.deepEqual(select(second.archive.reports,day,asQuery(originalA)).report,A)
  assert.deepEqual(reads,['version','report','version','report'])
  assert.deepEqual(lookups,[fixedReportTag(a.hash)])
  assert.equal(sha256Bytes(payloads[1]),b.payloadSha256)
})

const activeDay='#report/2026-12-16?'+base
const storedB={...B,created:'2026-12-16T02:38:53.307Z',asOf:'2026-12-16T02:37:02Z',newsAsOf:'2026-12-16T02:37:01Z'}
const storedC={...storedB,lead:storedB.lead+'；同刻的隔离对照'}
const checkTime='2026-12-16T02:41:55Z', checkHttpDate=new Date(checkTime).toUTCString()
const archiveBody=report=>JSON.stringify({reports:[report]})
const weakMarker=report=>({hash:'9'.repeat(64),built:checkTime,marketAt:report.asOf,newsAt:report.newsAsOf})
const unpackCopy=text=>JSON.parse(text.split('\n~~~json\n')[1].split('\n~~~\n')[0])
async function captureCopy(shippedView,tree,button,suffix,raw){
  const before=shippedView.blobs.length
  const action=label(tree,button)
  assert(action,button)
  assert.equal(action.props['aria-describedby'],'report-link-scope')
  action.props.onClick()
  assert.equal(shippedView.blobs.length,before+1)
  const content=new TextDecoder('utf-8',{fatal:true}).decode(await shippedView.blobs.at(-1).arrayBuffer())
  assert.deepEqual(unpackCopy(content),raw)
  assert.deepEqual(issueRecord(unpackCopy(content)),issueRecord(raw))
  const pin=issueRecord(raw)
  assert.equal(shippedView.downloaded.at(-1),'市场研究日报-'+raw.day+'-'+pin.issued.replace(/[:.]/g,'-')+'-'+pin.hash.slice(0,12)+'-'+suffix+'.md')
  return content
}
async function mountReport(target,hash=activeDay) {
  assert.match(parts(target.page(hash)),/正在读取日报存档/)
  target.effects.forEach(fn=>fn())
  await new Promise(resolve=>setImmediate(resolve))
  return target.page(hash)
}

test('actual portable legacy copy stays unverified on warm failure; approved A owns separate original provenance',async()=>{
  const seen=[];let fail=false
  const target=shipped({wireLocation:true,embedded:[],fetch:async url=>{
    seen.push(url)
    if (fail) return new Response('',{status:503})
    return new Response(url==='version'?JSON.stringify(weakMarker(storedB)):archiveBody(storedB))
  }})
  const first=await mountReport(target)
  assert.match(parts(first),/旧版发布未提供日报文件摘要/)
  assert(!label(first,'下载签发原稿'))
  const before=await captureCopy(target,first,'下载存档副本','存档副本',storedB)
  assert.match(before,/旧版发布未提供日报文件摘要.*未核对在线文件摘要或服务器时刻/)
  assert.doesNotMatch(before,/签发原稿（按原存档渲染）|所读日报目录文件 SHA-256（版本标记）/)
  label(first,'导出 Markdown').props.onClick()
  assert.match(target.reading[0].note,/旧版发布未提供日报文件摘要/)
  fail=true
  await target.handlers.get('tidal:read-report')()
  const warm=target.page(activeDay)
  assert.match(parts(warm),/保留上次读取的存档/)
  assert(!label(warm,'下载签发原稿'))
  const warmCopy=await captureCopy(target,warm,'下载存档副本','存档副本',storedB)
  const lastNote='本次下载保留上次读到的记录，最近一次在线刷新未能核对新文件。'
  assert(warmCopy.includes(lastNote) && !before.includes(lastNote))
  assert.equal(warmCopy.replace(lastNote,''),before)
  const saved=await captureCopy(target,target.page(originalA),'下载签发原稿','签发原稿',A)
  assert.match(saved,/按当时公开的发布记录和存档标识校验还原/)
  assert.doesNotMatch(saved,/旧版发布未提供日报文件摘要|所读日报目录文件 SHA-256（版本标记）/)
  const wrong=target.page(originalA.replace(a.hash,'0'.repeat(64)))
  assert(!label(wrong,'下载签发原稿') && !label(wrong,'下载存档副本') && !label(wrong,'导出 Markdown'))
  assert.deepEqual(seen,['version','report','version'])
})

test('actual cold failure and direct no-marker reads do not acquire claim of verified online source',async()=>{
  let endpointCalls=[]
  const cold=shipped({wireLocation:true,embedded:[storedB],fetch:async url=>{
    endpointCalls.push(url)
    return new Response('',{status:503})
  }})
  const fallback=await mountReport(cold)
  assert.match(parts(fallback),/仅显示内嵌存档/)
  assert(!label(fallback,'下载签发原稿'))
  const off=await captureCopy(cold,fallback,'下载存档副本','存档副本',storedB)
  assert.match(off,/本地内嵌存档，没有对照在线日报文件/)
  assert.deepEqual(endpointCalls,['version'])
  endpointCalls=[]
  const direct=shipped({wireLocation:true,embedded:[],versionUrl:null,fetch:async url=>{
    endpointCalls.push(url)
    return new Response(archiveBody(storedB))
  }})
  const online=await mountReport(direct)
  assert(!label(online,'下载签发原稿'))
  const copy=await captureCopy(direct,online,'下载存档副本','存档副本',storedB)
  assert.match(copy,/本次在线读取未使用日报发布标记/)
  assert.doesNotMatch(copy,/本地内嵌存档/)
  assert.deepEqual(endpointCalls,['report'])
})

test('strong file scope is separate from the server clock; failed different bytes cannot borrow its old digest',async()=>{
  let which='paired'; const seen=[]
  const bytesB=archiveBody(storedB), bytesC=archiveBody(storedC), shaB=sha(bytesB), shaC=sha(bytesC)
  const target=shipped({wireLocation:true,embedded:[],fetch:async url=>{
    seen.push([which,url])
    const marker={...weakMarker(storedB),reportHash:which==='new'?shaC:shaB}
    if (which==='new') marker.built='2026-12-16T02:42:55Z'
    return new Response(url==='version'?JSON.stringify(marker):which==='paired'?bytesB:bytesC,
      {headers:{Date:new Date(marker.built).toUTCString()}})
  }})
  const first=await mountReport(target)
  assert(!label(first,'下载存档副本'))
  assert.match(walk(first).find(node=>node.props.downloadHint)?.props.downloadHint,/分享前可先下载本期原稿/)
  const source=await captureCopy(target,first,'下载签发原稿','签发原稿',storedB)
  assert.match(source,/服务器时刻均与标记中的构建时间相容/)
  assert.match(source,/不证明部署已完成、外部来源真实或历史完整/)
  assert(source.includes('所读日报目录文件 SHA-256（版本标记）：'+shaB))
  assert(source.includes('版本标记的构建时间（UTC）：'+checkTime))
  which='mismatched'
  await target.handlers.get('tidal:read-report')()
  const held=target.page(activeDay)
  assert.match(parts(held),/在线存档校验失败.*保留上次读取的存档/)
  const kept=await captureCopy(target,held,'下载签发原稿','签发原稿',storedB)
  const lastNote='本次下载保留上次读到的记录，最近一次在线刷新未能核对新文件。'
  assert(kept.includes(lastNote) && !source.includes(lastNote))
  assert.equal(kept.replace(lastNote,''),source)
  assert.equal(storedB.created,storedC.created)
  which='new'
  await target.handlers.get('tidal:read-report')()
  const confirmed=await captureCopy(target,target.page(activeDay),'下载签发原稿','签发原稿',storedC)
  assert(confirmed.includes('所读日报目录文件 SHA-256（版本标记）：'+shaC))
  assert(!confirmed.includes(shaB))
  assert(!confirmed.includes(lastNote))
  assert.notEqual(issueRecord(storedB).hash,issueRecord(storedC).hash)
  assert.deepEqual(seen,['paired','mismatched','new'].flatMap(mode=>[[mode,'version'],[mode,'report']]))
  const single=shipped({wireLocation:true,embedded:[],fetch:async url=>new Response(
    url==='version'?JSON.stringify({...weakMarker(storedB),reportHash:shaB}):bytesB,
    {headers:url==='version'?{Date:checkHttpDate}:{}})})
  const one=await mountReport(single)
  assert.match(parts(one),/发布时间尚缺成对服务器时刻佐证/)
  const note=await captureCopy(single,one,'下载签发原稿','签发原稿',storedB)
  assert.match(note,/构建时间缺少成对服务器时刻佐证/)
  assert.doesNotMatch(note,/服务器时刻均与标记中的构建时间相容/)
  assert(note.includes(shaB))
})

test('compiled original A and B expose their own 18 pins and 30 evidence instances, with instance-specific return identifiers',()=>{
  const target=shipped({embedded:[C]})
  function rendered(value) {
    if (Array.isArray(value)) return value.flatMap(rendered)
    if (!value || typeof value!=='object') return []
    if (typeof value.node==='function') return rendered(value.node(value.props))
    return [value,...rendered(value.children)]
  }
  const unique=new Set(), coverage=[]
  for(const [entry,index] of [[A,0],[B,1]]){
    const route=[originalA,originalB][index]
    unique.add(new URLSearchParams(asQuery(route)).get('hash'))
    const nodes=rendered(target.page(route))
    const links=nodes.filter(x=>x.node==='a' && x.props['data-evidence']==='' &&
      new URLSearchParams(asQuery(x.props.href)).has('metric'))
    assert.equal(links.filter(x=>x.props.id.startsWith('quote-')).length,8)
    assert.equal(links.filter(x=>x.props.id.startsWith('ref-')).length,7)
    assert.equal(new Set(links.map(x=>x.props.id)).size,15)
    assert.equal(new Set(links.map(x=>x.props.href)).size,8)
    for(const link of links){
      target.page(route)
      const targetPin=new URLSearchParams(asQuery(link.props.href))
      unique.add(targetPin.get('hash'))
      let prevented=false
      link.props.onClick({button:0,currentTarget:{id:link.props.id,hash:link.props.href,
        getBoundingClientRect:()=>({top:41})},preventDefault(){prevented=true}})
      assert(prevented)
      assert.equal(target.history.state.evidenceLink,link.props.id)
      assert.equal(target.history.state.evidenceTop,41)
      const evidence=target.page(link.props.href)
      const archive=walk(evidence).find(x=>x.props?.metric?.key===targetPin.get('metric') && x.props?.back===route)
      assert(archive)
      assert.equal(archive.props.metric.date,targetPin.get('observed'))
      assert.equal(issueRecord(archive.props.report).hash,issueRecord(entry).hash)
      assert.equal(where(target.page(archive.props.back),'data-report-retained').props['data-report-retained'],issueRecord(entry).hash)
      coverage.push([issueRecord(entry).hash,link.props.id,targetPin.get('metric')])
    }
  }
  assert.equal(unique.size,18) // 2 issue pins, 16 distinct metric pins.
  assert.equal(coverage.length,30) // 16 cards plus 14 in-text reference instances.
  assert.deepEqual(target.reads,[fixedReportTag(a.hash),fixedReportTag(b.hash)])
})

test('active carried B, separately preserved A, failed carry and recovered normal archive stay distinct in original and reading exports',async()=>{
  const markHold='2026-12-16T03:00:00.123Z'
  const priorBuilt='2026-12-16T02:26:53.392Z'
  const initialBuild='2026-12-16T03:00:01.123Z'
  const marketAt='2026-12-16T03:00:00.124Z', newsAt='2026-12-16T03:00:00.122Z'
  const body=value=>Buffer.from(JSON.stringify(value))
  let stage='carried'
  const called=[]
  const packet=(issue,built,carried)=>{
    const pieces={
      market:body({asOf:marketAt,series:{btc:{points:[['2026-12-16',999999]]}}}),
      news:body({checked:newsAt,items:[{title:'本批新闻不能补进报告'}]}),
      calendar:body({checked:newsAt,items:[{title:'本批日历不能补进报告'}]}),
      report:body({reports:[issue]}),
    }
    const reportHash=sha(pieces.report)
    const marker={hash:sha(Buffer.concat(Object.values(pieces))),built,marketAt,newsAt,
      files:Object.fromEntries(['market','news','calendar'].map(k=>[k,sha(pieces[k])])),reportHash}
    if(carried){
      marker.reportCarry={kind:'cutoff',priorBuilt,heldAt:markHold,blocked:'market',reportHash}
      marker.freshAt=newsAt
    }
    return [pieces,marker]
  }
  const warm=packet(B,initialBuild,true)
  const goNext=packet(C,'2026-12-16T03:00:02.123Z',false)
  const target=shipped({wireLocation:true,reportUrl:'./store/report.json',versionUrl:'./store/version.json',fetch:async url=>{
    const key=url.split('/').at(-1).replace(/\.json$/,'')
    called.push([stage,key])
    let [pieces,marker]=stage==='recovered'?goNext:warm
    if(stage==='malformed') marker={...marker,reportCarry:{...marker.reportCarry,blocked:'both'}}
    return new Response(key==='version'?JSON.stringify(marker):pieces[key],
      {headers:{Date:'Wed, 16 Dec 2026 03:00:05 GMT'}})
  }})
  const active=await mountReport(target)
  assert.equal(where(active,'data-report-carry').props['data-report-carry'],'verified')
  assert.doesNotMatch(parts(active),/沿用凭据未通过/)
  assert.deepEqual(called.map(([,path])=>path),['version','report','market','news','calendar','version'])
  assert.equal(where(target.page(originalB),'data-report-carry').props['data-report-carry'],'verified')
  assert.deepEqual(target.reads,[]) // matching B currently comes from the online directory, not static.
  const carried=await captureCopy(target,active,'下载签发原稿','签发原稿',B)
  assert.match(carried,/所读目录的沿用状态（不属于原稿）：日报沿用上次发布的原稿/)
  assert(!carried.includes('本批新闻不能补进报告')&&!carried.includes('999999'))
  label(active,'导出 Markdown').props.onClick()
  assert.equal(target.reading.at(-1).asOf,B.asOf)
  assert.equal(target.reading.at(-1).newsAsOf,B.newsAsOf)
  assert.match(target.reading.at(-1).note,/日报沿用上次发布的原稿/)

  const restored=target.page(originalA)
  assert.equal(where(restored,'data-report-retained').props['data-report-retained'],a.hash)
  assert.equal(where(restored,'data-report-carry'),undefined)
  const old=await captureCopy(target,restored,'下载签发原稿','签发原稿',A)
  assert(old.includes(retainedEditionNote))
  assert.doesNotMatch(old,/所读目录的沿用状态|本批更新|所读日报目录文件 SHA-256|构建时间（UTC）/)
  label(restored,'导出 Markdown').props.onClick()
  assert.doesNotMatch(target.reading.at(-1).note,/沿用上次|本批更新|日报目录文件与/)
  assert.equal(target.reading.at(-1).asOf,A.asOf)
  const current=walk(restored).find(n=>n.node==='a' && n.props.href===activeDay)
  assert.match(parts(current),/查看该日日报当前版/)
  assert.equal(where(target.page(current.props.href),'data-report-carry').props['data-report-carry'],'verified')
  const unknown=target.page(originalA.replace(a.hash,'1'.repeat(64)))
  assert.match(parts(unknown),/不会以其他版本替代/)
  assert(!label(unknown,'导出 Markdown') && !label(unknown,'下载签发原稿') && !label(unknown,'下载存档副本'))

  stage='malformed'
  await target.handlers.get('tidal:read-report')()
  const failed=target.page(activeDay)
  assert.match(parts(failed),/日报沿用凭据未通过核对.*保留上次读取的存档/)
  assert.equal(where(failed,'data-report-carry').props['data-report-carry'],'retained')
  const kept=await captureCopy(target,failed,'下载签发原稿','签发原稿',B)
  assert.match(kept,/所读目录的沿用状态（不属于原稿）：保留上次核对的沿用原稿/)
  assert.doesNotMatch(kept,/所读目录的沿用状态（不属于原稿）：日报沿用上次发布的原稿/)
  assert.equal(where(target.page(originalA),'data-report-carry'),undefined)

  stage='recovered'
  await target.handlers.get('tidal:read-report')()
  const now=target.page(activeDay)
  assert.equal(where(now,'data-report-carry'),undefined)
  const fresh=await captureCopy(target,now,'下载签发原稿','签发原稿',C)
  assert.doesNotMatch(fresh,/所读目录的沿用状态|保留上次/)
  const fixedB=target.page(originalB)
  assert.equal(where(fixedB,'data-report-retained').props['data-report-retained'],b.hash)
  assert.equal(where(fixedB,'data-report-carry'),undefined)
  const olderB=await captureCopy(target,fixedB,'下载签发原稿','签发原稿',B)
  assert.doesNotMatch(olderB,/所读目录的沿用状态|所读日报目录文件 SHA-256/)
  assert.deepEqual(called.filter(([phase])=>phase==='malformed'),[['malformed','version']])
  assert.deepEqual(called.filter(([phase])=>phase==='recovered'),[['recovered','version'],['recovered','report']])
  assert.deepEqual(target.reads,[fixedReportTag(a.hash),fixedReportTag(b.hash)])
})

test('signed conflicting Beijing date leaves the existing compiled archive and all downloads intact until true B',async()=>{
  const markerTime='2026-12-16T02:26:53.392Z'
  const aTime='2026-12-16T02:11:53.636Z'
  const badTime='2026-12-16T02:27:53.392Z'
  const poisoned={...B,day:'2026-12-17',lead:'受控错日文字仅用于拒绝校验。'+B.lead}
  let stage='original'
  const observed=[]
  const target=shipped({wireLocation:true,embedded:[],fetch:async url=>{
    const [issue,built]=stage==='original'?[A,aTime]:stage==='poison'?[poisoned,badTime]:[B,markerTime]
    const body=archiveBody(issue),digest=sha(body)
    observed.push([stage,url])
    const marker={hash:digest,built,marketAt:issue.asOf,newsAt:issue.newsAsOf,reportHash:digest}
    return new Response(url==='version'?JSON.stringify(marker):body,
      {headers:{Date:'Wed, 16 Dec 2026 03:45:00 GMT'}})
  }})
  const first=await mountReport(target)
  await captureCopy(target,first,'下载签发原稿','签发原稿',A)
  stage='poison'
  await target.handlers.get('tidal:read-report')()
  const preserved=target.page(activeDay)
  assert.match(parts(preserved),/服务器时间记录不一致/)
  assert(!walk(preserved).find(x=>x.node==='option' && x.props.value==='2026-12-17'))
  const kept=await captureCopy(target,preserved,'下载签发原稿','签发原稿',A)
  assert(!kept.includes('受控错日文字仅用于拒绝校验'))
  label(preserved,'导出 Markdown').props.onClick()
  assert.equal(target.reading.at(-1).lead,A.lead)
  const wrong=target.page('#report/2026-12-17?'+base)
  assert(!label(wrong,'导出 Markdown') && !label(wrong,'下载签发原稿'))
  stage='true-b'
  await target.handlers.get('tidal:read-report')()
  const good=target.page(activeDay)
  const current=await captureCopy(target,good,'下载签发原稿','签发原稿',B)
  assert.doesNotMatch(current,/受控错日文字|保留上次读到的记录/)
  assert.deepEqual(observed,['original','poison','true-b'].flatMap(mode=>[[mode,'version'],[mode,'report']]))
})

test('same day and same issuance second and millisecond do not identify different text as a retained original',async()=>{
  // Deliberately do not move *any* clock: a matching URL time alone is insufficient.
  const other={...B,lead:B.lead+'〔仅用于本测试的不同正文〕'}
  const otherPin=issueRecord(other), saved=issueRecord(B)
  assert.equal(other.day,B.day)
  assert.equal(otherPin.issued,saved.issued)
  assert.notEqual(otherPin.hash,saved.hash)
  const r=shipped({embedded:[other]})
  const old=r.page(originalB)
  assert.equal(where(old,'data-report-retained').props['data-report-retained'],b.hash)
  await captureCopy(r,old,'下载签发原稿','签发原稿',B)
  const own=r.page(evidenceHref('report',other.day,selection,otherPin))
  assert.equal(where(own,'data-report-retained'),undefined)
  assert(!label(own,'下载签发原稿'))
  await captureCopy(r,own,'下载存档副本','存档副本',other)
  const wrong=r.page(originalB.replace(saved.hash,'0'.repeat(64)))
  assert.match(parts(wrong),/不会以其他版本替代/)
  for(const action of ['下载签发原稿','下载存档副本','导出 Markdown']) assert(!label(wrong,action))
  assert.deepEqual(r.reads,[fixedReportTag(b.hash)])
})
