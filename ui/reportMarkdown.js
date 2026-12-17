import {sourceIsoUTC} from '../lib/sourceRecords.js'
import {issueRecord,sourceUrl} from './evidence.js'

const verifiedEdition='签发原稿（按原存档渲染）'
const copyEdition='存档副本（按读到的记录渲染，未经日报文件摘要核对）'
const digest=/^[0-9a-f]{64}$/
const fileLimits='这只核对文件一致性，不证明部署已完成、外部来源真实或历史完整。'
export const retainedEditionNote='历史保留版，按当时公开的发布记录和存档标识校验还原。不是重新签发；不代表当天所有版本。'
const text=value=>typeof value==='string'?value:''
const series=value=>Array.isArray(value)?value:[]
const safe=value=>text(value).replace(/\r\n?/g,'\n').replace(/\n/g,' ')
  .replace(/[&<>]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c]))
  .replace(/[\\\x60*_{}\[\]()#!|~]/g,'\\$&')
const ref=(name,url)=>sourceUrl(url)?safe(name)+' <'+url+'>':safe(name)+(text(url)?' · '+safe(url):'')

// This is the complete selected issue as data, not the transport file (which
// may have other issues). Keep -0 because it participates in the issue pin.
function originalJson(value, depth=0) {
  if (Object.is(value,-0)) return '-0'
  const prefix='  '.repeat(depth+1)
  const show=child=>originalJson(child,depth+1)
  const list=Array.isArray(value)
  if (!value || typeof value!=='object') return JSON.stringify(value)
  const rows=list?value.map(show):Object.keys(value).map(key=>JSON.stringify(key)+': '+show(value[key]))
  const [open,close]=list?['[',']']:['{','}']
  return rows.length?open+'\n'+prefix+rows.join(',\n'+prefix)+'\n'+'  '.repeat(depth)+close:open+close
}

// The existing reader accepts old date-only JSON but its attached "proof"
// is never admitted. Keep exact issue bytes or withhold the original export;
// silently trimming such a field would not be the stored issue any more.
export function hasUnadmittedReportProof(raw) {
  return series(raw?.sections).some(s=>series(s?.rows).some(row=>series(row?.links)
    .some(link=>link && typeof link==='object' && Object.hasOwn(link,'proof'))))
}

// Source describes the accepted copy, never the most recent poll. A restored
// original owns its separately reviewed history, not the current online file.
export function reportDownloadScope({source,retained,fromLastRead}={}) {
  if (retained) return {
    label:'下载签发原稿',suffix:'签发原稿',edition:verifiedEdition,
    note:retainedEditionNote,hint:'分享前可先下载该保留版原稿。',
  }
  const last=fromLastRead?'本次下载保留上次读到的记录，最近一次在线刷新未能核对新文件。':''
  if (source?.kind==='verified-file' && digest.test(source.hash)) {
    const clock=source.paired?'版本标记与日报响应的服务器时刻均与标记中的构建时间相容。':
      '标记中的构建时间缺少成对服务器时刻佐证。'
    return {label:'下载签发原稿',suffix:'签发原稿',edition:verifiedEdition,
      note:'所读日报目录文件与站点版本标记中的 SHA-256 相符。'+clock+fileLimits+last,
      hint:'文件摘要已核对，不等于核实部署或外部来源。分享前可先下载本期原稿。',
      hash:source.hash,built:sourceIsoUTC(source.built)}
  }
  const notes={legacy:'旧版发布未提供日报文件摘要。',unbound:'本次在线读取未使用日报发布标记。',
    embedded:'这份副本来自本地内嵌存档，没有对照在线日报文件。'}
  const note=(Object.hasOwn(notes,source?.kind)?notes[source.kind]:'这份副本没有可核对的日报发布标记。')+
    '原记录的签发时间按档内字段保留，未核对在线文件摘要或服务器时刻。'+last
  return {label:'下载存档副本',suffix:'存档副本',edition:copyEdition,note,
    hint:'未核对日报文件摘要，分享前可先下载本期存档副本。'}
}

export function originalReportMarkdown(raw,issue,route,coverage) {
  const identity=issue && issueRecord(raw)
  const utc=sourceIsoUTC(identity?.issued)
  if (!identity || !utc || identity.hash!==issue.hash || identity.issued!==issue.issued ||
      hasUnadmittedReportProof(raw)) return null
  const scope=reportDownloadScope(coverage)
  const carry=scope.hash && !coverage?.retained && coverage?.source?.paired===true && coverage.carry
  const rows=[
    '# '+safe(raw.theme||'市场研究日报'),'',
    '> '+scope.edition+'。此文件不含网页展示勘误；仅使用所选存档，不用当前行情补值。',
    '> '+scope.note,
    ...(carry?['> 所读目录的沿用状态（不属于原稿）：'+safe(carry.title)+'。'+safe(carry.explanation)]:[]),
    '> 原始存档标识用于核对期次及附录数据，不是 Markdown 文件或整个日报目录的 SHA-256。','',
    '- 北京日期：'+safe(raw.day),'- 签发时间（UTC）：'+safe(utc),
    '- 原始存档标识：'+identity.hash,
    ...(scope.hash?['- 所读日报目录文件 SHA-256（版本标记）：'+scope.hash]:[]),
    ...(scope.built?['- 版本标记的构建时间（UTC）：'+safe(scope.built)]:[]),
    '- 行情批次（档内原时刻）：'+safe(raw.asOf),
    '- 消息截至（档内原时刻）：'+safe(raw.newsAsOf),
    ...(text(route).startsWith('#report')?['- 站内定位片段：'+safe(route)]:[]),
    ...(text(raw.note)?['- 档内说明：'+safe(raw.note)]:[]),
    '',safe(raw.lead),'','## 本期所存行情','',
  ]
  for (const item of series(raw.metrics)) {
    if (!item || typeof item!=='object') continue
    rows.push('- '+[item.name,item.value,item.unit,item.move,item.date].filter(text).map(safe).join(' · '))
    if (text(item.source)||text(item.url)) rows.push('  - 出处：'+ref(item.source,item.url))
  }
  for (const [i,part] of series(raw.sections).entries()) {
    rows.push('','## '+String(i+1).padStart(2,'0')+' '+safe(part?.title),'',safe(part?.hint))
    for (const row of series(part?.rows)) {
      if (!row || typeof row!=='object') continue
      rows.push('','### '+[row.kind,row.title].filter(text).map(safe).join(' · '),'',safe(row.body))
      if (text(row.check)) rows.push('','核对：'+safe(row.check))
      for (const link of series(row.links)) if (link && (text(link.name)||text(link.url))) {
        rows.push('- 原文记载出处：'+ref(link.name,link.url))
      }
    }
  }
  rows.push('','## 所选原始记录（结构化附录）','',
    '附录保留存档记录字段和值，可用于复核同一存档标识；这不是站点目录文件的原始字节。','',
    '~~~json',originalJson(raw),'~~~','')
  return {filename:'市场研究日报-'+raw.day+'-'+identity.issued.replace(/[:.]/g,'-')+'-'+identity.hash.slice(0,12)+'-'+scope.suffix+'.md',
    text:rows.join('\n')}
}

export function downloadOriginalReport(file,doc=document,urls=URL) {
  if (!file) return
  const href=urls.createObjectURL(new Blob([file.text],{type:'text/markdown;charset=utf-8'}))
  try {
    const link=doc.createElement('a')
    link.href=href
    link.download=file.filename
    link.click()
  } finally {
    // Safari may start consuming the Blob after the click handler returns.
    setTimeout(()=>urls.revokeObjectURL(href),1000)
  }
}
