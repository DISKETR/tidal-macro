import {candleMetrics} from './candleMetrics.js'

const fields=[['open','开'],['high','高'],['low','低'],['close','收'],
  ['change','涨跌额'],['percent','涨跌幅'],['amplitude','振幅'],['volume','成交量'],['amount','成交额']]
const sessions={all:'全时段',overnight:'夜盘',pre:'盘前',regular:'盘中',post:'盘后'}

export function createCandleInfo(React){
  return function CandleInfo({row,x,dateBucket,halfWidth=0}){
    if(!row)return null
    const m=candleMetrics(row,dateBucket)
    const position=Number.isFinite(x)?Math.min(1,Math.max(0,x)):.5
    return <div data-candle-info="" data-bucket-time={row.time} data-side={position<.5?'right':'left'}
      data-direction={m.tone} style={{'--candle-space':Math.max(position,1-position)-halfWidth}}
      role="group" aria-label="美东时间，价格及成交额以美元计。涨跌额、涨跌幅及振幅均以本根开盘价为基准">
      <div className="candle-stamp"><span>美东</span><time data-metric="time" dateTime={row.time}>{m.time}</time></div>
      {m.status&&<div className="candle-status">{m.status}</div>}
      <div className="candle-units">美元·较开盘{sessions[row.session]&&
        <span data-candle-session={row.session}>{sessions[row.session]}</span>}</div>
      {fields.map(([key,label])=><div key={key} className="candle-field">
        <span>{row.provisional&&key==='close'?'成交价':label}</span>
        <span data-metric={key}>{m[key]}</span>
      </div>)}
    </div>
  }
}
