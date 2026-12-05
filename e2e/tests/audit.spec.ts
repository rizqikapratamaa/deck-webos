import { expect, openApp, test } from '../fixtures.js';

test('audit log lists events, verifies the chain and filters', async ({ desktop: page }) => {
  const win = await openApp(page, 'Audit Log', 'audit');
  await expect(win.getByText('auth.login').first()).toBeVisible();
  await win.getByRole('button', { name: 'Verify chain' }).click();
  await expect(win.getByText('Hash chain intact')).toBeVisible();

  const filters = win.getByRole('form', { name: 'Filter events' });
  await filters.getByLabel('Action starts with').fill('auth.');
  await filters.getByLabel('Action starts with').press('Enter');
  await expect(win.getByText('auth.login').first()).toBeVisible();
});
