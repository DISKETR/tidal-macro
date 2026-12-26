import {checklistDestination,createStudyVisits} from './studyPlan.js'
import {forgetStudyVisit,studyReturn,visitIdentity} from './visit.js'
import {createStudyTools} from './studyTools.jsx'
import {revealFocus} from './focus.js'

// Supplied by build-ui after checking all fields and the reviewed text.
// No remote imports, storage access, embeds or author-supplied markup.
const {profile,cases}=__TIDAL_PUBLIC_STUDY__
const casesTab=2

export function createStudy({React,indicators,openTracking}) {
  const visits=createStudyVisits()
  const StudyTools=createStudyTools(React,cases)
  function useStudyTab(focus,go) {
    const entry=visitIdentity(),hash=location.hash
    const current=visits.read(entry),back=studyReturn()
    const restored=back && current.returned!==back.token ? {...back.view,returned:back.token,
      ...(back.view.course!==undefined && back.view.course!==current.course ? {answer:null} : {})} : null
    const saved=restored ? {...current,...restored} : current
    const [,redraw]=React.useState(0)
    const notesTab=4
    const active=focus==='cases' ? casesTab : focus==='notes' ? notesTab : null
    const owns=()=>entry && entry===visitIdentity() && hash===location.hash
    React.useLayoutEffect(()=>{if (restored && owns()) visits.update(entry,restored)},[entry,back])
    function remember(patch) {
      if (owns() && visits.update(entry,patch)) redraw(value=>value+1)
    }
    function follow(section,key,patch) {
      if (!owns()) return
      const arrival=go('learn',section,undefined,key,!!patch,key?{puzzle:saved.tab===1?saved.puzzle:null}:undefined)
      if (patch && visits.arrive(entry,section,arrival,{entry:visitIdentity(),hash:location.hash},patch))
        redraw(value=>value+1)
    }
    function select(index) {
      if (index==='tracking') {
        if (owns()) openTracking(go,active===notesTab?'notes':'watches')
        return
      }
      if (index===casesTab || index===notesTab) {
        if (index!==active) follow(index===casesTab?'cases':'notes')
      } else if (active===null) {if (index!==saved.tab && owns()) forgetStudyVisit();remember({tab:index})}
      else follow('',undefined,{tab:index})
    }
    function openNote(note,key,course) {
      if (Number.isInteger(course)) remember({course})
      if (active===notesTab) remember({note})
      else follow('notes',key,{note})
    }
    function lessonLink(course,page,id,key) {
      if (!owns()) return
      remember({course})
      go(page,id,undefined,key,true,{})
    }
    return {
      tab:active??saved.tab,select,puzzle:saved.puzzle,note:saved.note,
      course:saved.course,answer:saved.answer,openNote,lessonLink,
      pickPuzzle:puzzle=>{if (puzzle!==saved.puzzle && owns()) forgetStudyVisit();remember({puzzle})},
      pickNote:note=>remember({note}),
      pickCourse:course=>{if (course!==saved.course && owns()) forgetStudyVisit();remember({course,answer:null})},
      pickAnswer:(course,answer)=>remember({course,answer}),
    }
  }

  function ChecklistTarget({go,period,index,id}) {
    const target=checklistDestination(period,index,id,indicators)
    const key='study-checklist:'+period+':'+index
    return target ? <button data-return={key} onClick={()=>go(target.page,target.id,undefined,key,true,{})}>{target.label} ↗</button>
      : <small>对应指标未收录</small>
  }

  function StudyTabs({tabs,index,select}) {
    return <><StudyTools/><div className="lr-tabs" role="group" aria-label="学习栏目" onFocus={e=>revealFocus(e.target)}>
      {tabs.map((tab,i)=>{
        const [title,Icon]=tab || ['熬鹰案例']
        return <button key={title} type="button" aria-pressed={i===index} onClick={()=>select(i)}>
          {Icon && <Icon size={16}/>}{title}
          {i===casesTab && <small aria-hidden="true">{cases.length}</small>}
        </button>
      })}
    </div>
      {(index===3 || index===4) && <div className="studyTracking">
        <span>{index===3?'设定自己的观察目标':'对照笔记，记录判断'}</span>
        <button type="button" data-return="tracking-from-study" onClick={()=>select('tracking')}
            onFocus={e=>revealFocus(e.target)}>研究跟踪 <span aria-hidden="true">↗</span></button>
      </div>}
    </>
  }

  function PublicCases() {
    return <section className="publicStudy" aria-labelledby="publicStudyHeading"
        onFocus={e=>revealFocus(e.target)}>
      <header className="lr-panel">
        <h2 id="publicStudyHeading">熬鹰 · 公开案例</h2>
        <p><strong>本人公开自述，不是已独立核验的成交。</strong></p>
        <p>以下摘述来自币安广场账号 Allincrypto 的公开帖。“熬鹰”取自该账号的自我介绍。
          练习和参考解析由本站编写。</p>
        <a href={profile} target="_blank" rel="noopener noreferrer">核对作者主页 ↗</a>
      </header>
      <div className="studyExamples">
        {cases.map(({asset,title,source,summary,exercise})=>
          <article key={asset} className="lr-panel" aria-labelledby={'study-'+asset}>
            <h3 id={'study-'+asset}><span>{asset}</span>{title}</h3>
            <p><b>原帖自述</b>{summary}</p>
            <a href={source} target="_blank" rel="noopener noreferrer">查看 {asset} 原帖 ↗</a>
            <div className="studyQuestion">
              <p><b>练习</b>{exercise.question}</p>
              <details>
                <summary aria-label={asset+' 参考解析'}>参考解析</summary>
                <p>{exercise.answer}</p>
              </details>
            </div>
          </article>)}
      </div>
    </section>
  }

  return {useStudyTab,StudyTabs,PublicCases,ChecklistTarget}
}
