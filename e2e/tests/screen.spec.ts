import { expect, openApp, test } from '../fixtures.js';

// Second Screen (ADR-0025): a real WebRTC stream from one tab to another. The shared screen
// is a canvas, because headless Chromium has no screen picker.
test('a shared screen plays on another tab, and stops when sharing stops', async ({
  desktop: page,
}) => {
  await page.evaluate(() => {
    navigator.mediaDevices.getDisplayMedia = async () => {
      const c = document.createElement('canvas');
      c.width = 320;
      c.height = 200;
      const ctx = c.getContext('2d')!;
      let n = 0;
      setInterval(() => {
        ctx.fillStyle = `hsl(${(n += 10) % 360} 80% 50%)`;
        ctx.fillRect(0, 0, c.width, c.height);
      }, 50);
      return c.captureStream(15);
    };
  });

  const viewer = await page.context().newPage();
  await viewer.goto('/');
  const watch = await openApp(viewer, 'Second Screen', 'screen');
  await watch.getByRole('button', { name: 'Watch' }).click();
  await expect(watch.getByRole('status')).toContainText('Nobody is sharing');

  const share = await openApp(page, 'Second Screen', 'screen');
  await share.getByRole('button', { name: 'Share…' }).click();
  await expect(share.getByText('1 device is watching.')).toBeVisible();

  const video = watch.getByLabel('Shared screen');
  await expect
    .poll(() => video.evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 15_000 })
    .toBe(320);

  await share.getByRole('button', { name: 'Stop sharing' }).click();
  await expect(watch.getByRole('status')).toContainText('Nobody is sharing');
  await viewer.close();
});
