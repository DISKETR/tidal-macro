import {annotations,assessments,blank,emptyPair,encodeTimeline,exampleTimeline,fileLimit,
  millis,parseTimeline,saveSegment,segmentAt,stamp} from './studyTimeline.js'

const stack={display:'grid',gap:10,minWidth:0,gridTemplateColumns:'minmax(0,1fr)'}
const strip={display:'flex',alignItems:'center',flexWrap:'wrap',gap:8}
const columns={...stack,gridTemplateColumns:'repeat(auto-fit,minmax(min(100%, 200px),1fr))'}
const control={boxSizing:'border-box',width:'100%',minWidth:0,borderRadius:6,
  padding:'8px 10px',fontSize:16,minHeight:44,border:'1px solid var(--control-edge)',
  background:'var(--input)',color:'var(--text)',fontFamily:'inherit'}
const button={...control,width:'auto',fontSize:14,background:'var(--surface)'}
const primary={...button,background:'var(--action)',color:'var(--action-ink)',fontWeight:650}
const caption={fontSize:13,color:'var(--mt)',lineHeight:1.55,margin:0}
const editing=row=>({...row,start:stamp(row.start),end:stamp(row.end)})

export function createTimeline(React) {
  const {useState,useRef,useEffect}=React
  function Comparison({pair,change}) {
    const field=(key,label,type='text')=><label>{label}
      <input type={type} aria-label={label} style={control} maxLength={60} value={pair[key]}
        autoComplete="off" onChange={e=>change('compare',{...pair,[key]:e.target.value})}/>
    </label>
    const numbers=[pair.first,pair.last].map(Number)
    const hi=Math.max(0,...numbers), lo=Math.min(0,...numbers)
    const x=value=>hi===lo?50:(value-lo)/(hi-lo)*100
    return <div style={stack}>
      <p style={caption}>按北京时间记录同一指标、相同单位的两次观测，来源写在核验依据中。</p>
      <div style={columns}>{field('metric','指标名称')}{field('unit','单位')}</div>
      <div style={columns}>{field('firstAt','第一次观测时间','datetime-local')}{field('first','起点读数')}</div>
      <div style={columns}>{field('lastAt','第二次观测时间','datetime-local')}{field('last','终点读数')}</div>
      {pair.firstAt && pair.lastAt && pair.firstAt<pair.lastAt && pair.unit.trim() && pair.metric.trim() &&
        [pair.first,pair.last].every(v=>/^[+-]?\d{1,12}(?:\.\d{1,10})?$/.test(v)) &&
        <div style={{...stack,padding:12,borderRadius:8,background:'var(--surface)'}}>
          <strong>{pair.metric} · {pair.unit}</strong>
          {[pair.firstAt,pair.lastAt].map((time,i)=><div key={time}>
            <div style={{...strip,justifyContent:'space-between'}}>
              <span style={caption}>{time.replace('T',' ')}</span><b>{i?pair.last:pair.first}</b>
            </div>
            <div aria-hidden="true" style={{position:'relative',height:8,margin:'6px 3px',background:'var(--line)'}}>
              <span style={{position:'absolute',left:x(0)+'%',width:1,height:8,background:'var(--mt)'}}/>
              <span style={{position:'absolute',left:x(numbers[i])+'%',marginLeft:-4,width:8,height:8,
                borderRadius:'50%',background:'var(--action)'}}/>
            </div>
          </div>)}
          <p style={caption}>个人录入 · 竖线为零点。仅比较两次读数，不推断期间走势或因果。</p>
        </div>}
      <button type="button" style={button} onClick={()=>change('compare',undefined)}>移除对照图</button>
    </div>
  }
  function Picker({label,accept,onPick}) {
    const field=useRef(null)
    return <><button type="button" style={button} onClick={()=>field.current.click()}>{label}</button>
      <input hidden type="file" aria-label={label} accept={accept} ref={field} onChange={e=>{
        const file=e.target.files[0]
        e.target.value=''
        if (file) onPick(file)
      }}/></>
  }
  return function Timeline() {
    const player=useRef(null), pending=useRef(0)
    const [video,setVideo]=useState(''), [rows,setRows]=useState([])
    const [index,setIndex]=useState(-1), [draft,setDraft]=useState(()=>editing(blank()))
    const [dirty,setDirty]=useState(false), [demo,setDemo]=useState(false)
    const [notice,say]=useState(''), [following,setFollowing]=useState(true)
    const [playing,setPlaying]=useState(-1)
    const reviewed=rows.filter(r=>r.result!==assessments[0]).length
    useEffect(()=>()=>{if(video)URL.revokeObjectURL(video)},[video])
    useEffect(()=>()=>{pending.current++},[])
    const ok=()=>!dirty || window.confirm('本段有未保存的修改。放弃修改并继续？')
    function change(field,value) {
      pending.current++
      player.current?.pause()
      setDraft({...draft,[field]:value,...(field!=='result'?{result:assessments[0]}:{})})
      setDirty(true)
      say('')
    }
    function seek(ms) {
      const el=player.current
      if (!el) return
      if (!Number.isFinite(el.duration)) {say('请等待视频加载完成。');return}
      if (ms/1000>=el.duration) {el.pause();say('此时码超出视频，请核对字幕和视频是否匹配。');return}
      el.currentTime=ms/1000
    }
    function select(i,list=rows,sync=true) {
      const row=list[i]??blank(list.at(-1)?.end||0)
      setDraft(editing(row))
      setIndex(i)
      setDirty(false)
      if (sync) {
        say('')
        if (i>=0) seek(row.start)
        else {player.current?.pause();setFollowing(false)}
      }
    }
    function jump(i) {
      if(ok()) select(i)
    }
    function replace(next,sample=false) {
      if ((rows.length||dirty)&&!window.confirm('替换现有时间轴及未保存的修改？如需保留，请先取消并导出研读档案。')) return
      pending.current++
      player.current?.pause()
      setRows(next)
      setDemo(sample)
      setPlaying(-1)
      select(next.length?0:-1,next,false)
      setFollowing(true)
      if (sample) setVideo('')
      say(sample?'已载入两段教学示例，时码与数字均为演示设定。':next.length?'已导入 '+next.length+' 段，请核对与视频的对应关系。':'时间轴已清空。')
      if (!sample && next.length && player.current?.readyState) seek(next[0].start)
    }
    async function read(file) {
      const task=++pending.current
      if (file.size>fileLimit) {say('文件超过 2 MiB，请分批导入。');return}
      let data
      try { data=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()) }
      catch {if(task===pending.current)say('读取失败，请使用 UTF-8 字幕或研读档案。');return}
      if (task!==pending.current) return
      try {replace(parseTimeline(data))} catch(error) {say(error.message)}
    }
    function save() {
      try {
        const next=saveSegment(rows,index,{...draft,start:millis(draft.start),end:millis(draft.end)})
        pending.current++
        setRows(next.rows)
        select(next.index,next.rows,false)
        setPlaying(-1)
        say('已保存第 '+(next.index+1)+' 段至本页。')
      } catch(error) {say(error.message)}
    }
    function download() {
      if (dirty) {say('请先保存或撤销本段修改。');return}
      const url=URL.createObjectURL(new Blob([encodeTimeline(rows)],{type:'application/json'}))
      const a=document.createElement('a')
      a.href=url
      a.download='study-timeline.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(url),30000)
    }
    function follow(el) {
      const i=segmentAt(rows,Math.round(el.currentTime*1000))
      setPlaying(i)
      if (following && !dirty && i>=0 && i!==index) select(i,rows,false)
    }
    function pickVideo(file) {
      if (!/\.(mp4|webm|mov|m4v)$/i.test(file.name)) {say('请选择本地 MP4、WebM、MOV 或 M4V 文件。');return}
      if (demo && !window.confirm('载入本机视频将清空教学示例及对它的修改，继续？')) return
      if (demo) {setRows([]);select(-1,[],false);setDemo(false)}
      pending.current++
      setVideo(URL.createObjectURL(file))
      setPlaying(-1)
      say('视频仅在本机播放，请核对时间轴。')
    }
    function remove() {
      if (!window.confirm('删除本段及其核验记录？'))return
      pending.current++
      const list=rows.filter((r,i)=>i!==index)
      setRows(list)
      if (!list.length) setDemo(false)
      setPlaying(-1)
      select(Math.min(index,list.length-1),list)
    }
    const field=(key,label)=>({value:draft[key],'aria-label':label,
      onChange:e=>change(key,e.target.value),autoComplete:'off',spellCheck:false,style:control})
    return <section className="pm-time" aria-label="视频研读时间轴" style={{...stack,overflowWrap:'anywhere'}}>
      <p style={caption}>本机视频与文稿仅在本页处理，不上传。离开前请导出，重开时另选视频。导出文件含原话与个人批注，不含视频。</p>
      <div style={strip}>
        <Picker label="选择本机视频" accept=".mp4,.webm,.mov,.m4v" onPick={pickVideo}/>
        <Picker label="导入字幕或研读档案" accept=".srt,.vtt,.json" onPick={read}/>
        {!video && !demo && <button type="button" style={button} onClick={()=>replace(exampleTimeline(),true)}>载入教学示例</button>}
      </div>
      <p style={caption}>支持 UTF-8 编码的 SRT、WebVTT 字幕或本工具导出的 JSON。每份最多 2 MiB、3000 段，时段请勿重叠。</p>
      {video && <>
        <video key={video} ref={player} src={video} controls playsInline preload="metadata"
          aria-label="本机视频" style={{width:'100%',maxHeight:'45vh',background:'#000'}}
          onTimeUpdate={e=>follow(e.currentTarget)} onSeeked={e=>follow(e.currentTarget)}
          onError={()=>say('浏览器无法播放该视频。可换用兼容的视频文件，或继续研读字幕。')}/>
        <div style={strip}>
          <label><input type="checkbox" checked={following} onChange={e=>setFollowing(e.target.checked)}/> 跟随播放</label>
          <span style={caption}>{dirty?'编辑中，暂停跟随':playing>=0?'播放位置在第 '+(playing+1)+' 段':'当前无匹配片段'}</span>
          <button type="button" style={button} onClick={()=>{setVideo('');setPlaying(-1);say('视频已移除，时间轴保留。')}}>移除视频</button>
        </div>
      </>}
      {rows.length>0 && <>
        <div style={strip}>
          <strong>{demo?'教学示例 · 虚拟时码':'我的时间轴'}</strong>
          <span style={caption}>已写结论 {reviewed} / {rows.length} 段 · 个人核验，未经站方确认</span>
        </div>
        <select aria-label="选择研读片段" style={control} value={index} onChange={e=>jump(Number(e.target.value))}>
          {index===-1 && <option value="-1">正在新增片段</option>}
          {rows.map((r,i)=><option key={r.start} value={i}>{i+1} · {stamp(r.start)} · {r.result} · {r.quote.slice(0,36)}</option>)}
        </select>
        <div style={strip}>
          <button type="button" style={button} disabled={index<=0} onClick={()=>jump(index-1)}>上一段</button>
          <button type="button" style={button} disabled={index<0||index>=rows.length-1} onClick={()=>jump(index+1)}>下一段</button>
          {video && index>=0 && <button type="button" style={button} onClick={()=>seek(rows[index].start)}>跳到本段</button>}
          <button type="button" style={button} onClick={()=>jump(-1)}>新增片段</button>
        </div>
      </>}
      <div style={columns}>
        {[['start','起点'],['end','终点']].map(([key,label])=><label key={key}>{label}
          <input {...field(key,label)} maxLength={12}/>
          {video && <button type="button" style={button} onClick={()=>change(key,stamp(Math.round(player.current.currentTime*1000)))}>当前为{label}</button>}
        </label>)}
      </div>
      <label>原话<textarea {...field('quote','原话')} rows={3} placeholder="逐句抄录，保留说话者的语气和条件" maxLength={2000}/></label>
      <details>
        <summary style={{cursor:'pointer',minHeight:44,lineHeight:'44px'}}>通俗解释与核验 · {draft.result}{draft.compare?' · 含对照图':''}</summary>
        <div style={stack}>
          <div style={columns}>
            {[['explanation','通俗解释','用自己的话解释机制，列出成立条件和反例'],['source','核验依据','记录来源、日期、观测窗口和支持或相悖的证据']].map(([key,label,hint])=>
              <label key={key}>{label}<textarea {...field(key,label)} rows={3} placeholder={hint} maxLength={2000}/></label>)}
          </div>
          {draft.compare?<Comparison pair={draft.compare} change={change}/>:
            <button type="button" style={button} onClick={()=>change('compare',emptyPair)}>添加两次观测对照图</button>}
          <div style={columns}>
            {[['type','内容类型',annotations],['result','核验结论',assessments]].map(([key,label,items])=><label key={key}>{label}
              <select {...field(key,label)}>{items.map(x=><option key={x}>{x}</option>)}</select></label>)}
          </div>
          <p style={caption}>修改内容或证据后需重新选择结论。待核验的片段也可以保存。</p>
        </div>
      </details>
      <div role="status" style={{...caption,color:'var(--attention)'}}>{notice}</div>
      <div style={strip}>
        <button type="button" style={primary} onClick={save}>{index<0?'加入时间轴':'更新本段'}</button>
        {dirty && <button type="button" style={button} onClick={()=>select(index)}>撤销修改</button>}
        {index>=0 && <button type="button" style={button} onClick={remove}>删除本段</button>}
        {rows.length>0 && <>
          <button type="button" style={button} onClick={download}>导出研读档案</button>
          <button type="button" style={button} onClick={()=>replace([])}>清空时间轴</button>
        </>}
      </div>
    </section>
  }
}
