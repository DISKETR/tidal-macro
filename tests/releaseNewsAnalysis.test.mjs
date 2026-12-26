import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {transformSync} from 'esbuild'
import {storyAnalysis} from '../ui/releaseNewsAnalysis.js'

const jsx=registerHooks({load(url,context,next){
  if (!url.endsWith('.jsx')) return next(url,context)
  const {code}=transformSync(readFileSync(new URL(url),'utf8'),{loader:'jsx'})
  return {format:'module',source:code,shortCircuit:true}
}})
const {createReleaseNews,createStoryReleaseLink}=await import('../ui/releaseNews.jsx')
jsx.deregister()
const react={createElement:(tag,props,...children)=>({tag,props,children})}
const link=createStoryReleaseLink(react)
const story={source:'CoinDesk',score:4,topic:'mstr',iso:'2026-12-22T06:27:57+00:00',
  url:'https://www.coindesk.com/news',raw:'Crypto execs tell Coinbase CEO Armstrong'}
const now=Date.parse(story.iso)
const analyze=values=>storyAnalysis({...story,...values},now)

test('Only already published, high-priority RSS headlines qualify',()=>{
  for (const fields of [{score:3},{score:'5'},{score:6},{id:'curated'},{raw:' '},{iso:'2026-12-22'},
    {iso:'2026-12-22T06:27:58Z'}]) assert.equal(analyze(fields),null)
  assert.equal(storyAnalysis(story,NaN),null)
  assert.equal(storyAnalysis(null,now),null)
  assert.equal(storyAnalysis(story,now-1),null)
  assert.ok(analyze({score:5}))
})

test('Media tags do not imply corporate purchases or a verified central bank decision',()=>{
  const platform=analyze({})
  assert.match(platform.label,/交易平台/)
  assert.doesNotMatch(JSON.stringify(platform),/MSTR|买币|增持/)
  const rates=analyze({raw:'Bitcoin falls as inflation data points to rate hikes',topic:'fed'})
  assert.match(rates.label,/媒体/)
  assert.match(rates.retract,/利率期货/)
  assert.match(analyze({raw:'Bitcoin ETF inflows'}).flow,/净申赎/)
  assert.match(analyze({raw:'Bitcoin open interest'}).flow,/合约张数/)
})

test('Official analysis needs a matching source, host and original headline',()=>{
  const fed={source:'美联储',raw:'Federal Reserve issues FOMC statement',url:'https://www.federalreserve.gov/newsevents/'}
  assert.match(analyze(fed).pricing,/会前利率期货/)
  for (const f of [{source:'CoinDesk'},{url:'https://federalreserve.gov.example.com/'},
    {url:'https://example.org@www.federalreserve.gov/'},{url:'invalid'},{raw:'Comment on FOMC statement'}])
    assert.equal(analyze({...fed,...f}).label,'标题线索')
  const trade=analyze({source:'BEA',raw:'U.S. International Trade in Goods and Services, October 2026',
    url:'https://www.bea.gov/news/'})
  assert.match(trade.retract,/进口下滑/)
  assert.match(analyze({source:'欧洲央行',raw:'Monetary policy decisions',url:'https://www.ecb.europa.eu/press/'}).flow,/欧元区/)
})

test('Unverified stories get conditional checks, never a link or a replay answer',t=>{
  t.mock.method(Date,'now',()=>now)
  const card=link({story})
  assert.equal(card.props['data-story-analysis'],'')
  const content=JSON.stringify(card)
  assert.match(content,/资金流向与提前定价均待核实/)
  assert.match(content,/撤回条件/)
  assert.doesNotMatch(content,/data-release-|button|href|Armstrong/)
  assert.equal(createReleaseNews(react)({study:{phase:'blind'},stories:[story]}),null)
})

test('A verified release keeps both return anchors without a second conditional card',t=>{
  t.mock.method(Date,'now',()=>now)
  const pce={source:'BEA',score:5,topic:'pce',iso:'2026-11-25T13:30Z',
    url:'https://www.bea.gov/news/2026/personal-income-and-outlays-october-2026',
    raw:'Personal Income and Outlays, October 2026'}
  const visits=[]
  const result=link({story:pce,go:(...args)=>visits.push(args)})
  const id='bea-pce-2026-11-25'
  assert.equal(result.props['data-story-release'],id)
  assert.doesNotMatch(JSON.stringify(result),/data-story-analysis/)
  result.children.forEach(item=>item.props.onClick())
  assert.deepEqual(visits,[['graph','release:'+id,undefined,'story-release:'+id],
    ['replay','release:'+id,undefined,'story-review:'+id]])
})
