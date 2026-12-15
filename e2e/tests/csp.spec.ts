import { HOME } from '../env.js';
import { expect, openApp, test } from '../fixtures.js';

test('security headers are set on the app shell', async ({ request }) => {
  const res = await request.get('/');
  const h = res.headers();
  expect(h['content-security-policy']).toContain("default-src 'self'");
  expect(h['content-security-policy']).toContain("script-src 'self'");
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['x-content-type-options']).toBe('nosniff');
  expect(h['referrer-policy']).toBe('no-referrer');
  expect(h['cross-origin-opener-policy']).toBe('same-origin');
});

test('every app loads with no CSP violation and no other origin', async ({ desktop: page }) => {
  for (const [dock, id] of [
    ['Files', 'files'],
    ['System Monitor', 'monitor'],
    ['Audit Log', 'audit'],
    ['Settings', 'settings'],
    ['Cleanup', 'cleanup'],
    ['Second Screen', 'screen'],
  ] as const) {
    await openApp(page, dock, id);
  }
  await page.waitForTimeout(1500);
  // The guard fixture asserts on teardown.
});

test('no service worker is registered', async ({ desktop: page }) => {
  expect(
    await page.evaluate(
      async () => (await navigator.serviceWorker?.getRegistrations())?.length ?? 0,
    ),
  ).toBe(0);
});

test('user files are served sandboxed: SVG and HTML polyglots cannot run script', async ({
  desktop: page,
  request,
}) => {
  for (const name of ['vector.svg', 'not-really.png']) {
    const res = await request.get(
      `/api/fs/raw?path=${encodeURIComponent(`${HOME}/Pictures/${name}`)}`,
      {
        headers: { 'x-deck': '1' },
      },
    );
    expect(res.status()).toBe(200);
    expect(res.headers()['content-security-policy']).toContain('sandbox');
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
    // The HTML polyglot fails the PNG magic check, so it is never served inline.
    if (name === 'not-really.png')
      expect(res.headers()['content-disposition']).toMatch(/^attachment/);
  }
  let dialogs = 0;
  page.on('dialog', (d) => {
    dialogs++;
    void d.dismiss();
  });
  await page.goto(`/api/fs/raw?path=${encodeURIComponent(`${HOME}/Pictures/vector.svg`)}`);
  await page.waitForTimeout(500);
  expect(dialogs).toBe(0);
});
