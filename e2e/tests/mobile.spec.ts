import { confirmSudo, expect, test } from '../fixtures.js';

test('@mobile single full-screen window, bottom dock, app switcher and 44 px targets', async ({
  desktop: page,
}) => {
  const vw = page.viewportSize()!;
  const dock = page.getByRole('navigation', { name: 'Dock' });
  const dockBox = (await dock.boundingBox())!;
  expect(dockBox.y + dockBox.height).toBeGreaterThan(vw.height - 4);

  await dock.getByRole('button', { name: /^Settings/ }).click();
  const settings = page.locator('section[data-app="settings"]');
  const box = (await settings.boundingBox())!;
  expect(box.x).toBe(0);
  expect(Math.round(box.width)).toBe(vw.width);

  await dock.getByRole('button', { name: /^Audit Log/ }).click();
  await expect(settings).toBeHidden();

  await dock.getByRole('button', { name: 'Switch windows' }).click();
  const switcher = page.getByRole('dialog', { name: 'Open windows' });
  await switcher.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(settings).toBeVisible();

  for (const b of await dock.getByRole('button').all()) {
    const r = (await b.boundingBox())!;
    expect(r.width).toBeGreaterThanOrEqual(44);
    expect(r.height).toBeGreaterThanOrEqual(44);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});

test('@mobile manifest and apple meta tags are present', async ({ page, request }) => {
  await page.goto('/');
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await expect(page.locator('meta[name="apple-mobile-web-app-capable"]')).toHaveAttribute(
    'content',
    'yes',
  );
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.display_override).toContain('standalone');
  expect(manifest.icons.some((i: { purpose: string }) => i.purpose === 'maskable')).toBe(true);
});

test('@mobile terminal shows the key bar with 44 px keys above the dock', async ({
  desktop: page,
}) => {
  await page
    .getByRole('navigation', { name: 'Dock' })
    .getByRole('button', { name: /^Terminal/ })
    .click();
  await confirmSudo(page);
  const bar = page.getByRole('toolbar', { name: 'Terminal keys' });
  await expect(bar).toBeVisible();
  const keys = await bar.getByRole('button').all();
  expect(keys.length).toBeGreaterThanOrEqual(10);
  for (const k of keys) {
    const r = (await k.boundingBox())!;
    expect(r.height).toBeGreaterThanOrEqual(44);
    expect(r.width).toBeGreaterThanOrEqual(44);
  }
});
