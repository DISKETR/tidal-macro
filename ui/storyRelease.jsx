import {signed} from '../lib/research.ts'

export function createStoryRelease(React) {
  return function StoryRelease({facts}) {
    const {phase,status,cpi,period,prior,consensus,released,actual,before,market}=facts
    const surprise=Number.isFinite(released?.surprise)
      ? signed(released.surprise,1,' 个百分点') : null
    return <section className="storyRelease" aria-label="发布事实与证据">
      {period && <p>{period}</p>}
      <div className="three guard">
        {cpi && <article data-release-value="prior">
          <small>上期正式读数</small><b>{prior?.value || '前值待核实'}</b>
          {prior && <a className="textlink" href={prior.url} target="_blank" rel="noreferrer">
            {prior.date} · 上期 BLS 公告 ↗</a>}
        </article>}
        <article data-release-value="consensus">
          <small>公布前一致预期</small><b>{consensus?.value || '未收录可比共识'}</b>
          {consensus && <a className="textlink" href={consensus.url} target="_blank" rel="noreferrer">
            {consensus.date} · 核对市场预期 ↗</a>}
        </article>
        <article data-release-value="actual">
          <small>正式公布读数</small><b>{released?.result || status}</b>
        </article>
      </div>
      {phase==='published' && surprise!==null && <p data-release-value="surprise">
        实际与公布前一致预期之差：{surprise}。{released.surprise===0 && '符合预期。'}</p>}
      {phase==='published' && cpi && surprise===null && <p>没有可比的事前共识，不能计算预期差。</p>}
      {phase==='published' && actual && <p data-release-fact="">
        <strong>{cpi?'发布事实':'结果补充与核验提示'}</strong>　{actual}</p>}
      {phase==='published' && before && <p><strong>发布前背景</strong>　{before}</p>}
      {market && <>
        <p data-release-core=""><strong>核心 CPI 预期差</strong>　{market.coreComparison}</p>
        <p data-market-phase="after"><strong>公布后市场变化</strong>　{market.text}{' '}
          <a className="textlink" href={market.url} target="_blank" rel="noreferrer">{market.label} ↗</a></p>
      </>}
      {phase==='published' && !market && <p data-market-phase="missing">未收录可核实的公布前后市场定价对照。</p>}
    </section>
  }
}
