// Browser contract fixtures only. Backend provider/authorization tests are separate.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright'
const html=readFileSync('public/index.html','utf8'),time='2026-12-17T17:21:01.000000Z'
let privateMode=false,mode='delay',release,apiHits,socketHits
const payload=(symbol,status='fresh')=>({symbol,status,denomination:'source_unit_unverified',source:'finnhub',high:symbol==='NVDA'?191.125:301.75,highDate:'2026-12-03',low:symbol==='NVDA'?89.991:207.121,lowDate:'2026-03-04',queriedAt:time})
const server=createServer(async(req,res)=>{
 const u=new URL(req.url,'http://local'),path=u.pathname
 if(path==='/tidal-macro/'){res.setHeader('content-type','text/html; charset=utf-8');return res.end(privateMode?html.replace('</head>','<meta name="tidal-watchlist-mode" content="private-v1"></head>'):html)}
 if(/^\/tidal-macro\/store\/(market|news|calendar|report|version)\.json$/.test(path)){res.setHeader('content-type','application/json');return res.end(readFileSync('public/store/'+path.split('/').at(-1)))}
 if(!path.startsWith('/api/v1/')){res.statusCode=404;return res.end()}
 apiHits.push(path);let data={},status=200
 if(path.endsWith('/watchlist'))data={version:1,symbols:['NVDA','TSLA']}
 if(path.endsWith('/quotes'))data={items:[]}
 if(path.endsWith('/bars'))data={bars:[]}
 if(path.endsWith('/52-week')){
   const id=path.split('/').at(-2)
   if(mode==='delay'&&id==='NVDA')await new Promise(r=>{release=r})
   if(mode==='forbidden'){status=503;data={error:'feed_not_entitled'}}
   else if(mode==='throttle'){status=429;data={error:'provider_rate_limit'}}
   else if(mode==='not_available'){status=404;data={error:'metric_not_available'}}
   else if(mode==='incomplete')data={symbol:id,source:'finnhub',status:'unavailable',reason:'metric_incomplete'}
   else if(mode==='mismatch')data=payload('NVDA')
   else if(mode==='stale')data={...payload(id,'stale'),reason:'provider_rate_limit'}
   else data=payload(id)
 }
 res.writeHead(status,{'content-type':'application/json'});res.end(JSON.stringify(data))
})
await new Promise(r=>server.listen(0,'127.0.0.1',r))
const origin='http://127.0.0.1:'+server.address().port+'/tidal-macro/'
const browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH})
try{for(const width of [390,1440]){
 privateMode=false;apiHits=[];socketHits=0;release=null;mode='delay'
 const p=await browser.newPage({viewport:{width,height:840},hasTouch:width===390,isMobile:width===390})
 p.setDefaultTimeout(7000);await p.routeWebSocket('**/ws/v1/quotes',s=>{socketHits++;s.onMessage(()=>{})})
 await p.goto(origin+'#stock?symbol=NVDA');await p.getByText(/此公开页面不连接行情服务/).waitFor();assert.deepEqual(apiHits,[]);assert.equal(socketHits,0)
 privateMode=true;await p.reload();const card=p.getByLabel('52周区间')
 await card.getByText(/正在查询/).waitFor()
 for(let i=0;i<100&&!release;i++)await new Promise(r=>setTimeout(r,15))
 assert.equal(typeof release,'function')
 await p.evaluate(()=>location.hash='#stock?symbol=TSLA');await card.getByText('301.75 · 2026-12-03',{exact:true}).waitFor();release()
 await card.getByText('207.121 · 2026-03-04',{exact:true}).waitFor()
 const disclosure=await card.innerText();assert.match(disclosure,/查询于.*不是供应商数据截至时间.*币种未核实.*不与 IEX/);assert.doesNotMatch(disclosure,/191.125|美元|USD|EUR/)
 const retry=()=>p.getByRole('button',{name:'重新同步',exact:true}).click()
 mode='stale';await retry();await card.getByText(/旧缓存（来源请求过于频繁）/).waitFor();await card.getByText('301.75 · 2026-12-03',{exact:true}).waitFor()
 for(const [m,words] of [['forbidden','账户没有该数据的权限'],['throttle','来源请求过于频繁'],['not_available','来源没有这个指标'],['incomplete','来源未同时提供可核实的高低点和日期'],['mismatch','没有可核实的52周区间']]){
   mode=m;await retry();await card.getByText(words,{exact:true}).waitFor();assert.equal(await card.getByText('301.75 · 2026-12-03',{exact:true}).count(),0)
 }
 console.log(width+'px: public zero probes; delayed cross-symbol response ignored; valid dates/query attribution and unverified unit; stale, permission, throttling, partial and wrong identity handled')
 await p.close()
}}finally{await browser.close();await new Promise(r=>server.close(r))}
