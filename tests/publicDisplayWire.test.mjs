import test from 'node:test'
import assert from 'node:assert/strict'
import {validatePublicDisplayConfig} from '../scripts/public-display-build.mjs'
import {directoryFocus,directoryIntent,directoryMasked,directoryPath,directoryPhase,directoryOpenNotice,childPhase,childInteraction,interactionNotice,command,displayPath,readCommand,readNotice,notice,publicRefreshEligible,
  supportedSymbol,panDirection} from '../ui/publicDisplayWire.js'
const testOptions={testBuild:true}, cfg={origin:'https://market.quotes.test:9443',pagesOrigin:'https://pages.tidal.test:9443',fixture:true}
const prod={origin:null,pagesOrigin:null,fixture:false}
const tuple={symbol:'NVDA',period:'15m',window:0}
const normal={kind:'tidal-public-display',version:1,status:'ready',...tuple}
test('production config is insular, and test origins cannot become its configured endpoint',()=>{
  assert.deepEqual(validatePublicDisplayConfig(prod),prod)
  assert.deepEqual(validatePublicDisplayConfig(cfg,testOptions),cfg)
  assert.throws(()=>validatePublicDisplayConfig(cfg))
  for(const origin of ['http://market.quotes.test:9443','http://127.0.0.1','https://origin.test/path','https://user@origin.test',
    'https://origin.test?foo=true','https://origin.test#hello','https://127.0.0.1','https://xn--abc.test','https://pages.tidal.test:9443']){
    assert.throws(()=>validatePublicDisplayConfig({...cfg,origin},testOptions))
  }
})
test('isolated fixture and configured release never share a namespace; the KRX row and day are unaddressable',()=>{
  assert.equal(displayPath(prod,'NVDA','1m',0),null)
  assert.equal(displayPath(cfg,'NVDA','15m',0),'/fixture/public/display/alpaca/NVDA/15m/0')
  assert.equal(displayPath({...cfg,fixture:false},'AAPL','1h',2),'/public/display/alpaca/AAPL/1h/2')
  assert.equal(supportedSymbol('000660.KS'),false)
  for(const extra of [['000660.KS','1m',0],['NVDA','1d',0],['nvda','1m',0],['../AAPL','1m',0],['NVDA','1m','0'],['NVDA','1m',3]])
    assert.equal(displayPath(cfg,...extra),null)
})
test('every child phase must match exact window, origin, tuple and closed six-key schema',()=>{
  const source={}
  const valid={origin:cfg.origin,source,data:normal}
  assert.equal(childPhase(valid,cfg.origin,source,tuple),'ready')
  for(const changes of [{origin:'null'},{origin:cfg.pagesOrigin},{source:{}},
    {data:{...normal,status:'admitted-but-no-chart'}},{data:{...normal,window:1}},{data:{...normal,period:'1d'}},
    {data:{...normal,symbol:'AAPL'}},{data:{...normal,quote:19}},{data:{...normal,at:'x'}},{data:{...normal,version:2}}]){
    assert.equal(childPhase({...valid,...changes},cfg.origin,source,tuple),null)
  }
  for(const status of ['partial','empty','stale','unavailable'])assert.equal(childPhase({...valid,data:{...normal,status}},cfg.origin,source,tuple),status)
})
test('bridge control and reports cannot pass price or an arbitrary source',()=>{
  const source={}
  const req=command('prepare',1,tuple)
  assert.deepEqual(readCommand(req),req)
  assert.equal(readCommand(command('commit',1,tuple)),null)
  assert.equal(readCommand({...req,url:'https://host.test'}),null)
  const signal={origin:cfg.pagesOrigin,source,data:notice('rendered',1,'no-signal')}
  assert.deepEqual(readNotice(signal,cfg.pagesOrigin,source),signal.data)
  assert.equal(readNotice({...signal,source:{}},cfg.pagesOrigin,source),null)
})
test('visibility, pause, active pointer, failure and historical views each stop scheduled refresh',()=>{
  const yes={opened:true,active:true,visible:true,intersects:true,online:true,isLatest:true,paused:false,dragging:false,failed:false,ready:true}
  assert.equal(publicRefreshEligible(yes),true)
  for(const key of Object.keys(yes))assert.equal(publicRefreshEligible({...yes,[key]:!yes[key]}),false,key)
  assert.equal(panDirection(57,12),1);assert.equal(panDirection(57,81),0)
})


test('child display interactions are finite, exact-frame-only, and separate from promotion and market values',()=>{
  const source={}, data={kind:'tidal-public-interaction',version:1,state:'holding',...tuple}
  const bound={origin:cfg.origin,source,data}
  for(const state of ['holding','parked','current']){
    const event={...bound,data:{...data,state}}
    assert.equal(childInteraction(event,cfg.origin,source,tuple),state)
    assert.equal(childPhase(event,cfg.origin,source,tuple),null)
  }
  for(const bad of [{...bound,origin:'null'},{...bound,source:{}},{...bound,data:{...data,version:'1'}},
    {...bound,data:{...data,window:'0'}},{...bound,data:{...data,window:2}},{...bound,data:{...data,symbol:'AAPL'}},
    {...bound,data:{...data,period:'4h'}},{...bound,data:{...data,state:'ready'}},{...bound,data:{...data,price:1}},
    {...bound,data:{...data,position:12}},{...bound,data:{...data,time:'2026-01-01'}}]){
    assert.equal(childInteraction(bad,cfg.origin,source,tuple),null)
  }
  const relay={origin:cfg.pagesOrigin,source,data:interactionNotice(7,'parked')}
  assert.deepEqual(readNotice(relay,cfg.pagesOrigin,source),relay.data)
  assert.equal(readNotice({...relay,source:{}},cfg.pagesOrigin,source),null)
  assert.equal(readNotice({...relay,data:{...relay.data,coordinates:[1,2]}},cfg.pagesOrigin,source),null)
})

test('completed-day test views require deliberate isolated build opt-in; the ordinary/would-be production paths cannot request them',()=>{
 const config={...cfg,dailyFixture:true}
 assert.deepEqual(validatePublicDisplayConfig(config,testOptions),config)
 assert.throws(()=>validatePublicDisplayConfig(config))
 assert.throws(()=>validatePublicDisplayConfig({...prod,dailyFixture:true},testOptions))
 assert.equal(displayPath(config,'NVDA','1d',2),'/fixture/public/display/alpaca/NVDA/1d/2')
 assert.equal(displayPath({...config,fixture:false},'NVDA','1d',2),null)
 const source={}, t={symbol:'NVDA',period:'1d',window:1}
 const event={origin:cfg.origin,source,data:{kind:'tidal-public-display',version:1,status:'partial',...t}}
 assert.equal(childPhase(event,cfg.origin,source,t,config),'partial')
 assert.equal(childPhase(event,cfg.origin,source,t,cfg),null)
})


test('public directory activation uses exactly one finite fixture-only path',()=>{
  const directory={...cfg,dailyFixture:true,directoryFixture:true}
  assert.deepEqual(validatePublicDisplayConfig(directory,testOptions),directory)
  assert.throws(()=>validatePublicDisplayConfig(directory))
  assert.throws(()=>validatePublicDisplayConfig({...prod,directoryFixture:true},testOptions))
  assert.equal(directoryPath(cfg),null)
  assert.equal(directoryPath(directory),'/fixture/public/display/alpaca/directory')
  const prepare=command('prepare-directory',1)
  assert.deepEqual(readCommand(prepare,directory),prepare)
  assert.equal(readCommand(prepare,cfg),null)
  assert.equal(readCommand({...prepare,query:'NVDA'},directory),null)
})
test('directory phase, navigation and focus expose only their closed fields; KRX static intent never authorizes a market path',()=>{
  const source={}, directory={...cfg,directoryFixture:true}, origin=cfg.origin
  const event=data=>({origin,source,data})
  const status={kind:'tidal-public-stock-directory',version:1,status:'partial'}
  const intent={kind:'tidal-public-stock-directory-intent',version:1,symbol:'000660.KS'}
  assert.equal(directoryPhase(event(status),origin,source),'partial')
  assert.equal(directoryPhase(event({...status,price:100}),origin,source),null)
  assert.equal(directoryPhase(event({...status,status:'hidden'}),origin,source),null)
  assert.equal(directoryIntent(event(intent),origin,source),'000660.KS')
  assert.equal(displayPath(directory,'000660.KS','1m',0),null)
  for(const extra of [{price:100},{time:'09:30'},{query:'nvda'},{symbol:'../NVDA'},{symbol:'nvda'}]){
    assert.equal(directoryIntent(event({...intent,...extra}),origin,source),null)
  }
  assert.equal(directoryIntent(event(intent),origin,{}),null)
  assert.equal(directoryIntent(event(intent),'null',source),null)
  const focus=directoryFocus(7,'NVDA')
  assert.deepEqual(readCommand(focus,directory),focus)
  assert.equal(readCommand({...focus,query:'confidential'},directory),null)
  const relay={...event(directoryOpenNotice(7,'NVDA')),origin:cfg.pagesOrigin}
  assert.deepEqual(readNotice(relay,cfg.pagesOrigin,source),relay.data)
})


test('directory masking only accepts closed local commands and exact admitted remote acknowledgments',()=>{
  const directory={...cfg,directoryFixture:true}, source={}
  const mask=command('mask-directory',4)
  assert.deepEqual(readCommand(mask,directory),mask)
  assert.equal(readCommand(mask,cfg),null)
  assert.equal(readCommand({...mask,symbol:'NVDA'},directory),null)
  const data={kind:'tidal-public-stock-directory-masked',version:1}
  const response={data,origin:cfg.origin,source}
  assert.equal(directoryMasked(response,cfg.origin,source),true)
  assert.equal(directoryMasked({...response,source:{}},cfg.origin,source),false)
  assert.equal(directoryMasked({...response,data:{...data,time:'09:31'}},cfg.origin,source),false)
  const relay={data:notice('directory-masked',4),origin:cfg.pagesOrigin,source}
  assert.deepEqual(readNotice(relay,cfg.pagesOrigin,source),relay.data)
})
