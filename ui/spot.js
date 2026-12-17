// The public ticker is independent of the USD daily feed and its snapshot.
export const pairs=['BTC-USDT','ETH-USDT']
const period=15000
// Keep per-document request spacing independent of changes to calendar time.
const elapsed=()=>performance.now()
export const tickDue=state=>elapsed()>=state.next
export const tickerUrl=id=>'https://www.okx.com/api/v5/market/ticker?instId='+id
export const spotUrl=id=>'https://www.okx.com/trade-spot/'+id.toLowerCase()

// Preserve source decimal precision until formatting. In particular, neither
// a sub-display quote nor a string rounded by Number may masquerade as zero.
const belowDisplay='<0.00000001'
function displayPrice(raw) {
  if (typeof raw==='number') {
    if (!Number.isFinite(raw) || raw<=0 || raw>Number.MAX_SAFE_INTEGER) return
    return raw<1e-8 ? belowDisplay : raw.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8})
  }
  if (typeof raw!=='string') return
  const decimal=/^([0-9]+)(?:\.([0-9]+))?$/.exec(raw)
  if (!decimal || decimal[0]!==raw) return
  const whole=decimal[1].replace(/^0+(?=[0-9])/,'')
  const fraction=decimal[2] || ''
  if (!Number.isSafeInteger(Number(whole)) || (whole==='0' && !/[1-9]/.test(fraction))) return
  if (whole==='0' && !/[1-9]/.test(fraction.slice(0,8))) return belowDisplay
  // Work with eight decimal places plus one rounding digit, never floating
  // point or an unbounded number of displayed digits from the network.
  const scaled=BigInt(whole+fraction.slice(0,8).padEnd(8,'0'))+(fraction[8]>='5'?1n:0n)
  const digits=scaled.toString().padStart(9,'0')
  const integer=digits.slice(0,-8)
  if (!Number.isSafeInteger(Number(integer))) return
  return integer.replace(/\B(?=([0-9]{3})+(?![0-9]))/g,',')+'.'+digits.slice(-8).replace(/0+$/,'').padEnd(2,'0')
}

export function readTick(id,data,received,previous) {
  if (!pairs.includes(id) || data?.code!=='0' || !Array.isArray(data.data) || data.data.length!==1) return
  const item=data.data[0]
  if (!item || typeof item!=='object' || Array.isArray(item) || item.instType!=='SPOT' || item.instId!==id) return
  const raw=item.ts
  // The exchange uses decimal millisecond strings; keep safe integer test
  // and older reader compatibility without Number's coercive string syntax.
  const ts=typeof raw==='number' ? raw : typeof raw==='string' && raw && !/[^0-9]/.test(raw) ? Number(raw) : NaN
  if (!Number.isSafeInteger(ts) || ts<=0 || !Number.isSafeInteger(received) ||
      ts>received+10000 || ts<(previous?.ts??0)) return
  const price=displayPrice(item.last)
  if (price!==undefined) return {ts,received,price}
}

export function tickStatus({quote,error,waiting},now) {
  if (quote && quote.ts>now+10000) return '时钟异常'
  if (quote && now-quote.ts>90000) return '已过期'
  return error ? quote ? '更新失败' : '暂时不可用' : quote ? '' : waiting ? '等待重新查询' : '连接中'
}

export async function refreshTick(id,state,controller) {
  state.next=elapsed()+period
  const timer=setTimeout(()=>controller.abort('timeout'),7000)
  const {signal}=controller
  state.attempt=controller
  state.waiting=false
  const current=()=>state.attempt===controller
  const cancelled=()=>{
    if (current() && signal.reason!=='timeout' && !state.quote && !state.error) state.waiting=true
  }
  signal.addEventListener('abort',cancelled,{once:true})
  if (signal.aborted) cancelled()
  let failure='网络或访问受限'
  try {
    const response=await fetch(tickerUrl(id),{
      signal,cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'
    })
    if (!response.ok) {
      failure=response.status===429 ? '请求受限（429）' : '接口响应 '+response.status
      throw Error()
    }
    failure='未收到有效的同币对现货报价'
    const body=await response.json()
    // The public REST limit can be returned inside an HTTP 200 response.
    if (response.status===200 && body && typeof body==='object' && !Array.isArray(body) &&
        Object.hasOwn(body,'code') && body.code==='50011') {
      failure='请求受限（OKX 50011）'
      throw Error()
    }
    const quote=readTick(id,body,Date.now(),state.quote)
    if (!current()) return
    if (!quote || signal.aborted) throw Error()
    Object.assign(state,{quote,failures:0,error:''})
  } catch {
    // Hiding the tab or leaving the page is not an exchange outage.
    if (!current() || (signal.aborted && signal.reason!=='timeout')) return
    state.error=signal.aborted ? '请求超时' : failure
    state.failures=Math.min(state.failures+1,4)
    state.next=elapsed()+period*2**state.failures
  } finally {
    signal.removeEventListener('abort',cancelled)
    if (current()) delete state.attempt
    clearTimeout(timer)
  }
}
