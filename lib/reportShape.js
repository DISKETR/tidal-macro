const object=value=>value!==null && typeof value==='object'
const optionalText=(row,key)=>!Object.hasOwn(row,key) || typeof row[key]==='string'
const metricText=['key','date','source','frequency','delay']

// The dated reader and Markdown exporter consume these fields as text.
// Keep omissions and already-filtered legacy entries readable; validation
// must neither rewrite the archive nor require unused metadata.
export function readableReportShape(issue) {
  if (!object(issue) || Array.isArray(issue) ||
      !optionalText(issue,'mode') || !optionalText(issue,'note') ||
      !Array.isArray(issue.sections) || issue.sections.length!==7) return false

  for (const section of issue.sections) {
    if (!object(section) || Array.isArray(section) ||
        typeof section.title!=='string' || !section.title.trim() ||
        !optionalText(section,'hint') || !Array.isArray(section.rows)) return false
    for (const row of section.rows) {
      if (object(row) && !optionalText(row,'kind')) return false
    }
  }

  if (Array.isArray(issue.metrics)) {
    for (const metric of issue.metrics) {
      if (object(metric) && !metricText.every(key=>optionalText(metric,key))) return false
    }
  }
  return true
}
