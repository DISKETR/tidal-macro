import {reportText} from './reportText.js'
import {bjTime} from './freshness.js'
import {evidenceHref,reportLinks,sourceUrl} from './evidence.js'
import {revisionHours,revisionLimit} from '../lib/reportArchive.js'
import {reportReference} from '../lib/sourceRecords.js'

const escape=text=>String(text??'').replace(/[\\<>\[\]_*#\x60!]/g,'\\$&').replace(/[\r\n]/g,' ')
const link=(name,url)=>sourceUrl(url)?'['+escape(name)+'](<'+url+'>)':escape(name)
const unit=m=>m.unit==='%'?'':' '+escape(m.unit)

// Export the very record that was checked, not the latest quote feed, a
// translated headline from another day, or the current state of an external URL.
export function reportMarkdown(original,selection,base,{issue,quotes}=reportLinks(original)) {
  const {report,corrections}=reportText(original)
  const href=pin=>new URL(evidenceHref('report',report.day,selection,pin),base).href
  const lines=['# '+report.day+'　'+escape(report.theme),'',
    '北京时间　生成于 '+bjTime(report.created)+'　行情汇总 '+bjTime(report.asOf)+'　消息截至 '+bjTime(report.newsAsOf),
    escape(report.mode)+' · '+escape(report.note),'',
    '签发原值：'+escape(report.created)+'　行情批次：'+escape(report.asOf)+'　消息批次：'+escape(report.newsAsOf)]
  if (issue) lines.push('本期内容 SHA-256：'+issue.hash,link('固定版本',href(issue)))
  lines.push(corrections.length
    ? '正文口径：勘误版。重点消息有 '+corrections.length+' 条旧分类或推演按当期标题复核；摘要与固定链接对应签发原稿，勘误前文字附后。'
    : '正文口径：签发原稿。')
  lines.push('行情数字取自本期存档。来源页可能已更新，外链不保证重现当时读数。日终版保留；普通中间稿滚动保留 '+
    revisionHours+' 小时，最多 '+revisionLimit+' 份，到期后请以此导出为准。','','**推断**　'+escape(report.lead))
  report.sections.forEach((section,i)=>{
    lines.push('','## '+String(i+1).padStart(2,'0')+'　'+escape(section.title),'',escape(section.hint),'')
    if (!i) for (const m of report.metrics) {
      const pin=quotes.get(m.key)
      lines.push('- '+link(m.name,m.url)+'　'+escape(m.value)+unit(m)+'　'+escape(m.move)+'　观测日 '+escape(m.date)+
        '　源端记录 '+escape(m.asOf)+'　'+escape(m.source)+' · '+escape(m.frequency)+' · '+escape(m.delay)+
        '　'+(pin?link('本期存档',href(pin)):'缺少可回溯依据'))
    }
    for (const row of section.rows) {
      lines.push('','### '+escape(row.title),'',escape(row.kind)+'　'+escape(row.body))
      if (row.check) lines.push('',escape(row.check))
      for (const l of row.links) {
        const evidence=reportReference(l,i,row,report)
        if (!evidence) { lines.push('',link(l.name,l.url)); continue }
        lines.push('',link(evidence.main.label,evidence.main.url),'',...evidence.details.map(escape),'',
          evidence.extra.map(({url,label})=>link(label,url)).join('　'))
      }
    }
  })
  if (corrections.length) {
    lines.push('','---','','### 附录：勘误前原文（仅供追溯）','',
      '以下旧分类和推演已被勘误，不应作为当前判断。')
    for (const {section,number,old} of corrections) {
      lines.push('','> '+escape(section)+' · 第 '+number+' 条 · '+escape(old.title),'>',
        '> '+escape(old.kind)+'　'+escape(old.body),'>','> 已撤回的原推演：'+escape(old.check))
      if (old.links.length) lines.push('>', '> '+old.links.map(l=>link(l.name,l.url)).join('　'))
    }
  }
  return {filename:'市场日报-'+report.day+(issue?'-'+issue.hash.slice(0,12):'')+'.md',text:lines.join('\n')}
}

export function downloadReport(report,selection,pins) {
  // Never include a local path, page URL query or unrelated state.
  const base=/^https?:$/.test(location.protocol)
    ? location.origin+location.pathname : 'https://disketr.github.io/tidal-macro/'
  const {filename,text}=reportMarkdown(report,selection,base,pins)
  const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'}))
  const a=document.createElement('a')
  a.download=filename
  a.href=url
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(()=>URL.revokeObjectURL(url),10000)
}
