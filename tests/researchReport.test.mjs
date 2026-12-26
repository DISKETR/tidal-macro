import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import seed from '../public/store/report.json' with {type:'json'}
import retained from '../content/report-editions/136.json' with {type:'json'}
import {researchReport} from '../scripts/research-report.mjs'
import {buildResearchTask,parseResearchAnswer} from '../ui/reportLab.js'

const issue=seed.reports[0],task=buildResearchTask(issue)
const local={REPORT_BASE_URL:'http://127.0.0.1:8000/v1/',REPORT_MODEL:'local-reader'}
const remote={REPORT_BASE_URL:'https://model.invalid/v1',REPORT_MODEL:'reader',REPORT_API_KEY:crypto.randomUUID()}
const answer=({id}=task)=>JSON.stringify({id,views:[{
  title:'风险偏好是否同步',refs:['btc','eth'],
  inference:'若币价同步回落，风险偏好可能正在转弱。',
  confirm:'对齐行情时段后，检查两者是否持续同步走弱。',
  refute:'若走势明显背离，就要重新考虑这个解释。',
  limit:'仅凭日线无法确定相同资金的流向。'
}]})
const envelope=content=>JSON.stringify({choices:[{finish_reason:'stop',message:{role:'assistant',content}}]})
const reply=content=>new Response(envelope(content))
const run=['--run']

async function archiveFile(t) {
  const dir=await mkdtemp(join(tmpdir(),'research-report-'))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  return join(dir,'report.json')
}

test('preview matches the reader, selects the latest day or a retained edition, and never reads model settings',async t=>{
  const forbidden=t.mock.fn(()=>{throw Error()})
  const preview=args=>researchReport(args,new Proxy({},{get:forbidden}),forbidden)
  assert.equal(await preview([]),task.prompt)
  assert.match(await preview(['--help']),/--archive/)
  const path=await archiveFile(t)
  const raw=JSON.stringify({reports:[issue,retained]})
  await writeFile(path,raw)
  const args=['--archive',path]
  assert.equal(await preview(args),buildResearchTask(retained).prompt)
  assert.equal(await preview([...args,'--day',issue.day]),task.prompt)
  assert.equal(await readFile(path,'utf8'),raw)
  await writeFile(path,JSON.stringify(retained))
  assert.equal(await preview(args),buildResearchTask(retained).prompt)
  assert.equal(forbidden.mock.callCount(),0)
})

test('malformed flags, missing days, ambiguous archives and unverified facts all stop before a request',async t=>{
  const send=t.mock.fn()
  for (const args of [['--run'],['--key','test-only-marker'],['--day','2026-02-31'],
    ['--day','2026-12-01'],['--day',issue.day,'--day',issue.day],['--help'],['--archive','']]) {
    await assert.rejects(researchReport([...run,...args],remote,send),/用法|未找到/)
  }
  const path=await archiveFile(t)
  for (const data of [
    '{"reports":[]',Buffer.from([0xff]),'{"reports":[],"r\\u0065ports":['+JSON.stringify(issue)+']}',
    JSON.stringify({reports:[issue,issue]}),JSON.stringify({reports:[issue],editions:[]}),
    JSON.stringify({...issue,metrics:issue.metrics.slice(0,1)})
  ]) {
    await writeFile(path,data)
    await assert.rejects(researchReport(['--archive',path,...run],remote,send),/日报/)
  }
  assert.equal(send.mock.callCount(),0)
})

test('HTTPS posts exactly one public task, without archive text, source URLs, extra data or credentials in the body',async t=>{
  const path=await archiveFile(t)
  const original=structuredClone(issue)
  original.private='private-marker'
  original.sections[0].rows[0].title='private-headline'
  original.metrics[0].delay='private-delay'
  const raw=JSON.stringify({reports:[original]})
  await writeFile(path,raw)
  const expected=buildResearchTask(original)
  const send=t.mock.fn(async()=>reply('\x60\x60\x60json\r\n'+answer(expected)+'\r\n\x60\x60\x60'))
  const output=await researchReport(['--archive',path,...run],remote,send)
  assert.deepEqual(parseResearchAnswer(output,expected),JSON.parse(answer(expected)))
  assert.throws(()=>parseResearchAnswer(output,task))
  assert.equal(send.mock.callCount(),1)
  const [url,request]=send.mock.calls[0].arguments
  assert.equal(url.href,'https://model.invalid/v1/chat/completions')
  assert.equal(request.method,'POST')
  assert.equal(request.redirect,'error')
  assert.equal(request.credentials,'omit')
  assert.deepEqual(request.headers,{'Content-Type':'application/json',Authorization:'Bearer '+remote.REPORT_API_KEY})
  assert.deepEqual(JSON.parse(request.body),{model:'reader',max_tokens:2048,messages:[{role:'user',content:expected.prompt}]})
  assert(!request.body.includes(remote.REPORT_API_KEY))
  assert.doesNotMatch(request.body,/private-|https?:|test-only-marker|\.json/)
  assert.equal(await readFile(path,'utf8'),raw)
})

test('only explicit loopback addresses work with HTTP or without a key',async t=>{
  const send=t.mock.fn(async()=>reply(answer()))
  for (const host of ['localhost','127.0.0.1','[::1]']) {
    const config={...local,REPORT_BASE_URL:'http://'+host+':8000/v1/'}
    assert.equal(await researchReport(run,config,send),answer())
    const [url,{headers}]=send.mock.calls.at(-1).arguments
    assert.equal(url.href,config.REPORT_BASE_URL.replace('localhost','127.0.0.1')+'chat/completions')
    assert.equal(Object.hasOwn(headers,'Authorization'),false)
  }
  for (const base of ['http://model.invalid','http://localhost.invalid','http://localhost.',
    'http://127.0.0.1@model.invalid','http://127.1','http://0x7f000001','http://[::ffff:127.0.0.1]',
    'http://127.0.0.1\\@model.invalid','http://2130706433','http://0.0.0.0','file:///tmp/local',
    'https://user@model.invalid','https://model.invalid/?','https://model.invalid/#','https://model.invalid?q=test']) {
    await assert.rejects(researchReport(run,{...remote,REPORT_BASE_URL:base},send),/模型配置/)
  }
  for (const config of [{...remote,REPORT_API_KEY:''},{...remote,REPORT_API_KEY:'bad\nkey'},
    {...local,REPORT_MODEL:' '},{...local,REPORT_BASE_URL:''}]) {
    await assert.rejects(researchReport(run,config,send),/模型配置/)
  }
  assert.equal(send.mock.callCount(),3)
})

test('transport, incomplete output and oversize streams fail closed without publishing diagnostics',async()=>{
  const untrusted='test-only-marker'
  const success=envelope(answer())
  for (const send of [
    ()=>{throw Error(untrusted)},
    ()=>new Response(untrusted,{status:500}),
    ()=>Response.redirect('https://other.invalid',307),
    ()=>new Response(success,{headers:{'content-length':65537}}),
    ()=>new Response(new ReadableStream({start(controller){
      controller.enqueue(Buffer.alloc(65536,32))
      controller.enqueue(Buffer.from(success))
      controller.close()
    }})),
    ()=>new Response(success.replace('"stop"','"length"')),
    ()=>new Response(success.replace('"choices":','"choices":[],"choices":')),
    ()=>new Response('{"choices":[{"message":{"content":[]}}]}'),
    ()=>new Response(untrusted)
  ]) {
    await assert.rejects(researchReport(run,remote,send),{message:'模型请求失败或响应不完整，请检查服务。'})
  }
})

test('the same web parser rejects mismatched, unsafe, padded or partially fenced answers',async()=>{
  for (const raw of [answer(buildResearchTask(retained)),answer().replace('"eth"','"missing"'),
    answer().replace('风险偏好','建议买入'),answer().replace('风险偏好','https://model.invalid'),
    answer().padEnd(12001,' '),'\x60\x60\x60json\n'+answer(),answer()+'\n\x60\x60\x60',
    'test-only-marker\n'+answer(),answer()+'\n说明']) {
    await assert.rejects(researchReport(run,remote,()=>reply(raw)),/未通过本期研读校验/)
  }
})

test('a stalled request or body is aborted after the same 40 second deadline without retrying',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  for (const body of [false,true]) {
    const started=Promise.withResolvers()
    const send=t.mock.fn((_,{signal})=>{
      started.resolve(signal)
      return body?new Response(new ReadableStream()):new Promise(()=>{})
    })
    const result=researchReport(run,local,send)
    const signal=await started.promise
    t.mock.timers.tick(40000)
    await assert.rejects(result,/请求超时/)
    assert(signal.aborted)
    assert.equal(send.mock.callCount(),1)
  }
})

test('real CLI prints only importable JSON on success and only safe stderr on failure without opening a port',()=>{
  const file=fileURLToPath(new URL('../scripts/research-report.mjs',import.meta.url))
  function cli(mock,args=run) {
    const hook='data:text/javascript,'+encodeURIComponent('globalThis.fetch=async()=>{'+mock+'}')
    return spawnSync(process.execPath,['--experimental-strip-types','--import',hook,file,...args],{
      cwd:tmpdir(),env:local,encoding:'utf8',timeout:10000})
  }
  const pass=cli('return new Response('+JSON.stringify(envelope(answer()))+')')
  assert.equal(pass.status,0)
  assert.equal(pass.stdout,answer()+'\n')
  assert.deepEqual(parseResearchAnswer(pass.stdout,task),JSON.parse(answer()))
  const fail=cli('throw Error("test-only-marker")')
  assert.equal(fail.status,1)
  assert.equal(fail.stdout,'')
  assert.match(fail.stderr,/模型请求失败/)
  assert.doesNotMatch(fail.stderr,/test-only-marker|at file:/)
  const preview=cli('process.exit(2)',[])
  assert.equal(preview.status,0)
  assert.equal(preview.stdout,task.prompt+'\n')
})
