import {createTimeline} from './studyTimeline.jsx'
import {createLedger} from './studyLedger.jsx'
import {drills,drillKey,readDrills,gradeDrill,reviewOrder} from './studyDrills.js'
import {revealFocus} from './focus.js'

const tools=['视频研究','交易档案','反例练习']
const paths=['M3 5h18v14H3z M10 9l5 3-5 3z','M5 3h14v18H5z M9 8h6 M9 12h6 M9 16h3','M4 5h16v14H4z M8 12l3 3 5-6']
function load() {
  try{return {stats:readDrills(localStorage.getItem(drillKey)),temporary:false}}
  catch{return {stats:{},temporary:true}}
}

export function createStudyTools(React,cases){
  const Timeline=createTimeline(React),Ledger=createLedger(React)
  function Practice(){
    const [progress,save]=React.useState(load)
    const {stats,temporary}=progress
    const [id,pick]=React.useState(()=>reviewOrder(stats)[0].id)
    const [choice,choose]=React.useState(null)
    const [submitted,lock]=React.useState(false)
    const [clearing,confirmClear]=React.useState(false)
    const heading=React.useRef(null)
    const q=drills.find(item=>item.id===id)
    const source=cases.find(c=>c.asset.toLowerCase()===id)
    const missed=drills.filter(item=>stats[item.id]?.missed)
    const rows=Object.values(stats)
    const attempts=rows.reduce((sum,r)=>sum+r.attempts,0)
    const correct=attempts-rows.reduce((sum,r)=>sum+r.missed,0)
    const retry=rows.filter(r=>r.retry).length
    const next=reviewOrder(stats,id)[0]
    function start(key){
      pick(key);choose(null);lock(false);confirmClear(false)
      heading.current.focus()
      heading.current.scrollIntoView({block:'start'})
    }
    function submit(){
      if(submitted||choice===null)return
      const updated=gradeDrill(stats,id,choice)
      let offline=temporary
      if(!offline)try{localStorage.setItem(drillKey,JSON.stringify(updated))}catch{offline=true}
      save({stats:updated,temporary:offline})
      lock(true)
    }
    function clear(){
      try{localStorage.removeItem(drillKey);save({stats:{},temporary:false})}
      catch{save({stats:{},temporary:true})}
      start(drills[0].id)
    }
    return <div className="pm-practice">
      <div className="pm-counts">
        <div><small>已练题目</small><strong>{rows.length} / {drills.length}</strong></div>
        <div><small>累计答对</small><strong>{correct} / {attempts}</strong></div>
        <div><small>待复习</small><strong>{retry}</strong></div>
      </div>
      <label className="pm-switch">切换练习
        <select value={id} onChange={e=>start(e.target.value)}>
          {drills.map(d=><option key={d.id} value={d.id}>{d.topic}{stats[d.id]?.retry?' · 待复习':''}</option>)}
        </select>
      </label>
      <h3 tabIndex={-1} ref={heading}>{q.claim}</h3>
      <small>{source?'依据公开自述练习辨别证据，选项是假设情形。':'教学情景 · 先选一项，再核对推理。'}</small>
      <div className="pm-choices" role="group" aria-label="选择反例">
        {q.options.map((option,i)=><button type="button" key={i} disabled={submitted}
          aria-pressed={choice===i} onClick={()=>choose(i)}>
          <b>{'ABC'[i]}</b>{option}
        </button>)}
      </div>
      {!submitted&&<button type="button" className="pm-commit" onClick={submit} disabled={choice===null}>提交并看解析</button>}
      <div role="status">{submitted&&<div className="pm-solution">
        <strong>{choice===q.answer?'答对了':'再想一步 · '+q.mistake}</strong>
        <p>参考选项 {'ABC'[q.answer]} · {q.options[q.answer]}</p>
        <p>{q.why??source.exercise.answer}</p>
        {source&&<p>作者自述摘述 · {source.summary} <a href={source.source} target="_blank" rel="noopener noreferrer">核对原帖 ↗</a></p>}
      </div>}</div>
      {submitted&&<button type="button" className="pm-commit" onClick={()=>start(next.id)}>
        {stats[next.id]?.retry?'推荐复习':'下一题'} · {next.topic}</button>}
      <details><summary>学习记录与误判类型</summary>
        <p>优先复习上次答错的题，再练未答题。重答正确后移出待复习，累计次数仍保留。</p>
        {!missed.length&&<p>尚无误判记录。</p>}
        {missed.map(d=><button type="button" key={d.id} className="pm-review" onClick={()=>start(d.id)}>
          {d.topic} · {stats[d.id].missed} 次{d.id!==id||submitted?' · '+d.mistake:''} {stats[d.id].retry?'待复习':'已订正'} ↗
        </button>)}
        {clearing?<><button type="button" onClick={clear}>确认清除反例进度</button>
          <button type="button" onClick={()=>confirmClear(false)}>取消</button></>:
          <button type="button" onClick={()=>confirmClear(true)}>清除反例进度</button>}
      </details>
      <small>{temporary?'浏览器记录不可用。新进度仅本次练习有效，原存档可能仍在。':'仅在本浏览器保存各题次数与复习状态。'}</small>
    </div>
  }

  return function StudyTools(){
    const dialog=React.useRef(null)
    const [open,setOpen]=React.useState(null)
    const [used,mark]=React.useState([])
    const [discard,ask]=React.useState(false)
    const [session,reset]=React.useState(0)
    React.useLayoutEffect(()=>{
      if(open===null)return
      const el=dialog.current
      if(!el.open)el.showModal()
      el.scrollTop=0
    },[open])
    function launch(i){
      if(i<2)mark(prev=>prev.includes(i)?prev:[...prev,i])
      setOpen(i)
    }
    function closed(){
      const el=dialog.current
      if(!el||el.open)return
      el.querySelector('video')?.pause()
      ask(false);setOpen(null)
    }
    return <>
      <div className="pm-tools" role="group" aria-label="学习工具" onFocus={e=>revealFocus(e.target)}>
        {tools.map((title,i)=><button type="button" key={title} aria-haspopup="dialog" onClick={()=>launch(i)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden="true"><path d={paths[i]}/></svg>
          {title}
        </button>)}
      </div>
      <dialog className="pm-study" ref={dialog} aria-label={tools[open]} onClose={closed}>
        <div className="pm-bar">
          <strong>{tools[open]}</strong>
          <button type="button" onClick={()=>dialog.current.close()}>关闭</button>
        </div>
        <div className="pm-body">
          {used.includes(0)&&<div key={'video'+session} hidden={open!==0}><Timeline/></div>}
          {used.includes(1)&&<div key={'ledger'+session} hidden={open!==1}><Ledger cases={cases}/></div>}
          {open===2&&<Practice/>}
          {open!==null&&open<2&&<div className="pm-clear">
            {discard?<><span>将清除本页视频与交易档案，包括未导出的编辑。</span>
              <button type="button" onClick={()=>{reset(n=>n+1);mark([open]);ask(false)}}>确认清除两项</button>
              <button type="button" onClick={()=>ask(false)}>取消</button></>:
              <button type="button" onClick={()=>ask(true)}>清除本页视频与交易资料</button>}
          </div>}
        </div>
      </dialog>
    </>
  }
}
