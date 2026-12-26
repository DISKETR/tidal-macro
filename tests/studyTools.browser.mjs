import assert from 'node:assert/strict'
import {drillKey} from '../ui/studyDrills.js'

export async function checkStudyTools(browser,base){
  for(const width of [390,1440,320]){
    const mobile=width<600
    const page=await browser.newPage({viewport:{width,height:mobile?844:936},hasTouch:mobile,isMobile:mobile})
    const errors=[],marker='private-fixture-136'
    page.on('pageerror',e=>errors.push(e.name))
    page.on('request',r=>{if((r.url()+r.postData()).includes(marker))errors.push('unexpected transfer')})
    page.setDefaultTimeout(10000)
    try{
      await page.route('https://**/*',route=>route.abort())
      await page.goto(base+'#learn')
      const btn=(name,root=page)=>root.getByRole('button',{name,exact:typeof name==='string'})
      const act=el=>mobile?el.tap():el.click()
      const modal=page.locator('dialog.pm-study[open]')
      const open=async name=>{
        await act(btn(name));await page.getByRole('dialog',{name,exact:true}).waitFor()
      }
      const close=async()=>{
        await act(btn('关闭',modal))
        await modal.waitFor({state:'hidden'})
      }
      const fits=async()=>assert(await modal.evaluate(d=>d.scrollWidth<=d.clientWidth+1&&
        document.documentElement.scrollWidth<=innerWidth+1),width+' horizontal overflow')
      const field=name=>modal.getByLabel(name,{exact:true})
      await open('反例练习')
      const submit=btn('提交并看解析',modal)
      assert(await submit.isDisabled())
      await act(modal.locator('.pm-choices button').nth(0))
      assert.equal(await modal.locator('.pm-solution').count(),0)
      await act(submit)
      await modal.getByText(/再想一步/).waitFor()
      await fits()
      await act(btn(/下一题/,modal))
      await act(modal.locator('.pm-choices button').first())
      await act(submit)
      await act(btn(/推荐复习/,modal))
      assert.equal(await modal.locator('.pm-switch select').inputValue(),'fed')
      await page.keyboard.press('Escape')
      await modal.waitFor({state:'hidden'})
      assert.deepEqual(await page.evaluate(k=>JSON.parse(localStorage.getItem(k)).fed,drillKey),
        {attempts:1,missed:1,retry:true})
      await page.reload()
      await open('反例练习')
      assert.equal(await modal.locator('.pm-switch select').inputValue(),'fed')
      assert.equal(await modal.locator('.pm-solution').count(),0)
      await close()
      await open('视频研究')
      const file=(name,txt)=>({name,mimeType:'text/plain',buffer:Buffer.from(txt)})
      await field('导入字幕或研读档案').setInputFiles(file('study.srt',
        '1\n00:00:01,000 --> 00:00:02,000\n'+marker+'\n\n2\n00:00:03,000 --> 00:00:04,500\n测试二'))
      await field('选择研读片段').waitFor()
      assert.equal(await field('原话').inputValue(),marker)
      await act(btn('下一段',modal))
      assert.equal(await field('原话').inputValue(),'测试二')
      await act(modal.locator('summary').filter({hasText:'通俗解释与核验'}))
      await field('通俗解释').fill('教学验证')
      await field('内容类型').selectOption({label:'假设'})
      await field('核验依据').fill('仅据模拟材料对照')
      await field('核验结论').selectOption({label:'证据不足'})
      await act(btn('更新本段',modal))
      await modal.getByText(/已写结论 1 \/ 2/).waitFor()
      await fits()
      await close()
      await open('交易档案')
      await act(btn('新增记录',modal))
      await field('标的').fill('BTC')
      await field('关联原帖').selectOption('BTC')
      await field('交易动作').selectOption({label:'现货买入'})
      await field('成交时间（北京时间）').fill('2026-01-01T10:00')
      await field('当时理由').fill(marker)
      await field('理由记录时间（北京时间）').fill('2026-01-01T11:00')
      await fits()
      await act(btn('保存记录',modal))
      await act(modal.locator('summary').filter({hasText:'BTC'}))
      await modal.getByText(/理由 · 成交后/).waitFor()
      await fits()
      assert(!await page.evaluate(m=>JSON.stringify([localStorage,sessionStorage,history.state,location.href]).includes(m),marker))
      await act(btn('清除本页视频与交易资料',modal))
      await act(btn('确认清除两项',modal))
      assert.equal(await page.locator('.pm-study').evaluate((el,m)=>el.textContent.includes(m),marker),false)
      await close()
      assert.deepEqual(errors,[])
      console.log(width+'px · practice, correction, timed text and local evidence passed')
    }finally{await page.close()}
  }
}
