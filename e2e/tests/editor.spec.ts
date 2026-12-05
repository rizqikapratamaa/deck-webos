import { HOME } from '../env.js';
import { apiHeaders, expect, openApp, test } from '../fixtures.js';

test('edits, saves with Ctrl+S and resolves a conflict', async ({ desktop: page, request }) => {
  const path = `${HOME}/editor-${Date.now()}.txt`;
  const q = `/api/fs/text?path=${encodeURIComponent(path)}`;
  await request.post('/api/fs/touch', { headers: apiHeaders(), data: { path } });
  const empty = await request.get(q, { headers: apiHeaders() });
  const put = await request.put(q, {
    headers: { ...apiHeaders(), 'if-match': empty.headers()['etag']! },
    data: { content: 'version one\n' },
  });
  expect(put.ok()).toBe(true);
  await openApp(page, 'Files', 'files');
  const files = page.locator('section[data-app="files"]').last();
  await files
    .getByRole('option', {
      name: new RegExp(`^${path.slice(HOME.length + 1).replace('.', '\\.')}`),
    })
    .dblclick();

  const editor = page.locator('section[data-app="editor"]');
  const content = editor.locator('.cm-content');
  await expect(content).toContainText('version one');
  await content.click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('line two');
  await page.keyboard.press('Control+s');
  await expect
    .poll(
      async () =>
        (
          await (
            await request.get(`/api/fs/text?path=${encodeURIComponent(path)}`, {
              headers: apiHeaders(),
            })
          ).json()
        ).content,
    )
    .toBe('version one\nline two');

  // Someone else changes the file; saving now must not silently overwrite it.
  const cur = await request.get(`/api/fs/text?path=${encodeURIComponent(path)}`, {
    headers: apiHeaders(),
  });
  await request.put(`/api/fs/text?path=${encodeURIComponent(path)}`, {
    headers: { ...apiHeaders(), 'if-match': cur.headers()['etag']! },
    data: { content: 'changed elsewhere\n' },
  });
  await page.keyboard.type('!');
  await page.keyboard.press('Control+s');
  const conflict = page.getByRole('dialog').filter({ hasText: /changed on the server|conflict/i });
  await expect(conflict).toBeVisible();
  await conflict.getByRole('button', { name: /Overwrite/ }).click();
  await expect
    .poll(
      async () =>
        (
          await (
            await request.get(`/api/fs/text?path=${encodeURIComponent(path)}`, {
              headers: apiHeaders(),
            })
          ).json()
        ).content,
    )
    .toBe('version one\nline two!');
});
