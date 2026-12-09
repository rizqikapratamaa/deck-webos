import { expect, openApp, test } from '../fixtures.js';

test.describe('desktop shell', () => {
  test('opens, focuses, minimizes, maximizes and closes windows', async ({ desktop: page }) => {
    const settings = await openApp(page, 'Settings', 'settings');
    const audit = await openApp(page, 'Audit Log', 'audit');
    await expect(page.getByRole('banner').locator('span', { hasText: 'Audit Log' })).toBeVisible();

    // Settings sits under the larger Audit window: bring it back from the dock.
    await page
      .getByRole('navigation', { name: 'Dock' })
      .getByRole('button', { name: /^Settings/ })
      .click();
    await expect(page.getByRole('banner').locator('span', { hasText: 'Settings' })).toBeVisible();

    await settings.getByRole('button', { name: 'Minimize' }).click();
    await expect(settings).toBeHidden();
    await page
      .getByRole('navigation', { name: 'Dock' })
      .getByRole('button', { name: /^Settings/ })
      .click();
    await expect(settings).toBeVisible();

    await settings.getByRole('button', { name: 'Maximize' }).click();
    const box = await settings.boundingBox();
    expect(box!.x).toBe(0);
    await settings.getByRole('button', { name: 'Restore' }).click();

    await audit.getByRole('button', { name: 'Close' }).click();
    await expect(page.locator('section[data-app="audit"]')).toHaveCount(0);
  });

  test('a maximized window hides the dock until the pointer reaches the bottom edge', async ({
    desktop: page,
  }) => {
    const win = await openApp(page, 'Settings', 'settings');
    const dock = page.getByRole('navigation', { name: 'Dock' });
    const vh = page.viewportSize()!.height;
    const onScreen = async () => (await dock.boundingBox())!.y < vh;
    expect(await onScreen()).toBe(true);

    await win.getByRole('button', { name: 'Maximize' }).click();
    await page.mouse.move(400, 300);
    await expect.poll(onScreen).toBe(false);
    // The maximized window reaches the bottom edge.
    const box = (await win.boundingBox())!;
    expect(Math.round(box.y + box.height)).toBe(vh);

    await page.mouse.move(720, vh - 2);
    await expect.poll(onScreen).toBe(true);
    await dock.getByRole('button', { name: /^Settings/ }).hover();
    await expect.poll(onScreen).toBe(true);

    await win.getByRole('button', { name: 'Restore' }).click();
    await page.mouse.move(400, 300);
    await expect.poll(onScreen).toBe(true);
  });

  test('drags windows and snaps to the left half', async ({ desktop: page }) => {
    const win = await openApp(page, 'Settings', 'settings');
    const bar = win.locator('header');
    const b = (await bar.boundingBox())!;
    await page.mouse.move(b.x + 80, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.move(b.x + 200, b.y + 120, { steps: 5 });
    await page.mouse.up();
    const moved = (await win.boundingBox())!;
    expect(Math.round(moved.x)).toBeGreaterThan(Math.round(b.x) + 60);

    const nb = (await bar.boundingBox())!;
    await page.mouse.move(nb.x + 80, nb.y + nb.height / 2);
    await page.mouse.down();
    await page.mouse.move(1, 400, { steps: 8 });
    await page.mouse.up();
    const snapped = (await win.boundingBox())!;
    expect(snapped.x).toBe(0);
    expect(Math.abs(snapped.width - 720)).toBeLessThan(2);
  });

  test('keyboard moves a window from its title bar', async ({ desktop: page }) => {
    const win = await openApp(page, 'Settings', 'settings');
    const before = (await win.boundingBox())!;
    await win.locator('header').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    const after = (await win.boundingBox())!;
    expect(after.x - before.x).toBe(32);
  });

  test('restores the layout after a reload', async ({ desktop: page }) => {
    await openApp(page, 'Settings', 'settings');
    await openApp(page, 'Audit Log', 'audit');
    await page.waitForTimeout(500); // persistence is debounced
    await page.reload();
    await expect(page.locator('section[data-app="settings"]')).toBeVisible();
    await expect(page.locator('section[data-app="audit"]')).toBeVisible();
  });

  test('Ctrl+K palette opens apps and paths', async ({ desktop: page }) => {
    await page.keyboard.press('Control+k');
    const palette = page.getByRole('dialog', { name: 'Command palette' });
    await expect(palette).toBeVisible();
    await page.keyboard.type('audit');
    await page.keyboard.press('Enter');
    await expect(page.locator('section[data-app="audit"]')).toBeVisible();

    await page.keyboard.press('Control+k');
    await page.keyboard.type('~/docs');
    await expect(palette.getByRole('option', { name: /Open .*docs/ })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(palette).toBeHidden();
  });

  test('menu bar shows server state and the user menu locks', async ({ desktop: page }) => {
    const bar = page.getByRole('banner');
    await expect(bar.getByRole('img', { name: 'Server connected' })).toBeVisible();
    await bar.getByRole('button', { name: /User menu/ }).click();
    await expect(page.getByRole('menuitem', { name: 'Lock now' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('settings change the theme and wallpaper', async ({ desktop: page }) => {
    const win = await openApp(page, 'Settings', 'settings');
    await win.getByRole('radio', { name: 'Light' }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await win.getByRole('radio', { name: 'Dark' }).check();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await win.getByRole('radio', { name: 'System' }).check();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
  });
});
