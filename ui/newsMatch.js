// Only these short news queries collide with common words or names. Keep
// Chinese text adjacent to a ticker searchable without requiring whitespace.
const tokens={
  mstr:/(?:^|[^a-z0-9_])(?:mstr|microstrategy)(?![a-z0-9_])/i,
  defi:/(?:^|[^a-z0-9_])defi(?![a-z0-9_])/i,
  eth:/(?:^|[^a-z0-9_])(?:eth|ether|ethereum)(?![a-z0-9_])/i,
}
const special=word=>/^\$?(mstr|defi|eth)$/i.exec(word)?.[1].toLowerCase()
const wordChar=char=>!!char && /[a-z0-9_]/i.test(char)

// BEA's monthly release often spells out the name without the acronym.
const pceTitle=/\bpersonal\s+(?:income\s+and\s+outlays|consumption\s+expenditures)\b|个人收入与支出/i

export function newsMatch(text,term,prefix=false) {
  if (!term) return true
  // An alias is a text match, never a literal title prefix.
  const key=special(term)
  if (key && !prefix) return tokens[key].test(text)
  const value=text.toLowerCase(),query=term.toLowerCase()
  if (!prefix && query==='pce' && pceTitle.test(text)) return true
  if (prefix && !value.startsWith(query)) return false
  if (!key && !query.includes(' ')) return prefix || value.includes(query)
  // Only the first and last words can straddle a literal phrase boundary.
  const left=special(query.split(' ',1)[0])
  const right=special(query.slice(query.lastIndexOf(' ')+1))
  for (let i=value.indexOf(query);i>=0;i=value.indexOf(query,i+1)) {
    if ((!left || !wordChar(value[i-1])) && (!right || !wordChar(value[i+query.length]))) return true
    if (prefix) return false
  }
  return false
}
