import { HOME } from '../env.js';
import { apiHeaders, expect, openApp, test } from '../fixtures.js';

test.describe('files', () => {
  test('browses, opens by type and stays inside the roots', async ({ desktop: page }) => {
    const win = await openApp(page, 'Files', 'files');
    const list = win.getByRole('listbox');
    await expect(list.getByRole('option', { name: /^docs/ })).toBeVisible();
    await expect(list.getByRole('option', { name: /^ünï cødé/ })).toBeVisible();
    await list.getByRole('option', { name: /^docs/ }).dblclick();
    await expect(list.getByRole('option', { name: /^readme\.txt/ })).toBeVisible();
    await list.getByRole('option', { name: /^readme\.txt/ }).dblclick();
    const editor = page.locator('section[data-app="editor"]');
    await expect(editor.getByText('hello from the fake host')).toBeVisible();

    // A path outside the roots is refused, not listed. (The editor now covers Files.)
    await page
      .getByRole('navigation', { name: 'Dock' })
      .getByRole('button', { name: /^Files/ })
      .click();
    await win.getByRole('button', { name: 'Type a path' }).click();
    await win.getByRole('textbox', { name: 'Path' }).fill('/etc');
    await win.getByRole('textbox', { name: 'Path' }).press('Enter');
    await expect(win.getByRole('option', { name: /^passwd/ })).toHaveCount(0);
    await expect(win.getByText(/not allowed|outside|forbidden/i).first()).toBeVisible();
  });

  test('symlink escapes are refused by the API', async ({ request }) => {
    for (const p of [
      `${HOME}/escape`,
      `${HOME}/escape-file`,
      `${HOME}/docs/relative-escape`,
      `${HOME}/../../etc/passwd`,
    ]) {
      const res = await request.get(`/api/fs/raw?path=${encodeURIComponent(p)}`, {
        headers: apiHeaders(),
      });
      expect(res.status(), p).toBe(403);
    }
  });

  test('creates a folder and uploads a file into it', async ({ desktop: page, request }) => {
    const name = `e2e-${Date.now()}`;
    const win = await openApp(page, 'Files', 'files');
    await win.getByRole('button', { name: 'New folder' }).click();
    const dlg = page.getByRole('dialog', { name: /new folder/i });
    await dlg.getByRole('textbox').fill(name);
    await dlg.getByRole('textbox').press('Enter');
    const folder = win.getByRole('option', { name: new RegExp(`^${name}`) });
    await expect(folder).toBeVisible();
    await folder.dblclick();

    await win.locator('input[type="file"]').setInputFiles({
      name: 'upload.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('uploaded by e2e\n'),
    });
    await expect(win.getByRole('option', { name: /^upload\.txt/ })).toBeVisible();
    const res = await request.get(
      `/api/fs/text?path=${encodeURIComponent(`${HOME}/${name}/upload.txt`)}`,
      {
        headers: apiHeaders(),
      },
    );
    expect((await res.json()).content).toBe('uploaded by e2e\n');
  });
});
