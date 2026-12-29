import {validDay} from './freshness.js'
import {stockSeed} from './trackingSource.js'

// Only public observations belong in the prefill. Keep the user's view,
// invalidation and review date blank, even for an opinionated daily signal.
export function nvdaRecordSeed({date,quote,analysis}={}) {
  if (!validDay(date) || quote?.date!==date || !Number.isFinite(quote.close) || quote.close<=0) return null
  const close='NVDA 美东 '+date+' 收盘 '+quote.close.toFixed(2)+' 美元'
  const signal=analysis ? '量价研判（1–5 日）'+analysis.verdict+'。'+analysis.reason : ''
  return {...stockSeed('NVDA'),benchmark:close,evidence:['英伟达研究台 · '+close,signal].filter(Boolean).join('\n'),
    notice:'仅保存到本机研究跟踪。记录时间为当前时间，个人判断不参与逐日验证。'}
}
