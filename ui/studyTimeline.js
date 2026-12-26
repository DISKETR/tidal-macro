// Times are integer milliseconds throughout, including the file format.
export const annotations = ['待分类','事实','观点','假设']
export const assessments = ['待核验','支持','相悖','证据不足']
export const fileLimit = 2 * 1024 * 1024
const limit = 3000
const maxTime = 100 * 3600000
const version = 'tidal-study-timeline/1'

export function stamp(ms) {
  const pair = n => String(n).padStart(2,'0')
  return pair(Math.floor(ms/3600000))+':'+pair(Math.floor(ms/60000)%60)+':'+pair(Math.floor(ms/1000)%60)+'.'+String(ms%1000).padStart(3,'0')
}

export function millis(value) {
  const match = /^(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)(?:[.,](\d{1,3}))?$/.exec(value.trim())
  if (!match) throw Error('请输入 分:秒 或 时:分:秒，毫秒可选。')
  const [,h='0',m,s,f=''] = match
  return (+h*3600 + +m*60 + +s)*1000 + Number(f.padEnd(3,'0'))
}

export function blank(start=0) {
  return {start,end:start+10000,quote:'',type:annotations[0],explanation:'',source:'',result:assessments[0]}
}

export const emptyPair={metric:'',unit:'',firstAt:'',lastAt:'',first:'',last:''}

function pair(data) {
  const values={}
  for(const key of Object.keys(emptyPair)){
    if (typeof data?.[key]!=='string' || !data[key].trim() || data[key].length>60)
      throw Error('请填全两次观测，或移除对照图。')
    values[key]=data[key].trim()
  }
  for(const time of [values.firstAt,values.lastAt]) {
    const date=new Date(time+'Z')
    if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(time) || !Number.isFinite(+date) ||
        date.toISOString().slice(0,16)!==time) throw Error('请检查两次观测的北京时间。')
  }
  if (values.firstAt>=values.lastAt) throw Error('第二次观测须晚于第一次。')
  for(const value of [values.first,values.last]) {
    if (!/^[+-]?\d{1,12}(?:\.\d{1,10})?$/.test(value) || value.replace(/[^0-9]/g,'').length>15)
      throw Error('读数请用十进制，整数最多 12 位，小数最多 10 位，合计不超过 15 位。')
  }
  return values
}

function segment(entry) {
  if (!entry || typeof entry!=='object') throw Error('片段格式不正确。')
  const {start,end,type,result} = entry
  if (!Number.isInteger(start) || !Number.isInteger(end) || start<0 || end<=start || end>=maxTime)
    throw Error('终点必须晚于起点，时码须在 100 小时以内。')
  if (!annotations.includes(type) || !assessments.includes(result)) throw Error('请核对分类与核验结论。')
  const text = key => {
    const value = entry[key]
    if (typeof value!=='string' || value.length>2000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))
      throw Error('单个文字字段最多 2000 字，且不能包含控制符。')
    return value.trim()
  }
  const quote=text('quote'), explanation=text('explanation'), source=text('source')
  if (!quote) throw Error('请填写片段原话。')
  if (result!==assessments[0] && (!source || !explanation || type===annotations[0]))
    throw Error('给出结论前，请先分类、写下通俗解释和核验依据。')
  const row={start,end,quote,type,explanation,source,result}
  if (entry.compare!==undefined) {
    if (!source) throw Error('请在核验依据中注明读数来源。')
    row.compare=pair(entry.compare)
  }
  return row
}

function normalize(list) {
  if (!Array.isArray(list) || !list.length || list.length>limit) throw Error('每次请载入 1 至 3000 段。')
  const rows = list.map(segment).sort((a,b)=>a.start-b.start)
  if (rows.some((r,i)=>i>0 && r.start<rows[i-1].end))
    throw Error('时段重叠，请先拆开重复时间再导入或保存。')
  return rows
}

export function encodeTimeline(rows) {
  const data=JSON.stringify({format:version,rows:normalize(rows)})
  if (new TextEncoder().encode(data).length>fileLimit) throw Error('档案超过 2 MiB，请分批整理。')
  return data
}

export function saveSegment(rows,index,draft) {
  if (!Number.isInteger(index) || index< -1 || index>=rows.length) throw Error('片段已失效，请重新选择。')
  const next=rows.slice()
  if (index===-1) next.push(draft)
  else next[index]=draft
  // Reapply export limits before accepting edits, so accepted work can round-trip.
  const updated=JSON.parse(encodeTimeline(next)).rows
  return {rows:updated,index:updated.findIndex(r=>r.start===draft.start)}
}

export function parseTimeline(input) {
  if (typeof input!=='string' || new TextEncoder().encode(input).length>fileLimit)
    throw Error('只支持 2 MiB 以内的 UTF-8 字幕或研读档案。')
  const text=input.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim()
  if (text.startsWith('{')) {
    let file
    try { file=JSON.parse(text) } catch { throw Error('研读档案 JSON 无法解析。') }
    if (file.format!==version) throw Error('请选择本工具导出的研读档案。')
    return normalize(file.rows)
  }
  const parts=text.split(/\n(?:[ \t]*\n)+/)
  const vtt=/^WEBVTT(?:[ \t]|$)/.test(parts[0].split('\n')[0])
  if (vtt) parts.shift()
  const rows=[]
  for (const block of parts) {
    if (vtt && /^(?:NOTE|STYLE|REGION)(?:\s|$)/.test(block)) continue
    const lines=block.split('\n')
    if (!lines[0].includes('-->')) lines.shift()
    const time=/^(\S+)\s+-->\s+(\S+)(?:[ \t]+.*)?$/.exec(lines.shift()?.trim() || '')
    if (!time) throw Error('请检查第 '+(rows.length+1)+' 段的字幕时码。')
    rows.push({...blank(),start:millis(time[1]),end:millis(time[2]),quote:lines.join('\n')})
    if (rows.length>limit) throw Error('每次最多 3000 段。')
  }
  encodeTimeline(rows)
  return normalize(rows)
}

// Interpret a gap as silence. Never extend the preceding line into it.
export function segmentAt(rows,ms) {
  return rows.findIndex(r=>r.start<=ms && ms<r.end)
}

export function exampleTimeline() {
  return [
    {...blank(),quote:'假设上年同期的价格指数为 100，本期为 103。',type:'假设',
      explanation:'同一篮子商品按这个例子比去年贵了 3%。',source:'教学设定，(103 ÷ 100 − 1) × 100% = 3%。'},
    {...blank(10000),quote:'如果上月同比涨幅为 4%，本月降至 3%，物价就比去年便宜了。',type:'观点',
      explanation:'涨幅缩小，价格仍高于上年同期。比较月度变化还需要上月的指数。',
      source:'对照第一段的假设。103 高于 100，足以推翻“比去年便宜”的说法。',result:'相悖'}
  ]
}
