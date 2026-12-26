import assert from 'node:assert/strict'
import test from 'node:test'
import seed from '../public/store/report.json' with {type:'json'}
import earlier from '../content/report-editions/136.json' with {type:'json'}
import later from '../content/report-editions/137.json' with {type:'json'}
import {issueRecord,validMetric} from '../ui/evidence.js'
import {buildResearchTask,parseResearchAnswer} from '../ui/reportLab.js'

const source=seed.reports[0]
const task=buildResearchTask(source)
const view={
  title:'风险偏好是否同步',
  refs:['btc','eth'],
  inference:'若币价同向变化，可能受到共同风险偏好的影响。',
  confirm:'对齐观测时段后，检查同步性是否仍然存在。',
  refute:'若币价持续背离，应重新核实共同因素。',
  limit:'BTC 和 ETH 的日线可能仍未收盘。',
}
const answer=(at=task,changes={})=>JSON.stringify({id:at.id,views:[{...view,...changes}]})
const reject=(text,at=task)=>assert.throws(()=>parseResearchAnswer(text,at),
  error=>error instanceof Error && /[\u4e00-\u9fff]/.test(error.message) && !error.message.includes('未公开标记'))

test('research tasks use only the dated reader’s eight exact quotes and never mutate the signed issue',()=>{
  const report=structuredClone(source)
  const before=issueRecord(report)
  assert.deepEqual(buildResearchTask(report),task)
  const {id,day,created,asOf,facts,prompt}=task
  assert.match(id,/^[a-f0-9]{64}$/)
  assert.deepEqual({day,created,asOf},{day:report.day,created:report.created,asOf:report.asOf})
  assert.deepEqual(facts.map(f=>f.key),['btc','eth','nasdaq','spx','gold','usd','us10y','vix'])
  assert.deepEqual(facts,report.metrics.map(item=>{
    assert(validMetric(report,item))
    const {key,name,value,unit,move,date,asOf}=item
    return {key,name,value,unit,move,date,asOf}
  }))
  assert.deepEqual(JSON.parse(prompt.split('\n').at(-1)),{id,day,created,asOf,facts})
  for (const field of Object.keys(view)) assert(prompt.includes('"'+field+'"'))
  assert.deepEqual(report,source)
  assert.deepEqual(issueRecord(report),before)
})

test('the task omits free text and extra fields but still binds the complete issue and admitted facts',()=>{
  const report=structuredClone(source)
  const marker='未公开标记'
  Object.assign(report,{theme:marker,lead:marker,note:marker,mode:marker,privateField:marker})
  Object.assign(report.metrics[0],{delay:marker,extra:marker})
  report.sections[0].rows[0].title=marker
  const changed=buildResearchTask(report)
  assert.deepEqual(changed.facts,task.facts)
  assert.notEqual(changed.id,task.id)
  assert.doesNotMatch(JSON.stringify(changed),/未公开标记|https?:|finance\.yahoo|treasury\.gov/i)
  reject(answer(),changed)
  report.metrics[0].move='-2.00%'
  assert.notEqual(buildResearchTask(report).id,changed.id)
  assert.equal(changed.facts[0].move,task.facts[0].move)
})

test('real same-day retained editions do not accept each other’s answers',()=>{
  const a=buildResearchTask(earlier),b=buildResearchTask(later)
  assert.equal(a.day,b.day)
  assert.notEqual(a.id,b.id)
  reject(answer(a),b)
  reject(answer(b),a)
  assert.deepEqual(parseResearchAnswer(answer(b),b),{id:b.id,views:[view]})
})

test('unreadable, ambiguous and incomplete issues do not produce a task',()=>{
  for (const bad of [null,{},[],{...source,day:'2026-12-12'},{...source,created:'2026-02-30T03:04Z'},
    {...source,created:source.day},{...source,asOf:source.day},{...source,newsAsOf:undefined},
    {...source,asOf:source.created.replace('Z','1Z')},{...source,newsAsOf:source.created.replace('Z','1Z')},
    {...source,sections:source.sections.slice(1)},{...source,metrics:null},{...source,metrics:source.metrics.slice(0,1)}]) {
    assert.equal(buildResearchTask(bad),null)
  }
  const report=structuredClone(source)
  report.sections[0].rows[0].links=[{proof:{}}]
  assert.equal(buildResearchTask(report),null)
  assert.equal(buildResearchTask({...source,metrics:source.metrics.slice(0,2)}).facts.length,2)
})

const patchMetric=(key,changes)=>({...source,metrics:source.metrics.map(m=>m.key===key?{...m,...changes}:m)})
test('omit bad quote metadata, duplicate keys or sources, wrong clocks, units and noncanonical values',()=>{
  for (const change of [
    {key:'etf'},{name:'未公开标记'},{source:'未公开标记'},{url:source.metrics[1].url},
    {frequency:'月度'},{date:'2026-12-11'},{asOf:source.metrics[0].date},{asOf:source.created.replace('Z','1Z')},
    {unit:'%'},{value:'10.20%'},{value:'-10.00'},{value:'0.00'},{value:'999999999999999999999.00'},
    {value:'001.23'},{value:'01,001.23'},{value:'12.34\n'},{value:'未公开标记'},{value:3.14},
    {move:3.14},{move:'未公开标记'},{move:'-123.00%'},{move:'+3.00 bp'},{move:'3.00%'},
    {move:'+3.0%'},{move:'-1.20%\n'},{move:'3e-5%'},{move:'+3.00％'},{move:'+1.20% 未公开标记'},
  ]) {
    const reduced=buildResearchTask(patchMetric('btc',change))
    assert(!reduced.facts.some(f=>f.key==='btc'))
    assert(!reduced.prompt.includes('未公开标记'))
    reject(answer(reduced),reduced)
  }
  for (const change of [{value:'4.50'},{move:'-0.10%'},{move:'0.00bp'},{asOf:source.created}]) {
    assert(!buildResearchTask(patchMetric('us10y',change)).facts.some(f=>f.key==='us10y'))
  }
  const duplicates=buildResearchTask({...source,metrics:[...source.metrics,source.metrics[0]]})
  assert.deepEqual(duplicates.facts,task.facts.slice(1))
})

test('keep valid displayed zeroes, basis points and readings after batch start but before signing',()=>{
  for (const move of ['0.00%','-0.00%','+0.00%','+1.20%']) {
    const edited=patchMetric('btc',{move,asOf:source.created})
    assert.deepEqual(buildResearchTask(edited).facts[0],{...task.facts[0],move,asOf:source.created})
  }
  const edited=patchMetric('us10y',{move:'0.00 bp'})
  assert.equal(buildResearchTask(edited).facts.find(f=>f.key==='us10y').move,'0.00 bp')
})

test('accept exact length, reference and view count boundaries in either field order',()=>{
  const min={...view,title:'行情分歧',inference:'观'.repeat(10)}
  const max={...view,title:'观'.repeat(28),limit:'观'.repeat(160),refs:['btc','eth','gold','us10y']}
  const result={views:[min,view,max],id:task.id}
  assert.deepEqual(parseResearchAnswer(JSON.stringify(result,null,2),task),result)
  assert.deepEqual(parseResearchAnswer(answer().padEnd(12000,' '),task),{id:task.id,views:[view]})
  reject(answer().padEnd(12001,' '))
})

test('strict JSON rejects extra, duplicate or missing keys, untrusted identifiers and malformed envelopes',()=>{
  for (const raw of [null,undefined,{},'','未公开标记','[]','null','"未公开标记"','{}','说明'+answer(),
    answer()+'\n未公开标记',answer().replace('"id":','"id":"未公开标记","id":'),
    answer().replace('"refs":','"r\\u0065fs":[],"refs":'),
    answer().replace('"id":','"__proto__":null,"id":'),answer().replace('"title":','"extra":'),
    JSON.stringify({id:task.id,views:[view],future:1}),JSON.stringify({id:task.id,views:[]}),
    JSON.stringify({id:task.id,views:[view,null]}),JSON.stringify({id:task.id,views:Array(4).fill(view)}),
    answer(task,{extra:'未公开标记'}),answer(task,{limit:undefined})]) reject(raw)
  for (const refs of [null,'btc',[],['btc'],['btc','btc'],['btc','etf'],['btc','BTC'],['btc',null],
    ['btc',['eth']],['btc','__proto__'],['btc','eth','gold','usd','vix']]) reject(answer(task,{refs}))
  reject(answer(),null)
})

test('model prose cannot inject prices, links, instructions or controls into any text field',()=>{
  for (const key of ['title','inference','confirm','refute','limit']) {
    for (const bad of [false,{},['观点'],null,'短句','纯'.repeat(key==='title'?29:161),
      key==='title'?'标普高':'观'.repeat(9),'VIX BTC ETH DXY']) reject(answer(task,{[key]:bad}))
    for (const fragment of ['５','2','③','涨百分之五','三成','五十个基点','<b>','\\','\n','\u202e','\u200b',
      '买入','卖，出','建议买','立即开多','梭哈','增持','下单','保证收益','密钥','账户密码','foo.bar','某人@某地']) {
      reject(answer(task,{[key]:'市场风险可能影响投资偏好'+fragment}))
    }
  }
})

test('QA-137-01 distinguishes common trade commands and quoted figures from descriptive Chinese',()=>{
  for (const inference of ['立即买比特币并卖掉以太坊','建议立刻把比特币全部卖掉','请现在购入比特币作为对冲',
    '比特币的最新价格为五千四百','黄金价格预计会升至三千六百','预期涨幅接近三点五个百分点']) {
    reject(answer(task,{inference}))
  }
  const inference='若 BTC、ETH 同向走强，需核对买盘、卖方报价和美元购买力变化。'
  assert.equal(parseResearchAnswer(answer(task,{inference}),task).views[0].inference,inference)
})

test('QA-137-01 checks return promises while allowing ordinary uncertainty and yield discussion',()=>{
  for (const inference of ['这些资产必定会有稳定回报','这种策略一定能够持续获利','相关资产将保证带来收益',
    '这种方法的投资回报有保障','这些资产肯定能赚钱且不会亏损','不能保证回报，但必然盈利']) {
    reject(answer(task,{inference}))
  }
  for (const limit of ['当前证据有限，回报无法保证。','历史走势不能保证收益持续。','同步表现不一定带来稳定回报。',
    '即便收益率回落，也无法保证风险偏好修复。','相关性回升时，仍需核实回报是否稳定。']) {
    assert.equal(parseResearchAnswer(answer(task,{limit}),task).views[0].limit,limit)
  }
})
