import assert from 'node:assert/strict'

// WebKit on macOS may require Option+Tab to include links and buttons. Choose once
// outside the application so a missed target in the real page always fails.
export async function traversalKey(browser,options,type) {
  assert(['link','button'].includes(type))
  const probe=await browser.newPage(options)
  try {
    const controls=type==='link'
      ? '<a id="target" href="#">Link</a><details><summary id="end">End</summary></details>'
      : '<button id="target">Write</button><button id="end">Next</button>'
    await probe.setContent('<!doctype html><button id="start">Start</button>'+controls)
    const onTarget=()=>probe.evaluate(()=>document.activeElement===document.getElementById('target'))
    for(const key of ['Tab','Alt+Tab']) {
      await probe.locator('#start').focus()
      await probe.keyboard.press(key)
      if(!await onTarget())continue
      await probe.locator('#end').focus()
      await probe.keyboard.press('Shift+'+key)
      if(await onTarget()) {
        console.log(browser.browserType().name(),options.viewport.width+'px',type,'traversal · '+key+' / Shift+'+key)
        return key
      }
    }
    assert.fail('Neither Tab nor Alt+Tab traverses a native '+type+' in both directions')
  } finally {await probe.close()}
}
