import {bj} from '../lib/events.ts'
import {signed} from '../lib/research.ts'
import {instrumentSource} from './evidence.js'
import {revealFocus} from './focus.js'
import {currentGoldDollar,goldRule as rule} from './goldDollar.js'

const markets=[['gold','黄金期货'],['usd','美元指数']].map(([key,label])=>({
  key,label,...instrumentSource(key)
}))
const threshold=k=>(rule[k]/100).toFixed(2)+'%'

export function createGoldView(React) {
  function useCurrentPair(reading) {
    const [,refresh]=React.useReducer(x=>x+1,0)
    React.useEffect(()=>{
      const left=reading?.until-Date.now()
      if (!reading?.until) return
      if (left<=0) { refresh(); return }
      const timer=setTimeout(refresh,left)
      document.addEventListener('visibilitychange',refresh)
      return ()=>{
        clearTimeout(timer)
        document.removeEventListener('visibilitychange',refresh)
      }
    },[reading])
    return currentGoldDollar(reading,Date.now())
  }

  function Endpoint({point,label}) {
    return <div className="pairPoint">
      <span>{label}　{point.value} {point.unit}</span>
      <small>报价 {bj(point.time,true)}</small>
      <small>采集 {bj(point.retrieved,true)}</small>
    </div>
  }

  function GoldPair({pair}) {
    const {start,end,moves,reason,hit,valid,matches,streak}=pair
    const from=start && bj(start.gold.time)
    const to=end && bj(end.gold.time)
    const box=React.useRef(null)
    React.useLayoutEffect(()=>{
      const focused=box.current.querySelector(':focus-visible')
      if (focused) revealFocus(focused)
    },[start,end])
    return <section ref={box} className="goldPair" data-hit={!!hit}>
      <h4>黄金期货与美元指数 · 盘中同涨筛查</h4>
      <span role="status">{reason || (hit ? '已触发 · 连续 '+streak+' 个区间' : '未达到条件')}</span>
      {moves && <>
        <p>{from} → {from.slice(0,10)===to.slice(0,10) ? to.slice(11) : to} 北京时间</p>
        {markets.map(({key,label},i)=><div key={key} className="pairMove">
          <span>{label} {signed(moves[i],3)}</span>{!hit && (pair.passed[i]?' · 达标':' · 未达')}
          {hit && <i aria-hidden="true" style={{width:100*moves[i]/Math.max(...moves)+'%'}}/>}
        </div>)}
        <small>本轮 {valid} 个区间，触发 {matches} 次（含本期）。</small>
        {hit && <p>同时走强的原因待核实。先查黄金期货是否换月，再对照实际利率和同期避险消息。</p>}
      </>}
      <details>
        <summary>核对盘中读数与筛选规则</summary>
        <p>黄金期货涨幅 ≥ {threshold('gold')}，美元指数涨幅 ≥ {threshold('usd')}。按原值分别计算，两项都达标才提示。门槛只用于筛查。</p>
        <small>{end?'以下均为北京时间。':'当前没有可比读数。'}外部行情页会更新。</small>
        {markets.map(({key,label,source,url})=><div key={key} className="pairSource">
          <b>{label}</b>
          {start && <Endpoint label="起点" point={start[key]}/>}
          {end && <Endpoint label={start?'终点':'待配对'} point={end[key]}/>}
          <a href={url} className="textlink" target="_blank" rel="noreferrer">{source} ↗</a>
        </div>)}
        <small>保持网站打开，等候快照更新。取两次日线末项的盘中读数，各自相隔 {rule.min}–{rule.max} 分钟。每组源端报价须在同一分钟内且相差不超过 {rule.skew} 秒，不能认定同秒成交。</small>
        <small>限纽约同一工作日 00:00 至 {rule.cutoff}:00 前，排除已知休市日。末次任一报价满 {rule.age} 分钟就暂停。</small>
        <small>仅统计本轮相邻区间。重载、跨日或配对中断后重计。旧日线缺少逐日时刻，无法统计近 90 日的盘中同涨。</small>
      </details>
    </section>
  }
  return {GoldPair,useCurrentPair}
}
