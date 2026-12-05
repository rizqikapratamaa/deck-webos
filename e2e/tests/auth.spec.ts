import { expect, test } from '../fixtures.js';
import { PASSWORD, USER } from '../env.js';

// Own session: locking must not sign out the shared storage state of other tests.
test.use({ storageState: { cookies: [], origins: [] } });

test('@all lock screen: wrong password is refused, right password unlocks, Lock now locks', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Deck is locked' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Dock' })).toHaveCount(0);

  await page.getByLabel('Username').fill(USER);
  await page.getByLabel('Deck password').fill('not-the-password');
  await page.getByRole('button', { name: /unlock|sign in/i }).click();
  await expect(page.getByRole('alert')).toBeVisible();

  await page.getByLabel('Deck password').fill(PASSWORD);
  await page.getByRole('button', { name: /unlock|sign in/i }).click();
  await expect(page.getByRole('navigation', { name: 'Dock' })).toBeVisible();

  const cookies = await page.context().cookies();
  const sid = cookies.find((c) => c.name === 'deck_sid');
  expect(sid?.httpOnly).toBe(true);
  expect(sid?.sameSite).toBe('Strict');

  await page
    .getByRole('banner')
    .getByRole('button', { name: /User menu/ })
    .click();
  await page.getByRole('menuitem', { name: 'Lock now' }).click();
  await expect(page.getByRole('heading', { name: 'Deck is locked' })).toBeVisible();
  expect(
    (
      await page.request.get('/api/fs/list?path=/home/deck', { headers: { 'x-deck': '1' } })
    ).status(),
  ).toBe(401);
});
