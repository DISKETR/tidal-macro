// A regular-hours fixture may have no extended-hours archive. Only the
// matching detail page may request its own anonymous files.
export async function sessionRequest(route,current,previous=[]){
  const r=route.request()
  const match=/^https:\/\/raw\.githubusercontent\.com\/DISKETR\/tidal-macro\/public-sessions-v1\/([A-Z.]+?)(\.previous)?\.json\?v=\d+$/.exec(r.url())
  if(!match||r.method()!=='GET'||r.postData()!==null)return false
  const [,symbol,past]=match
  if(!(past?previous:current).includes(symbol)||
    r.frame().url()!=='https://disketr.github.io/tidal-macro/#market-stock?symbol='+symbol)return false
  const h=await r.allHeaders()
  return !h.authorization&&!h.cookie&&!h.referer
}

export async function chooseRegular(page,mobile){
  const press=el=>mobile?el.tap():el.click()
  await press(page.locator('button[data-chart-menu]'))
  await press(page.locator('[data-session="regular"]:visible'))
  await page.locator('[data-active-session="regular"][data-session-state="idle"]').waitFor()
}
