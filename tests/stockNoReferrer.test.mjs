import test from 'node:test'
import assert from 'node:assert/strict'
import {validatePublicDisplayConfig} from '../scripts/public-display-build.mjs'
import {readyForParent,chartMayCommit,directoryPath,displayPath,bridgeProps} from '../ui/publicDisplayWire.js'
const cfg={protocol:'parent-v2',directory:true,origin:'https://quotes.example.org',pagesOrigin:'https://disketr.github.io',fixture:false}
test('directory needs explicit parent-v2 and an exact HTTPS origin, fixtures remain separate',()=>{
 assert.deepEqual(validatePublicDisplayConfig(cfg),cfg)
 assert.equal(directoryPath(cfg),'/public/display/alpaca/directory')
 assert.equal(directoryPath({...cfg,directory:false}),null)
 assert.equal(displayPath(cfg,'000660.KS','1m',0),null)
 assert.equal(displayPath(cfg,'NVDA','1d',0),null)
 assert.equal(displayPath(cfg,'NVDA','4h',2),'/public/display/alpaca/NVDA/4h/2')
 for(const x of [{directory:1},{origin:'https://evil.test'},{fixture:true},{pagesOrigin:'https://other.github.io'},
   {origin:'https://bad.github.io'},{origin:'https://-bad.net'},{origin:'http://quotes.test'},{directoryFixture:true},
   {dailyFixture:true},{protocol:'v1'},{bridge64:'x'},{origin:null},{origin:'https://user@example.org'}]){
   assert.throws(()=>validatePublicDisplayConfig({...cfg,...x}))
 }
})
test('the wrapper accepts only the correct child with the closed two-key handshake',()=>{
 const frame={},origin=cfg.origin,v={source:frame,origin,data:{kind:'tidal-display-hello',version:2}}
 assert.equal(readyForParent(v,origin,frame),true)
 for(const change of [{source:{}},{origin:'null'},{data:{...v.data,price:1}},{data:{...v.data,version:1}},{data:null}])
   assert.equal(readyForParent({...v,...change},origin,frame),false)
 assert.throws(()=>bridgeProps(cfg))
 assert.deepEqual(bridgeProps({...cfg,bridge64:Buffer.from('<b>行情</b>').toString('base64')}),{srcDoc:'<b>行情</b>'})
})
test('a WebKit hover never pins the wrong period after a deliberate focused switch',()=>{
 const old={period:'1m',window:0},req={control:{},how:'manual',tuple:{period:'15m',window:0}}
 assert.ok(chartMayCommit('holding',req,true,old))
 assert.ok(!chartMayCommit('holding',req,false,old))
 assert.ok(!chartMayCommit('holding',{...req,how:'auto'},true,old))
 assert.ok(!chartMayCommit('holding',{...req,tuple:old},true,old))
 assert.ok(chartMayCommit('current',req,false,old))
})
