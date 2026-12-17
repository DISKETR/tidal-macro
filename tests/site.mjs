import {cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
import samples from './headlines.json' with {type:'json'}

export const now = Date.parse('2026-12-15T04:35:00Z')
export const stories = samples.slice(0,5).map(([title], i) => ({
  source:'CoinDesk', url:'https://example.org/news/'+i+'?source=test#headline', title, raw:title,
  iso:new Date(now-(i+1)*3600000).toISOString(),
  topic:i===0 ? 'oi' : 'btc', score:i===0 ? 4 : 3 // old producer
}))

// Exercise the Pages import/report/validation entry points entirely in a
// temporary project. Never overwrite tracked snapshots or use model credentials.
export function site(snapshot,feed=stories) {
  const root = mkdtempSync(join(tmpdir(),'tidal-review-'))
  const path = name => join(root,'public/store',name+'.json')
  const read = name => JSON.parse(readFileSync(path(name)))
  const cleanup = () => rmSync(root,{recursive:true,force:true})
  try {
    for (const dir of ['package.json','public','lib','scripts','content','ui']) {
      cpSync(dir,join(root,dir),{recursive:true})
    }
    if (snapshot) {
      if (!/^[a-f0-9]{40}$/.test(snapshot)) throw Error('Use a full Mac snapshot commit SHA')
      for (const name of ['market','news','calendar']) {
        writeFileSync(path(name),execFileSync('git',['show',snapshot+':'+name+'.json'],{maxBuffer:16000000}))
      }
    } else {
      writeFileSync(path('news'), JSON.stringify({...read('news'),items:feed,checked:new Date(now).toISOString()}))
    }
    const clock = snapshot ? Math.max(Date.parse(read('market').asOf),Date.parse(read('news').checked)) + 1000 : now
    const run = script => {
      execFileSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',
        'Date.now=()=>'+clock+'; await import("./scripts/'+script+'.mjs")','--','--force'],
        {cwd:root,env:{TZ:'UTC'}})
    }
    run('report')
    run('version')
    return {root, read, clock, cleanup}
  } catch(error) {
    cleanup()
    throw error
  }
}
