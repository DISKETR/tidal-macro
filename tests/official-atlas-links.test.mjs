import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {atlas} from '../content/atlas.ts'

test('official BoE and GENIUS links in the catalogue and its offline shell match the original cases',()=>{
  const shell=readFileSync(new URL('../public/index.html',import.meta.url),'utf8').split('/* TIDAL_UI_START */')[0]
  const boe=atlas.find(x=>x.id==='boe')
  const law=atlas.find(x=>x.id==='regulation')
  assert.equal(boe.url,'https://www.bankofengland.co.uk/monetary-policy')
  assert.match(boe.exampleUrl,/2022\/september\/bank-of-england-announces-gilt-market-operation$/)
  assert.equal(law.exampleUrl,'https://www.whitehouse.gov/fact-sheets/2025/07/fact-sheet-president-donald-j-trump-signs-genius-act-into-law/')
  assert.match(law.example,/2025 年 7 月 18 日/)
  for(const url of [boe.url,boe.exampleUrl,law.exampleUrl]) assert(shell.includes(JSON.stringify(url)),url)
  assert(!shell.includes('https://www.bankofengland.co.uk/monetary-policy-summary-and-minutes'))
  assert(!shell.includes('https://www.whitehouse.gov/fact-sheets/2025/07/fact-sheet-president-donald-trump-signs-genius-act-into-law/'))
})
