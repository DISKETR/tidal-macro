import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'
import test from 'node:test'
import {transformSync} from 'esbuild'
import {hookFixture} from './reactHookFixture.mjs'

// Load JSX in memory so these tests use the source independently of public/index.html.
const jsx=registerHooks({load(url,context,next) {
  if (!url.endsWith('.jsx')) return next(url,context)
  const {code}=transformSync(readFileSync(new URL(url),'utf8'),{loader:'jsx'})
  return {format:'module',source:code,shortCircuit:true}
}})
const {calendarCoverage,createCalendar}=await import('../ui/calendar.jsx')
jsx.deregister()

const now=Date.parse('2026-12-20T10:00Z')
const event=(source,offset=1000)=>({source,iso:new Date(now+offset).toISOString(),id:source,score:2,title:'日程'})
const coverage=(items,props={})=>calendarCoverage({calendarData:{items},events:[],batchState:'synced',now,...props})

test('calendar coverage uses dated records, independently of news, source counts and stale rows',()=>{
  const items=[event('BEA'),event('BEA'),event('美联储'),event('BLS',0),{source:'ECB',iso:'invalid'},event(false)]
  const calendarData={items,sources:{BLS:{ok:true,count:99},BEA:{ok:false}}}
  const result=coverage(items,{calendarData,feed:{sources:{BLS:{ok:true}}}})
  assert.deepEqual(result,coverage(items,{calendarData,feed:{sources:{BLS:{ok:false}}}}))
  assert.match(result,/当前未收录 BLS 未来排期/)
  assert.match(result,/未来排期涵盖 BEA、美联储/)
  assert.match(result,/BLS 的自动日程仅有历史记录/)
  assert.match(result,/BEA 在该快照中未更新/)
  assert.doesNotMatch(result,/ECB|false|BLS 在该快照中未更新/)
  assert.doesNotMatch(coverage([event('BLS')],{feed:{sources:{BLS:{ok:false}}}}),/当前未收录/)
})

test('manual BLS records are distinct from automatic coverage and expire at release time',()=>{
  const events=[event('BLS')]
  const before=coverage([event('BEA')],{events})
  assert.match(before,/BLS 未来排期仅收录手工精选事件，可能不完整/)
  assert.doesNotMatch(before,/涵盖 BEA、BLS|当前未收录/)
  const after=coverage([],{events,now:now+1000})
  assert.match(after,/当前未收录 BLS 未来排期/)
  assert.doesNotMatch(after,/手工/)
})

test('manual selections never imply a complete schedule and can coexist with automatic rows',()=>{
  const events=[event('BLS'),event('ECB')]
  const onlyManual=coverage([],{events,batchState:'local'})
  assert.match(onlyManual,/手工精选/)
  assert.match(onlyManual,/手工收录的未来事件（ECB）/)
  assert.doesNotMatch(onlyManual,/当前未收录 BLS/)
  const mixed=coverage([event('BLS',2000)],{events})
  assert.match(mixed,/未来排期涵盖 BLS/)
  assert.match(mixed,/手工收录的未来事件（BLS、ECB）/)
  assert.doesNotMatch(mixed,/仅收录手工精选|当前未收录/)
})

test('pending reads make no gap claim and local data does not imply a successful sync',()=>{
  for (const props of [{batchState:'pending'},{loading:true}]) {
    assert.equal(coverage([],props),'正在读取日历…')
  }
  const local=coverage([],{batchState:'local'})
  assert.match(local,/本地日历快照，未确认最新排期/)
  assert.match(local,/暂无自动收录的未来排期/)
  assert.doesNotMatch(local,/同步成功|新增|失败/)
  assert.match(local,/当前未收录 BLS 未来排期/)
})

test('only the full calendar offers the official link and filters do not manufacture gaps',t=>{
  const hooks=hookFixture()
  const React={...hooks,useRef:current=>({current}),createElement:(type,props,...children)=>({type,props:props??{},children})}
  const official='https://www.bls.gov/schedule/'
  globalThis.location={hash:'#calendar'}
  globalThis.history={state:{tidalEntry:'test'}}
  t.after(()=>{delete globalThis.location;delete globalThis.history})
  function render(items,props={},view={},events=[]) {
    const Calendar=createCalendar({React,events,replay:{}})
    history.state.calendarView={focus:'',...view}
    const schedule=Calendar({calendarData:{items},calendar:items,now,...props}).children.at(-1)
    const tree=hooks.snapshot(()=>schedule.type(schedule.props))
    const section=tree.children[0]
    const disclosure=section.children.find(child=>child?.props?.className==='calendarScope')
    if (disclosure) {
      assert.equal(disclosure.type,'details')
      assert(!disclosure.props.open)
      assert.equal(disclosure.children[0].type,'summary')
    }
    const note=disclosure?.children.find(child=>child?.props?.['data-calendar-coverage']==='')
    const link=note?.children.find(child=>child?.type==='a')
    return {note,link,empty:section.children.at(-1)}
  }
  const missing=render([event('BEA')])
  assert.equal(missing.note.props.role,'status')
  assert.equal(missing.link.props.href,official)
  assert.equal(render([],{compact:true}).note,undefined)
  const pending=render([],{loading:true})
  assert.equal(pending.link.props.href,official)
  assert(!pending.empty)
  const selected=render([],{batchState:'local'},{minScore:5},[event('BLS')])
  assert.equal(selected.link.props.href,official)
  assert.match(selected.note.children[0],/手工精选/)
  assert.match(selected.empty.children[0],/重要程度筛选/)
  for (const view of [{minScore:5},{future:false}]) {
    const filtered=render([event('BLS')],{},view)
    assert(filtered.empty)
    assert.equal(filtered.link.props.href,official)
    assert.match(filtered.note.children[0],/未来排期涵盖 BLS/)
  }
})

test('P6-136: reviewed BLS rows are distinguishable even without the sources envelope',()=>{
  const bls={...event('BLS'),iso:'2027-01-08T13:30Z',fallback:'reviewed',reviewed:'2026-12-26',topic:'jobs'}
  const value=calendarCoverage({calendar:[bls],events:[],now:Date.parse('2026-12-26T06:00Z')})
  assert.match(value,/BLS 官网摘录 · 2026-12-26 核对 · 非实时/)
  assert.doesNotMatch(value,/未来排期涵盖 BLS/)
  assert.match(value,/未来未收录 CPI、PPI、JOLTS/)
  assert.match(value,/排期空档仅表示未收录/)
})
