import {stockAnchor} from './nvdaRoute.js'

import {useStockArchive} from './stockResearch/marketPanels.jsx'
import {listedUS} from './stockResearch/publicIexModel.js'
import {deriveStockResearch} from './stockResearch/model.mjs'
import {createStockResearchPanels} from './stockResearch/panels.jsx'

const TABS=Object.freeze([['price','价格'],['info','信息'],['data','数据'],['issuer','公司']])
const detailsId='stock-directory-detail-title'

export function createPublicStockWorkbench(React,PublicStockDisplay,Official,DeskNavigation){
  const {RelatedNews,IssuerResearch}=createStockResearchPanels(React)
  function PublicStockWorkbench({row,heading,onBack,onTrack,onResearch,macroNotice,research,desk,order,onSymbol,preferences,sector}){
    const archive=useStockArchive(React)
    const [tab,setTab]=React.useState('price')
    const [more,setMore]=React.useState(false)
    const tablist=React.useRef(null)
    const change=(id,focus=false)=>{
      setTab(id)
      if(focus)tablist.current?.querySelector('[data-stock-tab="'+id+'"]')?.focus()
    }
    const onTabKey=e=>{
      const i=TABS.findIndex(([id])=>id===tab)
      if(e.key==='ArrowRight')change(TABS[(i+1)%TABS.length][0],true)
      else if(e.key==='ArrowLeft')change(TABS[(i+TABS.length-1)%TABS.length][0],true)
      else if(e.key==='Home')change(TABS[0][0],true)
      else if(e.key==='End')change(TABS.at(-1)[0],true)
      else return
      e.preventDefault()
    }
    const verifiedResearch=deriveStockResearch(row,research)
    const fullName=row.symbol+' · '+(row.name||'身份待核实')
    return <section className={'panel stock-directory stock-dir-detail stock-workbench'+(desk?' stock-paper':'')} aria-labelledby={detailsId}>
      {desk?<DeskNavigation {...{row,heading,onBack,order,onSymbol}}/>:<header className="stock-workbench-symbol">
        <button type="button" aria-label="返回股市目录" onClick={onBack}>←</button>
        <div>
          <h1 id={detailsId} aria-label={fullName} ref={heading} data-page-title="" tabIndex={-1}>{row.symbol}</h1>
          <p><span className="stock-workbench-label">公开证券</span><span className="stock-workbench-name">{row.name}</span></p>
        </div>
        <button type="button" onClick={()=>change('issuer',true)}>资料</button>
      </header>}
      <div className="stock-sector-nav">
        <div className="stock-workbench-tabs" role="tablist" aria-label="个股详情页面" ref={tablist} onKeyDown={onTabKey}>
          {TABS.map(([id,label])=><button type="button" role="tab" id={'work-tab-'+id} data-stock-tab={id}
            aria-controls={'work-panel-'+id} aria-selected={tab===id} tabIndex={tab===id?0:-1}
            key={id} onClick={()=>change(id)}>{label}</button>)}
        </div>
        {sector&&tab==='price'&&<button type="button" className="stock-sector-link" data-return={sector.returnKey}
          onClick={sector.compare}>{sector.basket.benchmark?'行业对照':'与 QQQ 对照'} <span aria-hidden="true">↗</span></button>}
        {onResearch&&tab==='price'&&<button type="button" className="nvdaStockLink" data-return={stockAnchor}
          onClick={onResearch}>深度研究</button>}
        {onTrack&&tab==='price'&&<button type="button" data-tracking-source="stock" data-return="tracking:stock"
          onClick={onTrack}>记录判断</button>}
      </div>
      <div className="stock-workbench-pane" id="work-panel-price" role="tabpanel" aria-labelledby="work-tab-price" hidden={tab!=='price'}>
        <PublicStockDisplay key={row.symbol} symbol={row.symbol} active={tab==='price'} preferences={preferences}/>

      </div>
      <div className="stock-workbench-pane stock-workbench-payload" id="work-panel-info" role="tabpanel" aria-labelledby="work-tab-info" hidden={tab!=='info'} tabIndex={0}>
        <h3>证券信息</h3>
        <dl className="stock-dir-detail-facts">
          <div><dt>代码</dt><dd>{row.symbol}</dd></div>
          <div><dt>挂牌市场</dt><dd>{row.market||'市场待核实'}</dd></div>
          <div><dt>证券类别</dt><dd>{row.type||'类型待核实'}</dd></div>
          <div><dt>{row.type?.startsWith('ETF')?'基金名称':'公司名称'}</dt><dd>{row.name||'身份待核实'}</dd></div>
        </dl>
        {row.symbol==='000660.KS'&&<p>韩国 KRX 普通股。发行人的韩元资料不适用于美国挂牌的 SKHY。</p>}
        {row.symbol==='SKHY'&&<p>美国挂牌的存托股票（ADS），不是韩国 KRX 的 000660 普通股。</p>}
        <RelatedNews research={verifiedResearch}/>
      </div>
      <div className="stock-workbench-pane stock-workbench-payload" id="work-panel-data" role="tabpanel" aria-labelledby="work-tab-data" hidden={tab!=='data'} tabIndex={0}>
        <h3>图表口径</h3>
        {listedUS(row.symbol)&&<>
          <h4>当前交易状态</h4>
          <p>代码下方按设备时钟和美东交易日历显示当前市场时段，涵盖 2025 至 2028 年的休市与提前收市。状态与图表选择、上一笔成交时间分开，不代表个股一定可交易，也不反映临时停牌。</p>
          <h4>全部时段和夜盘</h4>
          <p>按美东交易日展示。「夜盘」从前一自然日 20:00 到当天 04:00，使用 BOATS。「全部时段」从夜盘接到盘前、常规和盘后，后三段使用 SIP。交易所提前收市时按当日日历调整。从价格上方的下拉菜单选择行情时段，选「盘中」回到 IEX 图。</p>
          <p>多时段图使用未复权分钟数据，成交至少延迟 15 分钟。Mac 和可见的网页约每 5 分钟检查一次。夜盘参考买卖价是文件生成时的指示报价，不计入成交、涨跌或成交量。涨跌以 SIP 上一个交易日收盘价为基准。</p>
          <p>没有成交记录的分钟留空。各时段单独分桶，末根可能不足一个完整周期。日内 5 分至 4 小时可回看 5 个交易日，摘要只统计最新交易日所选时段。1 小时和 4 小时图可直接横拖查看历史。</p>
          <h4>盘中 IEX 互动图</h4>
          <p>成交和分钟线仅来自 Alpaca 的 IEX 数据，价格、股数可能与 SIP 快照不同。涨跌幅以 IEX 前收为基准。最新成交可能来自盘前或盘后，图中仅展示美东常规时段已核实的未复权数据。</p>
          <p>Mac 在美股交易时段约每两分钟检查一次更新。官网在价格页可见时每分钟从 GitHub 读取当前代码的公开文件。网络、缓存或 Mac 休眠会增加延迟，请以图中标注的交易日及成交时间为准。</p>
          <p>分时和单日 K 线使用常规交易时段的 1 分钟数据。「近7天」取最近一个已开盘交易日和之前六个自然日的 5 分钟记录，包含休市日期。15 分钟、1 小时及 4 小时从每日常规开盘起聚合，末段可能较短。</p>
          <p>日 K 最长回看近 1 年，周 K 最长 5 年，月 K 可看全部可用记录。各股票的实际起止日期见「回看」。日、周、月 K 使用 IEX 提供的原始周期数据，按美东自然日、周一至周日及自然月核验。只展示已结束且核验通过的周期，日期标在周期起点。未复权价格在拆股前后可能跳变。</p>
          <p>长历史单独定时更新，网页打开长周期时按股票读取，每 15 分钟复查。历史核验时间和顶部报价时间可能不同。均线按所选周期的连续记录计算，缺失的记录不填零。</p>
        </>}
        {archive?.find(row.symbol)&&<>
          <h4>SIP 快照</h4>
          <p>个股快照来自 Alpaca，数据日期为美东 {archive.date}。采集时间为北京时间 {archive.retrieved}，独立于页面右上角的宏观更新时间。</p>
          <p>SIP 列表按延迟 15 分钟的接口原始记录展示。盘中、盘后成交与交易中心收盘记录分开标注，时间按美东显示到秒。快照价不代表当前可成交价格。Mac 约每 15 分钟尝试更新一次，网络和发布耗时会增加实际延迟。</p>
          <p>常规时段 {archive.open}–{archive.end} 的未复权分钟线按开盘时刻聚合。本次图表截至 {archive.through}。成交量以股计，最后一个周期可能短于所选时长，缺量不补零。</p>
          <p><a className="textlink" href="https://docs.alpaca.markets/us/reference/stocklatesttrades-1" rel="noopener noreferrer" referrerPolicy="no-referrer" target="_blank">成交数据说明 ↗</a>　<a className="textlink" href="https://docs.alpaca.markets/us/reference/stockbars" rel="noopener noreferrer" referrerPolicy="no-referrer" target="_blank">K 线数据说明 ↗</a></p>
        </>}
        <p>不提供 24 小时统计、未核收益、盘口、期权、资金流或交易。缺失不填零。</p>
        {macroNotice&&<details className="stock-workbench-macro public-stock-compact-macro">
          <summary>宏观缓存提示（与个股行情分开）</summary>
          <p>{macroNotice}</p>
        </details>}
      </div>
      <div className="stock-workbench-pane stock-workbench-payload" id="work-panel-issuer" role="tabpanel" aria-labelledby="work-tab-issuer" hidden={tab!=='issuer'} tabIndex={0}>
        <IssuerResearch row={row} research={verifiedResearch} Official={Official}/>
      </div>
      <nav className="stock-workbench-foot" aria-label="个股工作台导航">
        <button type="button" aria-expanded={more} aria-controls="work-footer-tools" onClick={()=>setMore(value=>!value)}>更多</button>
        <button type="button" onClick={onBack}>股市目录</button>
        <button type="button" onClick={()=>change('data',true)}>数据口径</button>
      </nav>
      <div className="stock-workbench-details" id="work-footer-tools" hidden={!more}>
        <button type="button" onClick={()=>change('price',true)}>返回价格与图表</button>
        <button type="button" onClick={()=>change('issuer',true)}>查看公司资料</button>
      </div>
    </section>
  }
  return PublicStockWorkbench
}
