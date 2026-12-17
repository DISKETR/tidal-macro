import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import seed from '../public/store/report.json' with {type:'json'}
import {issueRecord} from '../ui/evidence.js'
import {hasUnadmittedReportProof,originalReportMarkdown} from '../ui/reportMarkdown.js'

const html=readFileSync('public/index.html','utf8')
const compiled=html.split('/* TIDAL_UI_START */')[1].split('/* TIDAL_UI_END */')[0]
const selection={days:7,assets:['btc','nasdaq','gold','usd'],hidden:[],window:20,lag:0}
const fields=report=>new URLSearchParams(issueRecord(report)).toString()
const source=seed.reports[0]

function page(report,query=fields(report),now=Date.parse('2026-12-16T03:00:00Z')) {
  const createElement=(node,props,...children)=>({node,props:props || {},children})
  const React={Fragment:'Fragment',createElement,useEffect(){},useLayoutEffect(){},useRef:current=>({current}),
    useState:init=>[typeof init==='function'?init():init,()=>{}],useMemo:fn=>fn()}
  const downloads=[], userClick={click(){}}
  const URLClass=class extends URL {
    static createObjectURL(type){downloads.push(type);return 'blob:stub-report'}
    static revokeObjectURL(){}
  }
  const views=vm.runInNewContext(compiled+';TidalUI',{
    URL:URLClass,URLSearchParams,TextEncoder,Date,Blob,setTimeout(){},
    location:new URL('file:///tidal-macro/index.html'),history:{state:null},window:{},navigator:{onLine:false},
    document:{createElement(){return userClick},querySelector(){return null}},fetch(){throw Error('offline fixture must not fetch')}
  })
  const target=views.createViews({React,indicators:[],links:{},events:views.events,pages:{},replay:{},
    embeddedReports:[report],ReportIcon(){},CalendarIcon(){},DownIcon(){},DownloadIcon(){},exportReport(){}})
  const tree=target.Report({selection,query,focus:report.day,go(){},now})
  const walk=node=>Array.isArray(node)?node.flatMap(walk):node && typeof node==='object'?
    [node,...walk(node.children || [])]:[]
  return {nodes:walk(tree),downloads,userClick,tree}
}
const find=(result,label)=>result.nodes.find(x=>x.node==='button' && x.children.includes(label))
function fromJsonAppendix(input) {
  return JSON.parse(input.split('\n~~~json\n').at(-1).split('\n~~~\n',1)[0])
}

test('the shipped V03 Blob keeps a complete Chinese/UTF-8 original, distinct from reading, with the exact issue pin',async()=>{
  const raw=structuredClone(source), pin=issueRecord(raw)
  const before=JSON.stringify(raw)
  const view=page(raw)
  const reading=find(view,'导出 Markdown')
  const original=find(view,'下载存档副本')
  assert(!find(view,'下载签发原稿'))
  assert(reading&&original)
  assert.equal(reading.props['aria-describedby'],'report-reading-edition')
  assert.equal(original.props['aria-describedby'],'report-link-scope')
  original.props.onClick()
  assert.equal(view.downloads.length,1)
  assert.equal(view.downloads[0].type,'text/markdown;charset=utf-8')
  assert.match(view.userClick.download,/市场研究日报-2026-12-13-.*-存档副本\.md$/)
  const markdown=new TextDecoder('utf-8',{fatal:true}).decode(await view.downloads[0].arrayBuffer())
  assert(markdown.includes('存档副本（按读到的记录渲染，未经日报文件摘要核对）'))
  assert(markdown.includes('本地内嵌存档，没有对照在线日报文件'))
  assert(!markdown.includes('所读日报目录文件 SHA-256（版本标记）'))
  assert(markdown.includes(pin.issued))
  assert(markdown.includes(pin.hash))
  assert(markdown.includes(raw.sections[0].title))
  assert(markdown.includes('不是 Markdown 文件或整个日报目录的 SHA-256'))
  assert.deepEqual(fromJsonAppendix(markdown),raw)
  assert.deepEqual(issueRecord(fromJsonAppendix(markdown)),pin)
  assert.equal(JSON.stringify(raw),before)
})

test('wrong date pin, wrong issue, duplicates and unadmitted legacy proof cannot be exported as the original',()=>{
  const pin=issueRecord(source)
  for (const query of [
    fields(source)+'&hash='+pin.hash,
    fields(source).replace(pin.hash,'5'.repeat(64)),
    fields(source).replace('issued=','Issued='),
  ]) {
    const bad=page(source,query)
    assert.equal(find(bad,'下载签发原稿'),undefined)
    assert.equal(find(bad,'下载存档副本'),undefined)
    assert.equal(find(bad,'导出 Markdown'),undefined)
    assert(bad.nodes.some(x=>x.node==='p'&&x.props.role==='status'&&
      x.children.some(s=>typeof s==='string'&&s.includes('也不会以其他版本替代'))))
  }
  assert.equal(originalReportMarkdown(source,{...pin,hash:'0'.repeat(64)},'#report/'+source.day),null)
  const fake=structuredClone(source)
  const linked=fake.sections.flatMap(x=>x.rows).flatMap(x=>x.links || [])[0]
  linked.proof={kind:'future-not-admitted', amount:987654321.25}
  assert(hasUnadmittedReportProof(fake))
  assert.equal(originalReportMarkdown(fake,issueRecord(fake),'#report/'+fake.day),null)
  const identical=page(fake)
  assert(find(identical,'导出 Markdown'))
  assert.equal(find(identical,'下载签发原稿'),undefined)
  assert.equal(find(identical,'下载存档副本'),undefined)
})

test('hostile HTML/Markdown stays inert in reading text, while raw fields and negative zero remain verifiable',()=>{
  const raw=structuredClone(source)
  raw.theme='<script>alert(1)</script>\n~~~json'
  raw.lead='研究 🦉 <img src=x> [伪链接](javascript:x)'
  raw.extra={negativeZero:-0,quote:'故意的\n~~~\n'}
  const issue=issueRecord(raw), emitted=originalReportMarkdown(raw,issue,'#report/'+raw.day)
  const [reading]=emitted.text.split('\n~~~json\n')
  assert(!reading.includes('<script>'))
  assert(!reading.includes('<img src=x>'))
  assert(!reading.includes('[伪链接](javascript:x)'))
  assert(emitted.text.includes('研究 🦉'))
  const parsed=fromJsonAppendix(emitted.text)
  assert.deepEqual(parsed,raw)
  assert(Object.is(parsed.extra.negativeZero,-0))
  assert.deepEqual(issueRecord(parsed),issue)
})


test('a readable issue missing its news time cannot promise either download',()=>{
  const raw=structuredClone(source)
  delete raw.newsAsOf
  assert(issueRecord(raw)) // The exact record is readable; an export still requires the times.
  const opened=page(raw)
  assert.equal(find(opened,'下载签发原稿'),undefined)
  assert.equal(find(opened,'下载存档副本'),undefined)
  assert.equal(find(opened,'导出 Markdown'),undefined)
  const content=opened.nodes.find(node=>typeof node.props.downloadHint==='string')
  assert(content)
  const walk=node=>Array.isArray(node)?node.flatMap(walk):node && typeof node==='object'?
    [node,...walk(node.children || [])]:[]
  const hint=walk(content.node(content.props)).find(node=>node.props.id==='report-link-scope')
  assert(hint)
  assert(hint.children.join('').includes('关键时间缺失，暂不能导出'))
  assert(!hint.children.join('').includes('可先下载'))
  assert(!Object.hasOwn(raw,'newsAsOf'))
})
