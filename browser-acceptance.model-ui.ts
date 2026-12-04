import type { Page } from 'playwright';

/** Follow the player-visible entrance; return true when this call opened the tools. */
export async function openSceneSettings(page: Page): Promise<boolean> {
  if (await page.locator('#scene-settings').isVisible()) return false;
  await page.getByRole('button', { name: '场景设置', exact: true }).click();
  return true;
}

/** Open the same advanced setting that players use for the local command lane. */
export async function selectCommandLane(page: Page, value: 'codex' | 'local') {
  const openedTools = await openSceneSettings(page);
  const advanced = page.locator('#model-settings');
  const toggle = advanced.locator('summary');
  const wasOpen = await advanced.evaluate((element: HTMLDetailsElement) => element.open);
  if (!wasOpen) await toggle.click();
  await advanced.getByLabel('指令处理').selectOption(value);
  if (!wasOpen) await toggle.click();
  if (openedTools) await page.getByRole('button', { name: '场景设置', exact: true }).click();
}
