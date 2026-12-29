// The same scenario list is permanently visible on desktop and disclosed on narrow screens.
export async function showGraphTopics(root,act) {
  const toggle=root.locator('.graphPicker[aria-expanded="false"]')
  if (await toggle.isVisible()) await act(toggle)
  await root.locator('.pills button').first().waitFor()
}
