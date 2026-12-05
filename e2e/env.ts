/** Shared constants for the E2E run (local test values only). */
export const PORT = Number(process.env.DECK_E2E_PORT ?? 4173);
export const BASE_URL = `http://127.0.0.1:${PORT}`;
export const USER = 'qika';
export const PASSWORD = 'e2e-deck-password-123';
export const PID_FILE = new URL('../.deck-test/e2e-server.pid', import.meta.url);
export const HOME = '/home/deck';
