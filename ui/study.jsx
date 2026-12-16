import {checklistDestination} from './studyPlan.js'
import {revealFocus} from './focus.js'

// Supplied by build-ui after checking all fields and the reviewed text.
// No remote imports, storage access, embeds or author-supplied markup.
const {profile,cases}=__TIDAL_PUBLIC_STUDY__
const casesTab=2

export function createStudy({React,indicators}) {
  function useStudyTab(focus,go) {
    const [lesson,setLesson]=React.useState(0)
    const notesTab=4
    const active=focus==='cases' ? casesTab : focus==='notes' ? notesTab : null
    function select(index) {
      if (index===casesTab || index===notesTab) {
        if (index!==active) go('learn',index===casesTab?'cases':'notes')
      } else {
        setLesson(index)
        if (active!==null) go('learn')
      }
    }
    return [active??lesson,select]
  }

  function ChecklistTarget({go,period,index,id}) {
    const target=checklistDestination(period,index,id,indicators)
    return target ? <button onClick={()=>go(target.page,target.id)}>{target.label} ↗</button>
      : <small>对应指标未收录</small>
  }

  function StudyTabs({tabs,index,select}) {
    return <div className="lr-tabs" role="group" aria-label="学习栏目" onFocus={e=>revealFocus(e.target)}>
      {tabs.map((tab,i)=>{
        const [title,Icon]=tab || ['熬鹰案例']
        return <button key={title} type="button" aria-pressed={i===index} onClick={()=>select(i)}>
          {Icon && <Icon size={16}/>}{title}
          {i===casesTab && <small aria-hidden="true">{cases.length}</small>}
        </button>
      })}
    </div>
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
