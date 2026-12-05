import { confirmSudo, expect, openApp, test } from '../fixtures.js';

test('terminal needs sudo, runs commands and survives a reload (tmux)', async ({
  desktop: page,
}) => {
  const win = await openApp(page, 'Terminal', 'terminal');
  await confirmSudo(page);
  await expect(win.locator('.xterm')).toBeVisible();
  await win.locator('.xterm').click();
  await page.keyboard.type('echo deck-$((40+2))\n');
  // The WebGL renderer draws to a canvas, so find the output through the find bar.
  const found = async (w: typeof win) => {
    await w.locator('.xterm').click();
    await page.keyboard.press('Control+Shift+F');
    await w.getByRole('textbox', { name: 'Find in terminal' }).fill('deck-42');
    await expect(w.getByText(/^1\s*\/\s*1$|1 of 1/)).toBeVisible();
    await w.getByRole('button', { name: 'Close find' }).click();
  };
  await page.waitForTimeout(500);
  await found(win);

  await page.reload();
  const again = page.locator('section[data-app="terminal"]').last();
  await expect(again.locator('.xterm')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  await found(again);
});
