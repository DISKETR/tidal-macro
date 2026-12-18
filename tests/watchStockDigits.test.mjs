import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
const text=path=>readFileSync(new URL(path,import.meta.url),'utf8')
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')

test('deterministic licensed numerals travel inside the static page and only the private styles select them',()=>{
 const css=text('../ui/watchStockDigits.css'),page=text('../public/index.html'),scope=text('../ui/watchlist.css')
 const blobs=[...css.matchAll(/url\("data:font\/woff;base64,([A-Za-z0-9+/=]+)"\)/g)].map(x=>Buffer.from(x[1],'base64'))
 assert.deepEqual(blobs.map(digest),[
  'b9359e02330658ea159801d346bddd572e4ccb452282cba9f08452843dba6c76',
  'ac12f1819e50ebf9afb4c01ebb2510d46335eeef05b6b02e666a81776515ef88'
 ])
 assert(blobs.every(b=>b.subarray(0,4).toString()==='wOFF'));assert(blobs.reduce((n,x)=>n+x.length,0)<14000)
 assert.equal([...css.matchAll(/url\(/g)].length,2)
 assert(page.includes('Copyright 2011 The Roboto Project Authors'))
 assert(page.includes('SIL OPEN FONT LICENSE Version 1.1'))
 assert(page.includes('THE FONT SOFTWARE IS PROVIDED "AS IS"'))
 assert(css.includes('unicode-range:U+0020,U+0025,U+002B-0039,U+2212'))
 for(const line of scope.match(/^.*font-family:"Macro Watch Figures".*$/gm)||[])
  assert(line.includes('.watch-private-detail'))
 assert.equal((scope.match(/font-family:"Macro Watch Figures"/g)||[]).length,2)
})
