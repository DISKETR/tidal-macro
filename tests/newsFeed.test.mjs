import test from 'node:test'
import assert from 'node:assert/strict'
import {NEWS_BATCH, matchNews, newsTime, pageNews} from '../ui/newsFeed.js'

const now=Date.parse('2026-12-20T02:00:00Z')
const rows=count=>Array.from({length:count},(_,i)=>Object.freeze({
  url:'https://example.test/news/'+(i+1), title:'消息 '+(i+1),
  raw:'release '+(i+1), topic:'macro', iso:'2026-12-19T01:00:00Z', score:2, source:'BLS',
}))
const ids=stories=>stories.map(s=>s.url)

test('latest follows upstream story order, excludes invalid and future times, and includes now',()=>{
  const [a,b,c,d,e]=rows(5)
  const records=Object.freeze([a,{...b,iso:'not a time'},{...c,iso:'2026-12-20T02:00:00.001Z'},
    {...d,iso:'2026-12-20T02:00:00Z'},e])
  assert.deepEqual(ids(matchNews(records,{now})),[a.url,d.url,e.url])
  assert.equal(matchNews(records,{now})[0],a)
})

test('important sorts all matching rows without changing their equal-score order or the input',()=>{
  const all=Object.freeze(rows(76).map((s,i)=>Object.freeze({...s,score:[0,33,74].includes(i)?5:2})))
  const matched=matchNews(all,{now,order:'重要'})
  assert.deepEqual(ids(matched),ids([all[0],all[33],all[74],...all.filter(s=>s.score===2)]))
  assert.deepEqual(ids(pageNews(matched).rows).slice(0,3),ids([all[0],all[33],all[74]]))
  assert.deepEqual(ids(matchNews(all,{now})),ids(all))
})

test('search scans all rows for title, original, glossary, source and topic label with original filter semantics',()=>{
  const stories=rows(70), target=stories[64]
  stories[64]={...target,title:'储备框架',raw:'FOMC Policy Notice',source:'Fed',score:5}
  const opts={now,labels:{macro:'宏观'},score:4,source:'Fed'}
  for (const query of ['储备','policy nOtIcE','联邦公开市场委员会','fed','宏观']) {
    assert.deepEqual(ids(matchNews(stories,{...opts,query})),[target.url])
  }
  assert.deepEqual(matchNews(stories,{...opts,source:'BLS',query:'policy'}),[])
  assert.deepEqual(matchNews(stories,{...opts,query:' '+stories[64].title}),[])
  const overrides=[{...stories[64],label:'自定义分类'}]
  assert.deepEqual(matchNews(overrides,{...opts,query:'宏观'}),[])
  assert.equal(matchNews(overrides,{...opts,query:'自定义分类'}).length,1)
})

test('each page counts only actual story rows and reports the exact remaining and final increment',()=>{
  assert.equal(NEWS_BATCH,30)
  for (const n of [0,1,29,30,31,59,60,61,136]) {
    const stories=Object.freeze(rows(n))
    let page=pageNews(stories)
    for (let upper=30;;upper+=30) {
      assert.equal(page.total,n)
      assert.equal(page.limit,upper)
      assert.equal(page.rows.length,Math.min(n,upper))
      assert.deepEqual(ids(page.rows),ids(stories.slice(0,upper)))
      assert.equal(page.remaining,Math.max(0,n-upper))
      assert.equal(page.nextCount,Math.min(30,Math.max(0,n-upper)))
      if (!page.nextCount) break
      page=pageNews(stories,page.limit+page.nextCount)
    }
    assert.deepEqual(ids(page.rows),ids(stories))
  }
})

test('restore by URL, never title or index; include the new batch after insertion and rename',()=>{
  const old=rows(100).map(s=>({...s,title:'相同的标题'}))
  const target=old[58].url
  const inserted=rows(5).map((s,i)=>({...s,url:'https://example.test/new/'+i,title:'相同的标题'}))
  const updated=[...inserted,...old.map(s=>s.url===target?{...s,title:'更正后的标题'}:s)]
  assert.equal(pageNews(old,60,target).limit,60)
  const back=pageNews(updated,60,target)
  assert.equal(back.limit,90)
  assert.equal(back.rows[63].url,target)
  assert.equal(back.rows[63].title,'更正后的标题')
  assert.equal(pageNews(updated,60).rows.length,60)
  assert.equal(pageNews(updated,60,'not-in-matched').rows.length,60)
  assert.equal(pageNews(updated,120,target).rows.length,105)
  assert.equal(pageNews(updated.slice(0,7),90,target).rows.length,7)
  assert.equal(pageNews(updated,60,updated[59].url).limit,60)
  assert.equal(pageNews(updated,60,updated[60].url).limit,90)
})

test('Beijing day, time and weekday switch at Beijing midnight, not at UTC or device midnight',()=>{
  assert.deepEqual(newsTime('2026-12-31T15:59:59Z'),{
    day:'2026-12-31', time:'23:59', full:'2026-12-31 23:59', heading:'2026 年 12 月 31 日 周四',
  })
  const next={day:'2027-01-01', time:'00:00', full:'2027-01-01 00:00', heading:'2027 年 1 月 1 日 周五'}
  assert.deepEqual(newsTime('2026-12-31T16:00:00Z'),next)
  assert.deepEqual(newsTime('2026-12-31T11:00:00-05:00'),next)
  assert.deepEqual(newsTime('2027-01-01T00:00:00+08:00'),next)
})
