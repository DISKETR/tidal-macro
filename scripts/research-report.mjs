// A read-only companion to the report page. No publishing or feed imports.
import {readFile,stat} from 'node:fs/promises'
import {parseArgs} from 'node:util'
import {readableReportShape} from '../lib/reportShape.js'
import {validDay} from '../ui/freshness.js'
import {buildResearchTask,parseResearchAnswer} from '../ui/reportLab.js'

const usage='用法  node --experimental-strip-types scripts/research-report.mjs [--archive 文件] [--day YYYY-MM-DD] [--run]\n'+
  '默认只打印公开研读任务。加 --run 才向 REPORT_BASE_URL 指定的服务请求 REPORT_MODEL，远程服务需 REPORT_API_KEY。'
const defaultArchive=new URL('../public/store/report.json',import.meta.url)
const replyLimit=64*1024

function options(args) {
  const {values,tokens}=parseArgs({args,tokens:true,options:{
    archive:{type:'string'},day:{type:'string'},run:{type:'boolean'},help:{type:'boolean'}
  }})
  if (tokens.length!==Object.keys(values).length || values.help && tokens.length!==1 ||
      values.archive!==undefined && !values.archive.trim() ||
      values.day!==undefined && !validDay(values.day)) throw Error()
  return values
}

// As in the publisher, count members before accepting a JSON.parse result.
// This also catches repeated keys written with different Unicode escapes.
function uniqueJSON(bytes) {
  const text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)
  let members=0, quoted=false
  const result=JSON.parse(text,(_,value)=>{
    if (value && typeof value==='object' && !Array.isArray(value)) members+=Object.keys(value).length
    if (typeof value==='number' && !Number.isFinite(value)) throw Error()
    return value
  })
  for (let i=0;i<text.length;i++) {
    if (text[i]==='\\') i++
    else if (text[i]==='"') quoted=!quoted
    else if (!quoted && text[i]===':') members--
  }
  if (members) throw Error()
  return result
}

async function readTask({archive=defaultArchive,day}) {
  const file=await stat(archive)
  if (!file.isFile() || file.size>64*1024*1024) throw Error()
  const data=uniqueJSON(await readFile(archive))
  // The web reader also rejects a multi-edition index. A standalone
  // retained edition can be supplied as its own file instead.
  if (['revisions','recovered','editions','corrections'].some(k=>Object.hasOwn(data,k))) throw Error()
  const reports=Object.hasOwn(data,'reports')?data.reports:[data]
  if (!Array.isArray(reports) || !reports.every(r=>validDay(r?.day) && readableReportShape(r)) ||
      new Set(reports.map(r=>r.day)).size!==reports.length) throw Error()
  const selected=day || reports.map(r=>r.day).sort().at(-1)
  return buildResearchTask(reports.find(r=>r.day===selected))
}

function configuration(env) {
  const base=env.REPORT_BASE_URL?.trim()
  const model=env.REPORT_MODEL?.trim()
  const key=env.REPORT_API_KEY?.trim()
  const authority=/^https?:\/\/([^/?#\\@\s]+)(?:\/[^?#\\\s]*)?$/i.exec(base)?.[1]
  if (!authority || !model || /[\u0000-\u001f\u007f]/.test(model) || key && !/^[!-~]+$/.test(key)) throw Error()
  // Check the spelling before URL normalisation (e.g. 127.1 and hex IPv4).
  const local=/^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/i.test(authority)
  const url=new URL(base)
  if (!local && (url.protocol!=='https:' || !key)) throw Error()
  if (url.protocol==='http:' && url.hostname==='localhost') url.hostname='127.0.0.1'
  url.pathname=url.pathname.replace(/\/+$/,'')+'/chat/completions'
  const headers={'Content-Type':'application/json'}
  if (key) headers.Authorization='Bearer '+key
  return {url,model,headers}
}

async function completion({url,model,headers},prompt,send,signal) {
  const response=await send(url,{method:'POST',redirect:'error',credentials:'omit',signal,headers,
    body:JSON.stringify({model,max_tokens:2048,messages:[{role:'user',content:prompt}]})})
  if (!response.ok || response.redirected || Number(response.headers.get('content-length'))>replyLimit) throw Error()
  const chunks=[]
  let size=0
  for await (const chunk of response.body) {
    size+=chunk.byteLength
    if (size>replyLimit) throw Error()
    chunks.push(chunk)
  }
  const {choices}=uniqueJSON(Buffer.concat(chunks,size))
  if (!Array.isArray(choices) || choices.length!==1) throw Error()
  const {message,finish_reason}=choices[0]
  if (finish_reason!==undefined && finish_reason!=='stop' ||
      message.role!==undefined && message.role!=='assistant' || message.refusal ||
      message.tool_calls || typeof message.content!=='string') throw Error()
  const fence=/^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(message.content.trim())
  return fence?fence[1]:message.content
}

export async function researchReport(args,env,send=fetch) {
  let flags,task,config
  try { flags=options(args) } catch { throw Error(usage) }
  if (flags.help) return usage
  try { task=await readTask(flags) } catch { throw Error('请检查公开日报文件、格式与日期。') }
  if (!task) throw Error('未找到唯一且证据充足的日报，请核对文件、日期与签发版本。')
  if (!flags.run) return task.prompt
  try { config=configuration(env) } catch {
    throw Error('请检查模型配置。远程服务需要 HTTPS 和密钥，HTTP 仅限本机回环地址。')
  }

  const controller=new AbortController()
  let timer,content
  try {
    const timeout=new Promise((_,reject)=>{
      timer=setTimeout(()=>{controller.abort();reject(Error())},40000)
    })
    content=await Promise.race([completion(config,task.prompt,send,controller.signal),timeout])
  } catch {
    throw Error(controller.signal.aborted?'模型请求超时，未生成研读。':'模型请求失败或响应不完整，请检查服务。')
  } finally {
    clearTimeout(timer)
    controller.abort()
  }
  try { return JSON.stringify(parseResearchAnswer(content,task)) } catch {
    throw Error('模型结果未通过本期研读校验，请核对版本、引用和中文格式。')
  }
}

if (import.meta.main) {
  try { console.log(await researchReport(process.argv.slice(2),process.env)) }
  catch (error) {
    console.error(error.message)
    process.exitCode=1
  }
}
