/**
 * Shared test fixture (ADR-0013, ADR-0015): every test fails on a CSP violation or on any
 * request to another origin. `desktop` opens the app with a clean window layout.
 */
import { test as base, expect, request, type Page } from '@playwright/test';
import { BASE_URL, PASSWORD, USER } from './env.js';

type Fixtures = { guard: void; desktop: Page };

export const test = base.extend<Fixtures>({
  // A fresh Deck session per test: sudo mode rotates the session token (ADR-0005), so a
  // shared storage state would go stale after any test that enters sudo mode.
  // eslint-disable-next-line no-empty-pattern -- Playwright requires a destructuring pattern
  storageState: async ({}, use) => {
    const api = await request.newContext({ baseURL: BASE_URL, extraHTTPHeaders: apiHeaders() });
    const res = await api.post('/api/auth/login', { data: { username: USER, password: PASSWORD } });
    expect(res.ok(), 'login').toBe(true);
    const state = await api.storageState();
    await api.dispose();
    await use(state);
  },
  guard: [
    async ({ page }, use) => {
      const problems: string[] = [];
      const origin = new URL(BASE_URL).origin;
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (e) => {
          console.error(`CSP-VIOLATION ${e.violatedDirective} ${e.blockedURI}`);
        });
      });
      page.on('console', (m) => {
        if (m.text().startsWith('CSP-VIOLATION')) problems.push(m.text());
        if (/Content Security Policy/i.test(m.text())) problems.push(`CSP: ${m.text()}`);
      });
      page.on('request', (r) => {
        const u = new URL(r.url());
        if (['data:', 'blob:', 'about:'].includes(u.protocol)) return;
        const o =
          u.protocol === 'ws:' || u.protocol === 'wss:'
            ? `http${u.protocol === 'wss:' ? 's' : ''}://${u.host}`
            : u.origin;
        if (o !== origin) problems.push(`off-origin request: ${r.url()}`);
      });
      await use();
      expect(problems, 'CSP violations or off-origin requests').toEqual([]);
    },
    { auto: true },
  ],
  desktop: async ({ page }, use) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('deck-e2e-init')) {
        localStorage.removeItem('deck.wm.v1');
        sessionStorage.setItem('deck-e2e-init', '1');
      }
    });
    await page.goto('/');
    await expect(page.getByRole('navigation', { name: 'Dock' })).toBeVisible();
    await use(page);
  },
});

export { expect };

/** Opens an app from the dock (Shift-click: always a new window) and returns its window. */
export async function openApp(page: Page, dockName: string, appId: string) {
  await page
    .getByRole('navigation', { name: 'Dock' })
    .getByRole('button', { name: new RegExp(`^${dockName}`) })
    .click({ modifiers: ['Shift'] });
  const win = page.locator(`section[data-app="${appId}"]`).last();
  await expect(win).toBeVisible();
  return win;
}

/** Completes the sudo prompt if it appears. */
export async function confirmSudo(page: Page) {
  const dlg = page.getByRole('dialog', { name: 'Confirm it is you' });
  await dlg.getByLabel('Deck password').fill(PASSWORD);
  await dlg.getByRole('button', { name: 'Enter sudo mode' }).click();
  await expect(dlg).toBeHidden();
}

/** Calls the Deck API with the test session (CSRF header and Origin included). */
export function apiHeaders() {
  return { 'x-deck': '1', origin: new URL(BASE_URL).origin };
}
