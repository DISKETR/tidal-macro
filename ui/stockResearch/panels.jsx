import {officialOverviewLabel} from './model.mjs'

export function createStockResearchPanels(React){
  function Missing(){return <p>尚无可核实资料。</p>}
  function Sample({sample}){return sample?<p><strong>合成测试样本 · 非真实公司资料或新闻</strong></p>:null}
  function SourceLink({item,label}){
    return <a className="textlink stock-dir-source" href={item.url} target="_blank" rel="noopener noreferrer"
      referrerPolicy="no-referrer">{label} <span aria-hidden="true">↗</span></a>
  }
  function Evidence({item}){
    return <p><strong>{item.label}</strong>{item.stale?' · 较早资料，未能核实更新':' ·'}
      {' '}来源：{item.source} · 发布时间：<time dateTime={item.iso}>{item.iso.slice(0,19).replace('T',' ')} UTC</time></p>
  }
  function RelatedNews({research}){
    return <section aria-label="相关中文新闻">
      <h3>相关中文新闻</h3><Sample sample={research.sample}/>
      {research.news.length?<ul>{research.news.map(item=><li key={item.url}>
        <article><h4><SourceLink item={item} label={item.title}/></h4><Evidence item={item}/></article>
      </li>)}</ul>:<Missing/>}
      {research.news.length>0&&<p>新闻关联不等于事件导致股价变动。</p>}
    </section>
  }
  function IssuerResearch({row,research,Official}){
    const official=officialOverviewLabel(row)
    const {overview,financial}=research
    return <>
      <Sample sample={research.sample}/>
      <section aria-label="公司与证券资料">
        <h3>{row.type?.startsWith('ETF')?'基金概况':'公司概况'}</h3>
        {overview?<><p>{overview.text}</p><Evidence item={overview}/><SourceLink item={overview} label="查阅原始公开资料"/></>:<Missing/>}
      </section>
      <section aria-label="官方来源">
        <h3>官方来源</h3>
        {official.kind?<p>{official.kind} · 资料日期以原文为准，本站未核实更新时间。</p>:<Missing/>}
        <Official row={row}/>
      </section>
      <section aria-label="财报指标">
        <h3>财报指标</h3>
        {financial.length?<ul>{financial.map(item=><li key={item.metric+':'+item.kind+':'+item.through+':'+item.from}>
          <h4>{item.name}</h4>
          <p><strong>{item.value}</strong> {item.unit}</p>
          <p>{item.periodLabel}：<time dateTime={item.from}>{item.from}</time> 至 <time dateTime={item.through}>{item.through}</time></p>
          <Evidence item={item}/><SourceLink item={item} label="查阅财报原文"/>
        </li>)}</ul>:<Missing/>}
      </section>
    </>
  }
  return {RelatedNews,IssuerResearch}
}
