import { expect, openApp, test } from '../fixtures.js';

test('games: each game starts from the launcher and goes back', async ({ desktop: page }) => {
  const win = await openApp(page, 'Games', 'games');
  for (const [name, id] of [
    ['Snake', 'snake'],
    ['Sudoku', 'sudoku'],
    ['Bounce', 'bounce'],
    ['Blockfall', 'blockfall'],
  ] as const) {
    await win.getByRole('button', { name: `Play ${name}` }).click();
    await expect(win.getByTestId(`game-${id}`)).toBeVisible();
    await win.getByRole('button', { name: 'Back to games' }).click();
    await expect(win.getByRole('button', { name: `Play ${name}` })).toBeVisible();
  }
});
