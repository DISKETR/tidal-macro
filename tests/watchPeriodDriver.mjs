// Navigation-only adapter for the old test coverage, not logic in the app.
const routeNames={'1D':'分时','1W':'5分','5Y':'周K',ALL:'月K',
  '1M':'1天','3M':'1天','6M':'1天',YTD:'1天','1Y':'1天'}
export const actualWindowNames={'1D':'单个交易日','1W':'近 7 天','1M':'近 31 天','3M':'近 93 天','6M':'近 186 天',
  YTD:'年初至今','1Y':'近 366 天','5Y':'近 1827 天',ALL:'2016 年起可用记录'}
const scope=page=>page.getByRole('region',{name:'美股图表周期'})
export async function nativePeriodControl(page,range,act=el=>el.click()){
 const name=routeNames[range]
 if(!name)throw Error('Unexpected source range: '+range)
 const root=scope(page), primary=root.getByRole('group',{name:'采样粒度',exact:true})
 if(['1W','5Y','ALL'].includes(range)){
   const more=primary.getByRole('button',{name:'更多▾',exact:true})
   if((await more.getAttribute('aria-expanded'))!=='true')await act(more)
   return root.getByRole('group',{name:'更多采样粒度',exact:true}).getByRole('button',{name,exact:true})
 }
 return primary.getByRole('button',{name,exact:true})
}
export async function chooseStockPeriod(page,range,act=el=>el.click()){
 const button=await nativePeriodControl(page,range,act)
 if((await button.getAttribute('aria-pressed'))!=='true')await act(button)
 else if(['1W','5Y','ALL'].includes(range))await act(button)
 const window=scope(page).getByRole('combobox',{name:'回看范围'})
 if((await window.inputValue())!==range)await window.selectOption(range)
}
export async function actualCandleMode(page,act=el=>el.click()){
 const toggle=page.getByRole('button',{name:'切换为K线',exact:true})
 if(await toggle.isVisible())await act(toggle)
}
