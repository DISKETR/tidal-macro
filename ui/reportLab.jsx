import {buildResearchTask,parseResearchAnswer} from './reportLab.js'
import {researchCases} from './reportLabCases.js'
import {bjTime} from './freshness.js'

const limit=12000
const level=fact=>fact.value+(fact.unit==='%'?'':' '+fact.unit)
const at=fact=>fact.asOf===fact.date ? fact.date+' 日值' : bjTime(fact.asOf)

function prepare(raw) {
  let task
  try { task=buildResearchTask(raw) } catch { return null }
  if (!task) return null
  const example=researchCases.find(item=>item.id===task.id)
  let sample
  if (example) {
    try { sample=parseResearchAnswer(JSON.stringify(example),task) }
    catch { /* An invalid example must never block the public facts. */ }
  }
  return {task,sample}
}

// Only the live index can earn a date-menu label. Cached answers are
// public samples only, keyed by the exact archive object, never by day.
const matches=new WeakMap()
export function sampleDates(reports) {
  const marked=new Set()
  for (const raw of reports) {
    if (marked.size===researchCases.length) break
    if (!matches.has(raw)) matches.set(raw,!!prepare(raw)?.sample)
    if (matches.get(raw)) marked.add(raw.day)
  }
  return marked
}

function download(task,content,kind) {
  const text=kind==='task'
  const blob=new Blob([content],{type:text?'text/plain;charset=utf-8':'application/json;charset=utf-8'})
  const url=URL.createObjectURL(blob)
  try {
    const link=document.createElement('a')
    link.download=['research',kind,task.day,task.id.slice(0,12)].join('-')+(text?'.txt':'.json')
    link.href=url
    link.click()
  } finally { setTimeout(()=>URL.revokeObjectURL(url),1000) }
}

export function createReportLab(React) {
  function Reading({task,answer,sample=false,save,heading}) {
    return <section className="lab-reading" data-reading={sample?'sample':'import'}>
      <div className="lab-row">
        <h3 ref={heading} tabIndex={-1}>{sample?'AI 事后研读样例':'外部模型解读 · 来源未核验'}</h3>
        <button type="button" onClick={()=>save(sample?'sample':'answer',JSON.stringify(answer,null,2))}>
          {sample?'导出样例':'导出研读'}</button>
      </div>
      <p>{sample?'按这份存档事后推演，未写入签发稿。':'已核对格式、版本与引用。推断是否成立，仍需查证。'}</p>
      <div className="lab-views">
        {answer.views.map((view,i)=><article key={i}>
          <h4>{view.title}</h4>
          <dl>
            <dt>事实</dt><dd>{view.refs.map(key=>{
              const fact=task.facts.find(item=>item.key===key)
              return <div key={key} data-ref={key}>{fact.name} {level(fact)} · {fact.move}</div>
            })}</dd>
            <dt>推断</dt><dd>{view.inference}</dd>
            <dt>验证条件</dt><dd>{view.confirm}</dd>
            <dt>反例</dt><dd>{view.refute}</dd>
            <dt>局限</dt><dd>{view.limit}</dd>
          </dl>
        </article>)}
      </div>
    </section>
  }

  function Workspace({task,sample,hasSamples}) {
    const [draft,edit]=React.useState('')
    const [answer,show]=React.useState(null)
    const [error,reject]=React.useState('')
    const [notice,announce]=React.useState('')
    const input=React.useRef(null),heading=React.useRef(null),preview=React.useRef(null)
    const sequence=React.useRef(0)
    // The only hand-off to another app is an explicit copy or local download.
    async function copy() {
      const turn=++sequence.current
      try {
        await navigator.clipboard.writeText(task.prompt)
        if (turn===sequence.current && input.current) announce('已复制本期提示词与公开快照。')
      } catch {
        if (turn!==sequence.current || !preview.current?.closest('.report-lab')?.open) return
        announce('浏览器未允许复制。请手动复制下方任务，或下载文本。')
        preview.current.open=true
        const text=preview.current.querySelector('textarea')
        text.focus()
        text.select()
      }
    }
    function save(kind,text) {
      sequence.current++
      try {
        download(task,text,kind)
        announce('已发起下载，请在浏览器中查看。')
      } catch { announce('下载未完成，请检查浏览器的下载权限。') }
    }
    function reset(value) {
      sequence.current++
      edit(value)
      show(null)
      reject('')
      announce('')
    }
    function paste(event) {
      const el=event.currentTarget
      const incoming=event.clipboardData.getData('text/plain')
      // Prevent maxlength from silently turning an invalid paste into
      // a valid JSON prefix. Keep the existing draft for a shorter retry.
      if (incoming.length+el.value.length-(el.selectionEnd-el.selectionStart)>limit) {
        event.preventDefault()
        reset(el.value)
        reject('粘贴后超过 12000 个字符，请精简后重试。原输入已保留。')
      }
    }
    function check() {
      sequence.current++
      announce('')
      try {
        show(parseResearchAnswer(draft,task))
        reject('')
      } catch (err) {
        show(null)
        reject(err.message)
        input.current.focus()
      }
    }
    React.useLayoutEffect(()=>{
      if (answer) heading.current?.focus()
    },[answer])
    return <div className="lab-work">
      <div className="lab-meta">
        <h3>本期事实 · {task.day}</h3>
        <span>签发于 {bjTime(task.created)} · <span className="lab-id">任务 {task.id.slice(0,12)}</span></span>
      </div>
      <p>时刻均为北京时间。日值按来源日期展示。变动相对上一条观测，收益率变动以基点（bp）计。日线可能尚未收盘。</p>
      {!sample && <p className="lab-empty">本版暂无匹配的 AI 研读样例。
        {hasSamples && '可在上方「历史日报」菜单选择标有「AI 样例」的日期，或'}{hasSamples?'使用':'可使用'}下方任务生成解读。</p>}
      <ul className="lab-facts">{task.facts.map(fact=>
        <li key={fact.key} data-fact={fact.key}>
          <span>{fact.name}</span>
          <strong>{fact.value}{fact.unit!=='%' && <> <span className="lab-unit">{fact.unit}</span></>}</strong>
          <span className="lab-move">{fact.move}</span>
          <small>{at(fact)}</small>
        </li>)}</ul>
      {sample && <Reading answer={sample} task={task} sample save={save}/>}
      <div className="lab-transfer">
        <h3>用自己的模型研读</h3>
        <p>把任务交给自选模型，再粘贴它返回的 JSON。任务只含提示词、本期版本信息和公开行情。</p>
        <div className="lab-row">
          <button type="button" className="lab-primary" onClick={copy}>复制研究任务</button>
          <button type="button" onClick={()=>save('task',task.prompt)}>下载研究任务</button>
        </div>
        <div role="status">{notice}</div>
        <details ref={preview}>
          <summary>查看提示词与证据</summary>
          <textarea readOnly value={task.prompt} rows={7} aria-label="本期研究任务" spellCheck={false}/>
        </details>
        <label htmlFor="lab-json">粘贴模型 JSON</label>
        <p id="lab-privacy">本页不调用模型，不上传或保存输入。切换版本或离开后清空。请勿粘贴密钥或个人信息。</p>
        <textarea id="lab-json" ref={input} value={draft} rows={4} maxLength={limit} spellCheck={false}
          placeholder="只粘贴 JSON 对象，最多 12000 个字符" autoComplete="off" autoCorrect="off" autoCapitalize="off"
          aria-invalid={!!error} aria-describedby={error?'lab-error lab-privacy':'lab-privacy'}
          onPaste={paste} onChange={e=>reset(e.target.value)}/>
        {error && <p id="lab-error" role="alert">{error}</p>}
        <div className="lab-row">
          <button type="button" className="lab-primary" onClick={check}>校验并研读</button>
          <button type="button" onClick={()=>{reset('');input.current.focus()}}>清空</button>
        </div>
      </div>
      {answer && <Reading {...{task,answer,save,heading}}/>}
    </div>
  }

  // The parent keys this whole subtree by the original signed edition. A
  // replacement on the same day cannot inherit an input or a parsed answer.
  return function ReportLab({raw,hasSamples}) {
    const [open,setOpen]=React.useState(false)
    const [active,start]=React.useState(false)
    const prepared=React.useMemo(()=>active ? prepare(raw) : null,[active,raw])
    return <details className="report-lab" open={open}>
      <summary onClick={e=>{
        e.preventDefault()
        start(true)
        setOpen(!open)
      }}><b>AI 研究</b><span>对照本期数据，检验推断与反例</span></summary>
      {active && (prepared ? <Workspace key={prepared.task.id} hasSamples={hasSamples} {...prepared}/> :
        <p className="lab-empty">本期签发信息或快照不足，暂不能生成研究任务。请从历史日报选择其他版本。</p>)}
    </details>
  }
}
