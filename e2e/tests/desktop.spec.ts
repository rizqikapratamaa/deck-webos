import { HOME } from '../env.js';
import { apiHeaders, expect, test } from '../fixtures.js';

test('desktop shows ~/Desktop: open, create and trash from the icons', async ({
  desktop: page,
  request,
}) => {
  const dir = `${HOME}/Desktop`;
  const note = `note-${Date.now()}.txt`;
  // 409 when an earlier attempt already made it.
  await request.post('/api/fs/mkdir', { headers: apiHeaders(), data: { path: dir } });
  const made = await request.post('/api/fs/touch', {
    headers: apiHeaders(),
    data: { path: `${dir}/${note}` },
  });
  expect(made.ok()).toBe(true);

  await page.reload();
  const icons = page.getByRole('listbox', { name: 'Desktop' });
  const noteIcon = icons.getByRole('option', { name: note });
  await expect(noteIcon).toBeVisible();

  // New folder from the wallpaper's context menu.
  const folder = `stuff-${Date.now()}`;
  await icons.locator('..').click({ button: 'right', position: { x: 600, y: 300 } });
  await page.getByRole('menuitem', { name: 'New Folder' }).click();
  const dialog = page.getByRole('dialog', { name: 'New folder' });
  await dialog.getByLabel('Name').fill(folder);
  await dialog.getByRole('button', { name: 'Create' }).click();
  await expect(icons.getByRole('option', { name: folder })).toBeVisible();

  // Double-click opens the right app; Delete moves to the Trash.
  await noteIcon.dblclick();
  await expect(page.locator('section[data-app="editor"]')).toBeVisible();
  // The editor window may cover the icon: use the keyboard.
  await noteIcon.focus();
  await page.keyboard.press('Delete');
  await expect(noteIcon).toHaveCount(0);
});
