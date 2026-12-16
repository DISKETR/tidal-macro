// The public ticker is independent of the USD daily feed and its snapshot.
export const pairs=['BTC-USDT','ETH-USDT']
const period=15000
export const tickerUrl=id=>'https://www.okx.com/api/v5/market/ticker?instId='+id
export const spotUrl=id=>'https://www.okx.com/trade-spot/'+id.toLowerCase()

export function readTick(id,data,received,previous) {
  const item=data?.data?.[0]
  const ts=Number(item?.ts), price=Number(item?.last)
  if (!pairs.includes(id) || data?.code!=='0' || item?.instType!=='SPOT' || item.instId!==id ||
      !['number','string'].includes(typeof item.last) || !/^\d+(\.\d+)?$/.test(item.last) || !Number.isFinite(price) || price<=0 ||
      !['number','string'].includes(typeof item.ts) || !Number.isSafeInteger(ts) || ts<=0 || ts>received+10000 || ts<(previous?.ts??0)) return
  return {ts,received,price:price.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:8})}
}

export function tickStatus({quote,error},now) {
  if (quote && quote.ts>now+10000) return '时钟异常'
  if (quote && now-quote.ts>90000) return '已过期'
  return error ? quote ? '更新失败' : '暂时不可用' : quote ? '' : '连接中'
}

export async function refreshTick(id,state,controller) {
  state.next=Date.now()+period
  const timer=setTimeout(()=>controller.abort('timeout'),7000)
  const {signal}=controller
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
    const quote=readTick(id,await response.json(),Date.now(),state.quote)
    if (!quote || signal.aborted) throw Error()
    Object.assign(state,{quote,failures:0,error:''})
  } catch {
    // Hiding the tab or leaving the page is not an exchange outage.
    if (signal.aborted && signal.reason!=='timeout') return
    state.error=signal.aborted ? '请求超时' : failure
    state.failures=Math.min(state.failures+1,4)
    state.next=Date.now()+period*2**state.failures
  } finally { clearTimeout(timer) }
}
