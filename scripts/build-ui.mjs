import {build} from 'esbuild'
import {publicStudy} from './study-cases.mjs'
import {readFile, writeFile} from 'node:fs/promises'
import assert from 'node:assert/strict'

// Preserve the existing inline fonts, React/ECharts runtime, embedded snapshots
// and licenses. Pages and the offline HTML both work without installing tooling.
const path = new URL('../public/index.html',import.meta.url)
const source = await readFile(path,'utf8')
// Use only the bytes that passed validation, even if the file changes mid-build.
const study=publicStudy(await readFile(new URL('../content/study-cases.json',import.meta.url),'utf8'))
const {publicDisplaySettings,buildPublicDisplayBridge}=await import('./public-display-build.mjs')
const settings=await publicDisplaySettings()
const bridge64=await buildPublicDisplayBridge(settings,{check:process.argv.includes('--check')})
const publicDisplay=bridge64?Object.freeze({...settings,bridge64}):settings
let html = source
for (const [name, entry] of [['UI','ui/index.jsx'], ['CSS','ui/styles.css']]) {
  const options = name==='UI' ? {format:'iife',globalName:'TidalUI',
    define:{__TIDAL_PUBLIC_STUDY__:JSON.stringify(study),__TIDAL_PUBLIC_DISPLAY__:JSON.stringify(publicDisplay)}} : {}
  const output = await build({entryPoints:[entry], write:false, minify:true,
    bundle:true, target:'es2022', charset:'utf8', ...options})
  const start = '/* TIDAL_'+name+'_START */'
  const end = '/* TIDAL_'+name+'_END */'
  assert.equal(html.split(start).length,2)
  assert.equal(html.split(end).length,2)
  const left = html.indexOf(start)+start.length, right = html.indexOf(end)
  assert(left<=right)
  html = html.slice(0,left)+'\n'+output.outputFiles[0].text+html.slice(right)
}
// The two admitted archive objects are parsed only on their exact report routes.
const {buildReportArchive}=await import('./report-archive.mjs')
const archiveStart='<!-- TIDAL_REPORT_ARCHIVE_START -->'
const archiveEnd='<!-- TIDAL_REPORT_ARCHIVE_END -->'
assert.equal(html.split(archiveStart).length,2)
assert.equal(html.split(archiveEnd).length,2)
const archiveLeft=html.indexOf(archiveStart)+archiveStart.length
const archiveRight=html.indexOf(archiveEnd)
assert(archiveLeft<=archiveRight && archiveRight<html.indexOf('/* TIDAL_UI_START */'))
html=html.slice(0,archiveLeft)+'\n'+await buildReportArchive()+'\n'+html.slice(archiveRight)

if (process.argv.includes('--check')) {
  assert(html===source,'Inline dashboard is out of date. Run npm run build:ui.')
} else if (html!==source) {
  await writeFile(path,html)
}
