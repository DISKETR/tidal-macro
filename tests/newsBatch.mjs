import assert from 'node:assert/strict'

// History cases can be several batches down the mobile feed. Exercise the
// real control, without changing the visit's search, filters or sort order.
export async function openNewsRow(page,row,activate) {
  const rows=page.locator('.feed .newsline')
  const more=page.locator('.feed [data-more-news]')
  await rows.first().waitFor()
  for (let pass=0;pass<64 && !await row.count() && await more.count();pass++) {
    const before=await rows.count()
    await activate(more)
    await rows.nth(before).waitFor()
  }
  assert(await row.count(), 'article must be reachable through the current feed')
  await activate(row)
}
