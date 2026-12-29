// node tests/visualSystem.browser.mjs. Supports INDEX_HTML, QA_STORE and CHROMIUM_PATH
// to exercise the Pages build and its matching public snapshot without network traffic.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {chromium} from 'playwright'

const {INDEX_HTML,QA_STORE,CHROMIUM_PATH}=process.env
const base='http://127.0.0.1:19150/tidal-macro/'
const html=readFileSync(INDEX_HTML||'public/index.html')
const browser=await chromium.launch({executablePath:CHROMIUM_PATH||undefined})
const problems=[]
const sizes=[[1440,900],[320,844],[1280,720],[390,844],[1366,768],[768,1024],[1920,1080],[320,640]]
console.log(browser.version(),createHash('sha256').update(html).digest('hex'))

function chartLabels(svg) {
  const area=svg.getBoundingClientRect()
  const boxes=Array.from(svg.querySelectorAll('text')).map(node=>{
    const {left,right,top,bottom}=node.getBoundingClientRect()
    return {text:node.textContent,size:getComputedStyle(node).fontSize,left,right,top,bottom}
  }).filter(r=>r.right>r.left && r.bottom>r.top)
  const issues=[]
  for (const [i,r] of boxes.entries()) {
    if (r.size!=='12px') issues.push(['size',r])
    if(r.left<area.left-1||r.right>area.right+1||r.top<area.top-1||r.bottom>area.bottom+1)
      issues.push(['clipped',r])
    for(const prev of boxes.slice(0,i)) {
      const dx=Math.min(r.right,prev.right)-Math.max(r.left,prev.left)
      const dy=Math.min(r.bottom,prev.bottom)-Math.max(r.top,prev.top)
      if (dx>.5 && dy>.5) issues.push(['intersection',r,prev])
    }
  }
  return {count:boxes.length,issues}
}

async function audit([width,height]) {
  const mobile=width<=768
  const p=await browser.newPage({viewport:{width,height},hasTouch:mobile,isMobile:mobile,
    locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'})
  p.setDefaultTimeout(15000)
  p.on('pageerror',e=>problems.push([width,'pageerror',e.message]))
  await p.clock.setFixedTime(new Date('2026-12-29T08:27:04Z'))
  await p.routeWebSocket('**/*',ws=>ws.close())
  await p.route('**/*',r=>{
    const url=r.request().url().split(/[?#]/)[0]
    if(url===base) return r.fulfill({body:html,contentType:'text/html;charset=utf-8'})
    const file=/^store\/(version|market|report|calendar|news)\.json$/.exec(url.slice(base.length))?.[1]
    if(!url.startsWith(base)||!file) return r.abort()
    return r.fulfill({path:join(QA_STORE||'public/store',file+'.json'),contentType:'application/json'})
  })
  const axes={}
  async function route(name,ready) {
    await p.goto(base+'#'+name)
    await p.locator(ready).first().waitFor()
    await p.evaluate(()=>document.fonts.ready)
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const extra=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth)
    assert(extra<=1,name+' overflow '+extra)
  }
  async function ticks(name,selector) {
    const svg=p.locator(selector).first()
    await svg.locator('text').first().waitFor()
    const {count,issues}=await svg.evaluate(chartLabels)
    assert(count>1,name+' missing axes')
    if (issues.length) problems.push([width,name,issues])
    axes[name]=count
  }
  try {
    await route('home','.compare .homePlot svg text')
    const chrome=await p.evaluate(()=>{
      const style=selector=>getComputedStyle(document.querySelector(selector))
      const root=style(':root')
      const token=k=>root.getPropertyValue('--ui-'+k).trim()
      const nav=innerWidth<=768?'.siteQuick button':'.side nav button'
      const buttons=[...document.querySelectorAll(nav+',.top .searchBtn,.compare .head .seg button,.compare .expandChart')]
      return {
        title:style('.top h1').fontSize,body:style('body').fontSize,
        heading:style('.compare h2').fontSize,nav:style(nav).fontSize,
        min:Math.min(...buttons.map(el=>el.getBoundingClientRect().height)),
        spaces:[1,2,3,4,5,6].map(i=>token('space-'+i)),
        colors:['primary','on-primary','active','warning','muted','focus'].map(token),
        key:style('.top .searchBtn kbd').fontSize
      }
    })
    assert.deepEqual([chrome.title,chrome.body,chrome.heading,chrome.nav,chrome.key],
      [width<=670?'16px':'20px','14px','16px','14px','12px'])
    assert.deepEqual(chrome.spaces,['4px','8px','12px','16px','20px','24px'])
    assert(chrome.colors.every(Boolean)&&chrome.colors[0]!==chrome.colors[3])
    assert(chrome.min>=44,JSON.stringify(chrome))
    await ticks('home','.compare .homePlot svg')
    await ticks('flow','.etfPanel .homePlot svg')
    const button=p.locator('.compare .expandChart')
    await button.focus()
    await p.keyboard.press('Tab')
    assert(await p.evaluate(()=>{
      const el=document.activeElement,s=getComputedStyle(el)
      return el.matches('.compare .seg button:focus-visible')&&s.outlineStyle==='solid'&&parseFloat(s.outlineWidth)>=2
    }),'chart focus')
    await route('cross','.compare[data-full] [role=img] svg text')
    await ticks('comparison','.compare [role=img] svg')
    await p.locator('.compare .expandChart').click()
    await ticks('dialog','.chartSheet [role=img] svg')
    await p.keyboard.press('Escape')
    await route('replay','.replayChart [role=img] svg text')
    await ticks('replay','.replayChart [role=img] svg')
    // QA-150-R3: the Pages font stack used to overlap the first two years.
    // Verify the labels survive, in addition to checking their painted boxes.
    const fed='.historyChart [role=img] svg'
    await route('fed',fed+' text')
    await ticks('fed',fed)
    const dates=await p.locator(fed).first().locator('text').allTextContents()
    assert.equal(dates.filter(s=>/^\d{4}-\d\d-\d\d$/.test(s)).length,3,JSON.stringify(dates))
    await ticks('liquidity','.historyChart [role=img][aria-label*="净流动性"] svg')
    if(width===1440 || width===320) {
      await route('learn','.learning .lr-lesson')
      const fonts=await p.evaluate(()=>['.lr-lesson','em','small','.lr-row button','.lr-actions button'].map(sel=>[
        ...new Set([...document.querySelectorAll('.learning '+sel)].filter(n=>n.checkVisibility()).map(n=>{
          if(n.matches('button')&&n.getBoundingClientRect().height<44) throw Error(sel+' below 44px')
          return getComputedStyle(n).fontSize
        }))
      ]))
      console.log('learning',width,fonts)
      assert.deepEqual(fonts[0],['14px'])
      assert(fonts[1].concat(fonts[2]).every(size=>size==='12px'))
      assert(fonts[3].concat(fonts[4]).every(size=>size==='14px'))
    }
    console.log(width,height,axes)
  } finally {await p.close()}
}

try {
  for(let i=0;i<sizes.length;i+=3) {
    const results=await Promise.allSettled(sizes.slice(i,i+3).map(audit))
    results.forEach((r,j)=>{if(r.status==='rejected') problems.push([sizes[i+j],r.reason.stack])})
  }
  if(problems.length) console.error(JSON.stringify(problems,null,2))
  assert.equal(problems.length,0)
} finally {await browser.close()}
