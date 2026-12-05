import { expect, openApp, test } from '../fixtures.js';

test('system monitor streams live frames', async ({ desktop: page }) => {
  const win = await openApp(page, 'System Monitor', 'monitor');
  await expect(win.getByText('Live')).toBeVisible();
  await expect(win.getByRole('table').first()).toBeVisible();
  await expect(win.getByText(/sshd|tmux|bash/).first()).toBeVisible();
});
