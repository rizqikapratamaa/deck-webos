import { expect, openApp, test } from '../fixtures.js';

test('containers: list, stats and logs, names shown as text', async ({ desktop: page }) => {
  const win = await openApp(page, 'Containers', 'docker');
  const table = win.getByRole('table', { name: 'Containers' });
  await expect(win.getByRole('status')).toHaveText('2 running, 3 in total');
  await expect(table.getByRole('row', { name: /web-app/ })).toContainText('shop');
  await expect(table.getByRole('row', { name: /web-app/ })).toContainText('1.25%');
  // A hostile name stays text: no markup, no command.
  await expect(
    table.getByRole('button', { name: 'Logs of $(touch /tmp/pwned) <b>odd</b>' }),
  ).toBeVisible();
  expect(await table.locator('b').count()).toBe(0);

  await win.getByLabel('Running only').check();
  await expect(table.getByRole('row')).toHaveCount(3); // header + two running

  await table.getByRole('button', { name: 'Logs of web-app' }).click();
  const logs = win.getByLabel('Logs of web-app');
  await expect(logs).toContainText('GET /item/500 200');
  await expect(logs).toContainText('warn: slow request');
  await expect(logs).not.toContainText('[31m');
  await win.getByLabel('Lines').selectOption('100');
  await expect(logs).not.toContainText('GET /item/500 200');
  await expect(logs).toContainText('GET /item/100 200');

  await win.getByRole('button', { name: 'Back to containers' }).click();
  await expect(table).toBeVisible();
});
