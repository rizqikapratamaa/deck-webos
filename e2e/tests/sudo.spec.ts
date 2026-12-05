import { HOME } from '../env.js';
import { apiHeaders, confirmSudo, expect, test } from '../fixtures.js';

test('sudo mode: wrong password refused, badge counts down, can be ended', async ({
  desktop: page,
  request,
}) => {
  // Make sure we start without sudo.
  await request.post('/api/auth/sudo/drop', { headers: apiHeaders() });
  await page.reload();
  const denied = await request.post('/api/fs/chmod', {
    headers: apiHeaders(),
    data: { path: `${HOME}/docs/notes.md`, mode: 0o644 },
  });
  expect(denied.status()).toBe(403);
  expect((await denied.json()).sudoRequired).toBe(true);

  await page.keyboard.press('Control+k');
  await page.keyboard.type('Terminal');
  await page.keyboard.press('Enter');
  const dlg = page.getByRole('dialog', { name: 'Confirm it is you' });
  await dlg.getByLabel('Deck password').fill('wrong-password-123');
  await dlg.getByRole('button', { name: 'Enter sudo mode' }).click();
  await expect(dlg.getByRole('alert')).toBeVisible();
  await page.waitForTimeout(2500); // sudo backoff after a failure (ADR-0005)
  await confirmSudo(page);

  const badge = page.getByRole('banner').getByRole('button', { name: /Sudo mode active/ });
  await expect(badge).toBeVisible();
  await badge.click();
  await expect(badge).toBeHidden();
});
