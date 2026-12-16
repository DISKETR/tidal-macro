import {reviewArchive} from '../lib/news.js'

// Reading-time errata are based solely on this issue's own headlines. Pass
// the original issue (not this derived view) to all fingerprint functions.
export function reportText(original) {
  const report=reviewArchive(original,[])
  const corrections=[]
  report.sections.forEach((s,i)=>s.rows.forEach((row,j)=>{
    const old=original.sections[i].rows[j]
    if (row.title!==old.title || row.body!==old.body || row.check!==old.check)
      corrections.push({section:s.title,number:j+1,old})
  }))
  return {report,corrections}
}
