// Private, user-selected material. Keep references as inert text, never links or HTML.
export const maxLedgerBytes=4*1024*1024
export const actions=['未确认','现货买入','现货卖出','合约开多','合约开空','合约平多','合约平空']
export const emptyRecord=()=>({
  asset:'',post:'',action:actions[0],entry:'',exit:'',price:'',endPrice:'',receipt:'',
  reason:'',when:'',reference:'',clues:[]
})

function check(condition,message='资料格式不符，请检查时间、字段和文件版本。'){
  if(!condition) throw new Error(message)
}
function text(value,limit=500){
  check(typeof value==='string' && value.length<=limit && !/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value))
  return value.trim()
}
function time(raw){
  const value=text(raw,23).replace(' ','T')
  if(!value)return ''
  check(/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?$/.test(value),'时间请按北京时间填写，至少精确到分钟。')
  const t=new Date(value+'Z')
  check(Number.isFinite(+t)&&t.toISOString().startsWith(value),'日期或时间无效。')
  return value
}
function price(raw){
  const value=text(raw,30)
  check(!value||(/^\d+(\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(value)&&Number.isFinite(Number(value))&&Number(value)>0),'价格须为正数，未知请留空。')
  return value
}
function clue(raw){
  const when=time(raw?.when),reference=text(raw?.reference),note=text(raw?.note,1000)
  check(when && reference && note)
  return {when,reference,note}
}

export function readRecord(raw,cases){
  const asset=text(raw?.asset,32).toUpperCase()
  check(/^[\p{L}\d][\p{L}\d._/:-]{0,31}$/u.test(asset),'请填写标的，例如 BTCUSDT。')
  const post=text(raw.post,32),action=text(raw.action,16)
  check(!post||cases.some(c=>c.asset===post),'原帖不在已收录案例内。')
  check(actions.includes(action))
  const entry=time(raw.entry),exit=time(raw.exit),when=time(raw.when)
  if(exit)check(entry && /^合约开/.test(action) && Date.parse(exit+'Z')>=Date.parse(entry+'Z'),'平仓时间需对应合约开仓，且不早于开仓。')
  const endPrice=price(raw.endPrice)
  check(!endPrice || exit,'请填写平仓时间或清空平仓均价。')
  const reason=text(raw.reason,1000),receipt=text(raw.receipt),reference=text(raw.reference)
  check(reason||receipt||entry||reference||post,'请至少填写一条成交或理由线索。')
  check(Array.isArray(raw.clues)&&raw.clues.length<=100)
  const clues=raw.clues.map(clue)
  const row={asset,post,action,entry,exit,price:price(raw.price),endPrice,receipt,reason,when,reference,clues}
  if(raw.csvEvidence!==undefined){
    const data=raw.csvEvidence
    const evidence={id:text(data?.id,8),source:text(data?.source,100),status:text(data?.status,100)}
    check(/^\d+$/.test(evidence.id))
    // Replacing the imported receipt with a manual one also removes stale metadata.
    if(receipt===receiptLabel(evidence))row.csvEvidence=evidence
  }
  return row
}

// Never impute an order to events sharing a minute, second or millisecond.
export function timing(entry,when){
  if(!entry||!when)return '时间待补'
  const unit=s=>s.length===16?60000:s.length===19?1000:10**(23-s.length)
  const a=Date.parse(entry+'Z'),b=Date.parse(when+'Z')
  return b+unit(when)<=a?'成交前':a+unit(entry)<=b?'成交后':'先后不明'
}
function receiptLabel({id,source,status}){
  return source||status?'仓位表 #'+id+' · 来源：'+source+' · 核对：'+status:''
}
function hasReceipt(value,evidence){
  if(!value)return false
  const supplied=s=>{
    const compact=s.replace(/[\s\p{P}\p{S}\p{Cf}]/gu,'')
    return !!compact && !/^(?:无|空|未知|暂无|缺失|null|none|na|unknown|pending)$/i.test(compact) &&
      !/缺开仓订单|待核|未核|[待未]确认|未提供|待补|无法核|[不未]匹配|无开仓单|未找到|未验证|未成交/.test(compact)
  }
  const positive=s=>/^(?:已核对|已匹配|已匹配订单\s*\d+|核对一致|匹配成功)$/.test(s.trim())
  if(evidence&&value===receiptLabel(evidence))return supplied(evidence.source)&&positive(evidence.status)
  // Version 1 stored CSV provenance as plain text. The row number is only a locator.
  if(/^仓位表\s*#\d+/.test(value)){
    const parts=value.split('·')
    return parts.length===3&&supplied(parts[1])&&positive(parts[2])
  }
  return supplied(value)
}
export function review(row){
  const receipt=!!(row.entry&&hasReceipt(row.receipt,row.csvEvidence)&&row.action!==actions[0])
  const reason=!!(row.reason&&row.when&&row.reference)
  const order=timing(row.entry,row.when)
  return {receipt,reason,order,ready:receipt&&reason&&order==='成交前'}
}

// Bounded CSV reader. Handle quoted commas, doubled quotes and multiline excerpts.
function csv(raw){
  const rows=[]
  let row=[],cell='',quoted=false,closed=false
  for(let i=0;i<=raw.length;i++){
    const c=i===raw.length?'\n':raw[i]
    if(quoted){
      if(c!=='"')cell+=c
      else if(raw[i+1]==='"'){cell+='"';i++}
      else {quoted=false;closed=true}
    } else if(c===','||c==='\n'){
      check(row.length<80 && cell.length<=16000 && rows.length<=3001)
      row.push(cell)
      cell=''
      closed=false
      if(c==='\n'){
        if(row.length>1 || row[0])rows.push(row)
        row=[]
      }
    } else {
      check(!closed)
      if(c==='"'){check(!cell);quoted=true}
      else cell+=c
    }
  }
  check(!quoted&&rows.length>1)
  const headers=rows.shift()
  check(new Set(headers).size===headers.length)
  return rows.map(r=>{
    check(r.length===headers.length)
    return Object.fromEntries(headers.map((key,i)=>[key,r[i]]))
  })
}
const key=r=>{
  const no=text(r['序号'],8)
  check(/^\d+$/.test(no))
  return no
}
export function importLedger(contents,cases){
  check(contents.length===1||contents.length===2,'请选择一份档案，或一份仓位表及配套证据表。')
  check(contents.every(x=>typeof x==='string') && new Blob(contents).size<=maxLedgerBytes,'文件合计不能超过 4 MB。')
  const inputs=contents.map(x=>x.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim())
  if(inputs.length===1 && inputs[0].startsWith('{')){
    let data
    try{data=JSON.parse(inputs[0])}catch{throw new Error('档案 JSON 无法解析。')}
    check(data?.format==='study-ledger/1'&&Array.isArray(data.records)&&data.records.length>0&&data.records.length<=500)
    return data.records.map(r=>readRecord(r,cases))
  }
  const tables=inputs.map(csv)
  const entries=tables.find(rows=>Object.hasOwn(rows[0],'方向'))
  check(entries&&entries.length<=500,'请选用包含方向、开平仓时间的仓位表。')
  const index=new Map()
  for(const r of entries){
    const id=key(r)
    check(!index.has(id)&&['多','空'].includes(r['方向'])&&r['开仓时间']&&r['平仓时间'])
    const source=text(r['仓位来源'],100),status=text(r['开仓单核对'],100)
    const csvEvidence={id,source,status}
    const item=readRecord({...emptyRecord(),asset:r['合约'],entry:r['开仓时间'],exit:r['平仓时间'],
      price:r['开仓均价'],endPrice:r['平仓均价'],action:'合约开'+r['方向'],
      csvEvidence,receipt:receiptLabel(csvEvidence)},cases)
    index.set(id,item)
  }
  for(const r of tables.find(rows=>rows!==entries)||[]){
    const item=index.get(key(r)),opened=time(r['开仓时间'])
    check(item && item.asset===r['合约'] && timing(item.entry,opened)==='先后不明' && item.clues.length<100,
      '证据与仓位的序号、合约或开仓时间不匹配，未导入。')
    item.clues.push(clue({when:r['公开时间'],reference:r['原帖或录音'],
      note:text(r['用途'],80)+' · '+text(r['文字或直播摘要'],900)}))
  }
  return Array.from(index.values())
}
export function exportLedger(records){
  const data=JSON.stringify({format:'study-ledger/1',records},null,2)
  check(new Blob([data]).size<=maxLedgerBytes,'档案超过 4 MB，请减少记录。')
  return data
}
