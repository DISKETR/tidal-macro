import assert from 'node:assert/strict'
import test from 'node:test'
import {reviewStory} from '../lib/news.js'
import {historicalReleases} from '../ui/releaseStudy.js'
import {newsForRelease,releaseForStory} from '../ui/releaseNews.js'

const now=Date.parse('2026-11-25T13:30Z')
const event=topic=>historicalReleases.find(e=>e.id==='bea-'+topic+'-2026-11-25')
const article=(topic,slug,raw)=>reviewStory({topic,source:'BEA',iso:'2026-11-25T13:30:00+00:00',
  raw,url:'https://www.bea.gov/news/2026/'+slug})
const pce=article('pce','personal-income-and-outlays-october-2026','Personal Income and Outlays, October 2026')
const gdp=article('gdp','gdp-second-estimate-and-corporate-profits-3rd-quarter-2026',
  'GDP, (Second Estimate) and Corporate Profits, 3rd Quarter 2026')

test('Simultaneous PCE and GDP announcements round-trip to distinct articles and editions',()=>{
  for (const [story,period,version] of [[pce,'2026-10','月度首发'],[gdp,'2026-Q3','第二次估算']]) {
    const target=event(story.topic)
    const release=releaseForStory({...story,iso:'2026-11-25T21:30+08:00'},now)
    assert.equal(release.id,target.id)
    assert.equal(release.period,period)
    assert.equal(release.version,version)
    assert.equal(newsForRelease(target,[gdp,pce],now),story)
    assert.equal(newsForRelease(target,[gdp,pce],now-1),null)
    assert.equal(newsForRelease(target,[],now),null)
  }
})

test('Neither shared dates nor matching titles or topics can substitute for a verified BEA release',()=>{
  const state=article('gdp','real-personal-consumption-expenditures-state-and-real-personal-income-state-2025',
    'Real Personal Consumption Expenditures by State and Real Personal Income by State, 2025')
  const county=article('gdp','gdp-county-and-personal-income-county-2025','GDP by County and Personal Income by County, 2025')
  for (const story of [state,county,{...gdp,raw:state.raw},{...pce,raw:county.raw},
    {...pce,raw:'Personal Income and Outlays, September 2026'},{...pce,raw:''},
    {...pce,id:event('gdp').id},{...pce,source:'BLS'},{...pce,topic:'gdp'},
    {...pce,url:gdp.url},{...pce,url:pce.url+'?new'},{...pce,url:'https://www.bea.gov/news/schedule'},
    {...pce,iso:'2026-11-25T13:31Z'},{...pce,iso:'2026-11-25T13:30'}]) {
    assert.equal(releaseForStory(story,now+60000),null)
    assert.equal(newsForRelease(event(story.topic),[story],now+60000),null)
  }
  assert.equal(releaseForStory(pce,NaN),null)
  assert.equal(newsForRelease({...event('pce'),title:event('gdp').title},[pce],now),null)
  assert.equal(newsForRelease({...event('gdp'),version:'第三次估算'},[gdp],now),null)
})

test('P6-136: December news and calendar resolve the same two auto IDs without crossing releases',()=>{
  const iso='2026-12-23T13:30:00+00:00',at=Date.parse(iso)
  const stories=[
    ['pce','Personal Income and Outlays, November 2026','personal-income-and-outlays-november-2026'],
    ['gdp','GDP, (Third Estimate), Industries, Corporate Profits, State GDP, and State Personal Income, 3rd Quarter 2026',
      'gdp-third-estimate-industries-corporate-profits-state-gdp-and-state-personal-income-3rd']
  ].map(([topic,raw,slug])=>reviewStory({topic,raw,iso,source:'BEA',url:'https://www.bea.gov/news/2026/'+slug}))
  for (const story of stories) {
    const id='auto-'+story.topic+'-2026-12-23'
    const target=historicalReleases.find(e=>e.id===id)
    assert.equal(releaseForStory(story,at-1),null)
    assert.equal(releaseForStory(story,at).id,id)
    assert.equal(newsForRelease(target,stories,at),story)
    assert.equal(releaseForStory({...story,raw:stories.find(s=>s!==story).raw},at),null)
  }
})
