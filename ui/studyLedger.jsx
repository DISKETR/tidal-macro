import {actions,emptyRecord,readRecord,exportLedger,importLedger,maxLedgerBytes,review,timing} from './studyLedger.js'

const row={display:'flex',flexWrap:'wrap',alignItems:'center',gap:8}
const stack={display:'grid',gap:10,minWidth:0,gridTemplateColumns:'minmax(0,1fr)',overflowWrap:'anywhere'}
const grid={...stack,gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,200px),1fr))'}
const control={boxSizing:'border-box',width:'100%',minWidth:0,minHeight:44,padding:8,border:'1px solid var(--control-edge)',borderRadius:6,background:'var(--input)',color:'var(--text)',fontFamily:'inherit',fontSize:16}
const button={...control,width:'auto',fontSize:14,cursor:'pointer',background:'var(--surface)'}
const primary={...button,background:'var(--action)',color:'var(--action-ink)',fontWeight:650}
const stamp=s=>s?s.replace('T',' '):'待补'
const category=r=>review(r).ready?'可对照':'待补证'

export function createLedger(React){
  const keys=new WeakMap()
  let next=0
  function keyOf(item){
    if(!keys.has(item))keys.set(item,++next)
    return keys.get(item)
  }
  function Action({children,highlight,...props}){
    return <button style={highlight&&!props.disabled?primary:button} type="button" {...props}>{children}</button>
  }
  function Edit({record,cases,save,cancel}){
    const [draft,set]=React.useState(record||emptyRecord())
    const [error,fail]=React.useState('')
    function field(key,label,type='text',options){
      const props={'aria-label':label,style:control,value:draft[key],onChange:e=>set({...draft,[key]:e.target.value})}
      return <label style={{...stack,gap:4}}>{label}
        {options?<select {...props}>{options.map(([value,title])=><option key={value} value={value}>{title}</option>)}</select>
        :type==='memo'?<textarea {...props} rows={2} maxLength={key==='reason'?1000:500} spellCheck={false}/>
        :<input {...props} type={type} step={type==='datetime-local'?'0.001':undefined}
            inputMode={key==='price'||key==='endPrice'?'decimal':undefined} autoComplete="off" maxLength={32}/>}
      </label>
    }
    return <div style={stack}>
      <div style={grid}>
        {field('asset','标的')}
        {field('post','关联原帖','select',[['','自行记录'],...cases.map(r=>[r.asset,r.asset+' · '+r.title])])}
      </div>
      <b>成交记录</b>
      <small>无成交凭据时可只记理由。挂单、提醒或原帖均不能单独确认成交。</small>
      <div style={grid}>
        {field('action','交易动作','select',actions.map(v=>[v,v]))}
        {field('entry','成交时间（北京时间）','datetime-local')}
        {field('price','成交均价（可选）')}
      </div>
      {(/^合约开/.test(draft.action)||draft.exit||draft.endPrice)&&<div style={grid}>
        {field('exit','平仓时间（北京时间）','datetime-local')}{field('endPrice','平仓均价（可选）')}
      </div>}
      {field('receipt','成交凭据','memo')}
      <b>理由记录</b>
      <small>按材料原始时刻填写。事后复述不能证明当时的想法。</small>
      {field('reason','当时理由','memo')}
      {field('when','理由记录时间（北京时间）','datetime-local')}
      {field('reference','理由出处','memo')}
      {error&&<span role="alert">{error}</span>}
      <div style={row}><Action highlight onClick={()=>{
        try{
          const item=readRecord(draft,cases)
          if(record && record.clues.length&&(record.asset!==item.asset||record.entry!==item.entry||record.action!==item.action)){
            fail('配套发言已按标的、动作和开仓时间关联。如要更改这些字段，请另建记录。')
            return
          }
          save(item)
        }catch(e){fail(e.message)}
      }}>保存记录</Action>
        <Action onClick={cancel}>取消编辑</Action></div>
    </div>
  }
  function Item({item,edit,remove,cases}){
    const post=cases.find(c=>c.asset===item.post)
    const {ready,order}=review(item)
    const [confirm,setConfirm]=React.useState(false)
    return <details style={{borderTop:'1px solid var(--line)'}}>
      <summary style={{...row,minHeight:48,cursor:'pointer'}}><b>{item.asset}</b>{item.action}
        <small>{stamp(item.entry)}</small><span style={{marginLeft:'auto',color:'var(--attention)'}}>{category(item)} ›</span></summary>
      <div style={stack}>
        {post&&<div>关联自述 · {post.asset}　{post.summary}
          {item.asset!==item.post&&<small> 标的文字不同，请另核是否对应同一交易。</small>}</div>}
        <div><b>成交</b>　{stamp(item.entry)} · 均价 {item.price||'—'}</div>
        {item.exit&&<div>平仓　{stamp(item.exit)} · 均价 {item.endPrice||'—'}</div>}
        <div>凭据　{item.receipt||'未提供'}</div>
        <div><b>理由 · {order}</b>　{stamp(item.when)}　{item.reason||'未提供'}</div>
        <div>出处　{item.reference||'未提供'}</div>
        <small>{ready?'依据早于成交，请核对是否直接指向本笔交易，尚未独立验证。':
          order==='成交后'?'这是事后材料，不能据此还原成交前的判断。':
          '待补成交动作、时间和凭据，或可确认早于成交的理由与出处。'}</small>
        {item.clues.length>0&&<details><summary>查看相关发言 · {item.clues.length} 条待核</summary>
          {item.clues.map((c,i)=><div key={i} style={{...stack,paddingBlock:10}}>
            <b>{stamp(c.when)} · {timing(item.entry,c.when)}</b>{c.note}<small>{c.reference}</small>
          </div>)}</details>}
        <div style={row}><Action onClick={edit}>编辑记录</Action>
          {confirm?<><Action onClick={remove}>确认删除</Action><Action onClick={()=>setConfirm(false)}>保留</Action></>:
            <Action onClick={()=>setConfirm(true)}>删除记录</Action>}</div>
      </div>
    </details>
  }
  return function Ledger({cases}){
    const [records,setRecords]=React.useState([])
    const [draft,edit]=React.useState(null)
    const [message,say]=React.useState('')
    const [busy,loading]=React.useState(false)
    const [filter,choose]=React.useState('全部')
    const [year,pickYear]=React.useState('')
    const [search,find]=React.useState('')
    const [limit,show]=React.useState(12)
    const input=React.useRef(null)
    function reset(next,notice){
      setRecords(next)
      edit(null)
      choose('全部')
      pickYear('')
      find('')
      show(12)
      say(notice)
    }
    async function load(e){
      const files=Array.from(e.target.files)
      e.target.value=''
      if(!files.length)return
      loading(true)
      try{
        if(files.length>2||files.reduce((sum,f)=>sum+f.size,0)>maxLedgerBytes)throw new Error('最多 2 个文件，合计 4 MB。')
        const items=importLedger(await Promise.all(files.map(f=>f.text())),cases)
        const next=[...items,...records]
        if(next.length>500)throw new Error('最多保留 500 条，请分开查看。')
        exportLedger(next)
        reset(next,'已追加 '+items.length+' 条记录，全部未经独立核验。')
      }catch(error){say(error.constructor===Error?error.message:'文件无法读取，原档案已保留。')}
      finally{loading(false)}
    }
    function download(){
      const url=URL.createObjectURL(new Blob([exportLedger(records)],{type:'application/json'}))
      const a=document.createElement('a')
      a.href=url
      a.download='study-ledger.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
      say('已请求下载明文 JSON，请妥善保管。')
    }
    const years=Array.from(new Set(records.map(r=>r.entry.slice(0,4)).filter(Boolean))).sort().reverse()
    const visible=records.filter(r=>(!year||r.entry.startsWith(year))&&(filter==='全部'||category(r)===filter)&&r.asset.includes(search.trim().toUpperCase()))
    return <section className="lr-panel pm-ledger" aria-label="个人证据档案" style={stack}>
      <h3>个人证据档案</h3>
      <small>仅在本页内存中处理。切换栏目或刷新前请导出，勿填写账号、密钥或敏感链接。时间均为北京时间。</small>
      {draft!==null?<Edit record={draft} cases={cases} cancel={()=>edit(null)} save={item=>{
        const next=draft?records.map(r=>r===draft?item:r):[item,...records]
        exportLedger(next)
        reset(next,'已保存到本页，未上传。')
      }}/>:<>
        <div style={row}>
          <Action highlight disabled={busy||records.length>=500} onClick={()=>{say('');edit(false)}}>新增记录</Action>
          <Action disabled={busy} onClick={()=>input.current.click()}>导入档案</Action>
          <input hidden aria-label="选取证据文件" ref={input} type="file" accept=".json,.csv" multiple onChange={load}/>
          <Action disabled={!records.length||busy} onClick={download}>导出档案</Action>
        </div>
        <details><summary>可导入哪些资料？</summary>
          <p>本页导出的 JSON，或 UTF-8 仓位 CSV，可同时选配套发言表。最多 500 条，共 4 MB。导入会追加记录。</p>
          <p>仓位表头为序号、合约、方向（多或空）、开仓时间、平仓时间、开仓均价、平仓均价、仓位来源、开仓单核对。时间示例 2026-01-01 09:30。</p>
          <p>发言表头为序号、合约、开仓时间、公开时间、用途、原帖或录音、文字或直播摘要。相关发言只作线索，来源按文字显示。私人记录未经独立核验，不推断作者身份或盈亏。</p>
        </details>
        <span role="status">{busy?'正在读取本地文件…':message}</span>
        {!!records.length&&<>
          <div style={grid}>
            <input type="search" aria-label="按标的查找" placeholder="按标的查找" style={control} value={search} onChange={e=>{find(e.target.value);show(12)}}/>
            {years.length>0&&<select aria-label="按成交年份筛选" style={control} value={year} onChange={e=>{pickYear(e.target.value);show(12)}}>
              <option value="">全部年份</option>
              {years.map(y=><option key={y} value={y}>成交于 {y} 年</option>)}
            </select>}
            <select aria-label="按材料完整度筛选" style={control} value={filter} onChange={e=>{choose(e.target.value);show(12)}}>
              {['全部','可对照','待补证'].map(k=><option key={k}>{k}</option>)}
            </select>
          </div>
          <small>匹配 {visible.length} / {records.length} 条，其中 {visible.filter(r=>r.exit).length} 条有开平仓时间。仅统计当前档案，未确认全年覆盖。可对照仅指材料和时序齐备，均未经独立核验。</small>
          {!busy&&visible.slice(0,limit).map(item=><Item key={keyOf(item)} item={item} cases={cases}
            edit={()=>{say('');edit(item)}} remove={()=>reset(records.filter(r=>r!==item),'已删除本页记录。')}/>)}
          {visible.length>limit&&<Action onClick={()=>show(limit+12)}>显示更多记录</Action>}
        </>}
      </>}
    </section>
  }
}
