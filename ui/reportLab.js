import {readableReportShape} from '../lib/reportShape.js'
import {fmt,signed} from '../lib/research.ts'
import {issueRecord,validMetric} from './evidence.js'
import {compareReportClocks,workflowReportMicros} from './reportClock.js'
import {hasUnadmittedReportProof} from './reportMarkdown.js'
import {version} from './version.js'

const keys=['btc','eth','nasdaq','spx','gold','usd','us10y','vix']
const clock=value=>typeof value==='string' && value.length<=40 && workflowReportMicros(value)!==undefined
const byIssue=(time,created)=>clock(time) && compareReportClocks(time,created)<=0

// Keep exactly the figures the reader can open in this issue. A market batch
// starts before its network reads, so the issue time bounds each observation.
function fact(report,m) {
  if (!keys.includes(m?.key) || !validMetric(report,m) || typeof m.move!=='string') return
  const {key,name,value,unit,move,date,asOf}=m
  const yieldRate=key==='us10y'
  if (!yieldRate && !byIssue(asOf,report.created)) return
  const level=Number(value.replaceAll(',','').replace('%',''))
  if (!Number.isSafeInteger(Math.round(level*100)) || (!yieldRate && level<=0) ||
      value!==fmt(level)+(yieldRate?'%':'')) return
  const suffix=yieldRate?' bp':'%'
  const delta=Number(move.slice(0,-suffix.length).replaceAll(',',''))
  if (!Number.isSafeInteger(Math.round(delta*100)) || (!yieldRate && delta < -100) ||
      (move!==signed(delta,2,suffix) && move!=='+0.00'+suffix)) return
  return {key,name,value,unit,move,date,asOf}
}

const maxSize=12000
const abbreviations=['BTC','ETH','VIX','SPX','DXY','USD','ETF','IXIC']
function instructions(data) {
  return [
    '你在研读一份历史市场日报。只用末尾 JSON 中的 facts 推演，不检索外部资料，不引用之后发生的事。',
    'day 为北京时间日期，created 为签发时刻，asOf 为行情批次，事实中的 date 与 asOf 为各自观测日和来源时间。只有日期时不推测具体时刻。',
    'value 是存档读数，move 是相对上一条观测的变动。收益率变动用基点 bp，其他用百分比。各市场时点可能不同，日线可能未收盘，不能把同向变动当作因果。',
    '只输出一个 JSON 对象，最多 '+maxSize+' 个字符，不要代码围栏、注释、额外字段或重复键。格式如下，请替换所有占位内容。',
    '{"id":"照抄任务的完整id","views":[{"title":"研究标题","refs":["引用的key","另一个key"],"inference":"条件性机制推断","confirm":"什么后续表现支持推断","refute":"什么反例能推翻推断","limit":"这些证据无法说明什么"}]}',
    'views 写 1 至 3 条。每条 refs 从本期 facts 选取 2 至 4 个不同的 key，保持原拼写，事实数据由页面另行展示。',
    'title 写 4 至 28 字，inference、confirm、refute、limit 各写 10 至 160 字。每项都用中文完整表述，不换行。',
    '正文只用汉字、中文标点和必要的市场简称（'+abbreviations.join('、')+'）。不要写数字、数值、网址、HTML、个人信息、买卖指令或收益承诺。',
    JSON.stringify(data),
  ].join('\n')
}

export function buildResearchTask(report) {
  if (!readableReportShape(report) || hasUnadmittedReportProof(report) || !Array.isArray(report.metrics) ||
      !clock(report.created) || !byIssue(report.asOf,report.created) || !byIssue(report.newsAsOf,report.created)) return null
  const issue=issueRecord(report)
  if (!issue) return null
  const facts=report.metrics.map(m=>fact(report,m)).filter(Boolean)
  if (facts.length<2) return null
  const {day,created,asOf}=report
  // The full pin distinguishes revisions even if their displayed prices match.
  const id=version('report-lab-v1',[issue.hash,facts])
  const task={id,day,created,asOf,facts}
  return {...task,prompt:instructions(task)}
}

const fields=['title','refs','inference','confirm','refute','limit']
const exact=(item,names)=>item && typeof item==='object' && !Array.isArray(item) &&
  Object.keys(item).length===names.length && names.every(name=>Object.hasOwn(item,name))
// Guard the shape and common unsafe wording, not the truth of a hypothesis.
// Preserve descriptive market vocabulary such as 买盘、卖方 and 购买力.
const trade=/[买卖](?!盘|家|方|压|力|需)|[買賣]|购入|抛售|抛掉|[做开平][多空]|[建开平补加减清满空轻重锁调]仓|[进出入离]场|增持|减持|推荐持有|建议持有|止盈|止损|抄底|追涨|杀跌|下单|挂单|梭哈|稳赚|保本|必涨|必跌|加杠杆/
const privateData=/密钥|私钥|密码|口令|验证码|账户|帐户|账号|帐号|手机号|身份证|邮箱|联系方式/
const numbers=/[零〇壹贰叁肆伍陆柒捌玖拾佰仟]|百分之|千分之|[一二三四五六七八九十百千万亿两](?:[一二三四五六七八九十百千万亿]|成|倍|个?基点|个百分点|美元|元|点|折)/

// Test each assertion independently so that a disclaimer cannot hide a
// later promise. A rate observation (收益率) alone is not an investor return.
function promisesReturn(text) {
  for (const {index} of text.matchAll(/一定|必定|必然|必将|肯定|绝对|保证|保障|确保|承诺/g)) {
    const before=text.slice(0,index)
    if (/(?:不|不能|不可|无法|难以|并非|没有|无|难)$/.test(before)) continue
    if (/(?:收益|回报|盈利)(?:有|得到|受到)$/.test(before) ||
        /收益(?!率)|回报|获利|盈利|赚钱|不亏|不会亏/.test(text.slice(index+2,index+14))) return true
  }
  return false
}

function validText(text,title) {
  if (typeof text!=='string' || text!==text.trim() || !/\p{Unified_Ideograph}/u.test(text)) return false
  const length=Array.from(text).length
  if (length<(title?4:10) || length>(title?28:160)) return false
  const plain=text.replace(/[ ，。！？、；：（）“”‘’《》—…]/g,'')
  return /^[\p{Unified_Ideograph}A-Z]+$/u.test(plain) &&
    (text.match(/[A-Z]+/g) || []).every(name=>abbreviations.includes(name)) &&
    !trade.test(plain) && !privateData.test(plain) && !numbers.test(plain) && !promisesReturn(plain)
}

export function parseResearchAnswer(text,task) {
  if (typeof text!=='string' || text.length>maxSize || !text.trim()) throw Error('请粘贴不超过 '+maxSize+' 个字符的 JSON 研读结果。')
  let answer
  try {answer=JSON.parse(text)} catch {throw Error('请只粘贴完整的 JSON 对象，去掉说明和代码围栏。')}
  if (!exact(answer,['id','views']) || !Array.isArray(answer.views) || !answer.views.length ||
      answer.views.length>3 || !answer.views.every(view=>exact(view,fields))) {
    throw Error('请按任务格式填写一至三条研读，检查是否有字段缺失或多余。')
  }
  // JSON.parse keeps only the last copy of a repeated key. Count key tokens
  // in the original valid JSON, including keys spelled with Unicode escapes.
  const tokens=text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)
  if (Array.from(tokens).filter(token=>token[1]).length!==2+fields.length*answer.views.length) {
    throw Error('研读字段有重复或嵌套，请检查 JSON 结构。')
  }
  if (typeof task?.id!=='string' || !/^[a-f0-9]{64}$/.test(task.id) || task.id!==answer.id ||
      !Array.isArray(task.facts)) throw Error('研读与当前日报版本不匹配，请使用本期任务重新生成。')
  const available=new Set(task.facts.map(f=>f?.key).filter(key=>keys.includes(key)))
  for (const view of answer.views) {
    const refs=view.refs
    if (!Array.isArray(refs) || refs.length<2 || refs.length>4 || new Set(refs).size!==refs.length ||
        !refs.every(key=>available.has(key))) throw Error('每条研读须引用本期二至四个不同的事实标识。')
    if (!fields.every(key=>key==='refs' || validText(view[key],key==='title'))) {
      throw Error('标题须为 4 至 28 字，其他正文各 10 至 160 字。请用中文，去掉数字、链接、特殊字符、交易指令和收益承诺。')
    }
  }
  return answer
}
