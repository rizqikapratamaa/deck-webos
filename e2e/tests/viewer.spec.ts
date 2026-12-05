import { expect, openApp, test } from '../fixtures.js';

test('image viewer shows images, steps through the folder and handles HEIC', async ({
  desktop: page,
}) => {
  const files = await openApp(page, 'Files', 'files');
  await files.getByRole('option', { name: /^Pictures/ }).dblclick();
  await files.getByRole('option', { name: /^landscape\.jpg/ }).dblclick();
  const viewer = page.locator('section[data-app="viewer"]');
  const img = viewer.locator('img[src*="landscape.jpg"]').first();
  await expect(img).toBeVisible();
  expect(await img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1600);

  await img.click();
  await page.keyboard.press('ArrowRight');
  await expect(viewer.locator('h2')).not.toHaveText('landscape.jpg');

  await page
    .getByRole('navigation', { name: 'Dock' })
    .getByRole('button', { name: /^Files/ })
    .click();
  await files.getByRole('option', { name: /^phone\.heic/ }).dblclick();
  await expect(viewer.getByText(/Preview not available/)).toBeVisible();
});
