import { HOME } from '../env.js';
import { apiHeaders, confirmSudo, expect, openApp, test } from '../fixtures.js';

test('move to trash, restore, and delete forever with sudo', async ({ desktop: page, request }) => {
  const name = `trash-me-${Date.now()}.txt`;
  const made = await request.post('/api/fs/touch', {
    headers: apiHeaders(),
    data: { path: `${HOME}/${name}` },
  });
  expect(made.ok()).toBe(true);

  const win = await openApp(page, 'Files', 'files');
  const row = win.getByRole('option', { name: new RegExp(`^${name.replace('.', '\\.')}`) });
  await row.click();
  await page.keyboard.press('Delete');
  await expect(row).toHaveCount(0);

  await win
    .getByRole('navigation', { name: 'Places' })
    .getByRole('button', { name: /Trash/ })
    .click();
  const item = win.getByText(name).first();
  await expect(item).toBeVisible();
  await win
    .getByRole('button', { name: /Restore/ })
    .first()
    .click();
  await expect(page.getByText(new RegExp(`Restored ${name.replace('.', '\\.')}`))).toBeVisible();

  // Trash it again and delete it for good: needs sudo mode.
  const again = await request.delete('/api/fs/entry', {
    headers: apiHeaders(),
    data: { path: `${HOME}/${name}` },
  });
  expect(again.ok()).toBe(true);
  const places = win.getByRole('navigation', { name: 'Places' });
  await places.getByRole('button', { name: 'Home' }).click();
  await places.getByRole('button', { name: 'Trash' }).click();
  await win.getByRole('button', { name: `Delete ${name} forever` }).click();
  await page
    .getByRole('alertdialog', { name: 'Delete forever?' })
    .getByRole('button', { name: 'Delete forever' })
    .click();
  await confirmSudo(page);
  await expect(win.getByText(name)).toHaveCount(0);
});
