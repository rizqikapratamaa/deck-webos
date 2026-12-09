import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../../src/config.js';
import { contentSecurityPolicy, permissionsPolicy } from '../../src/http/security.js';

const base = {
  NODE_ENV: 'production',
  ORIGIN: 'https://deck.test',
  SSH_USER: 'deck',
  SSH_HOST_KEY_SHA256: 'A'.repeat(43),
  ALLOWED_USERS: 'qika',
  TRUSTED_PROXY_CIDRS: '172.18.0.0/16',
};

describe('framed apps (ADR-0023)', () => {
  it('is off by default: no frame-src, clipboard stays Deck-only', () => {
    const cfg = loadConfig(base);
    expect(cfg.embeds).toEqual({});
    expect(contentSecurityPolicy(cfg)).not.toContain('frame-src');
    expect(permissionsPolicy(cfg)).toContain('clipboard-write=(self)');
  });

  it('allows framing exactly that origin and lends it the clipboard', () => {
    const cfg = loadConfig({ ...base, HERMES_URL: 'https://hermes.test/' });
    expect(cfg.embeds).toEqual({ hermes: 'https://hermes.test' });
    const csp = contentSecurityPolicy(cfg);
    expect(csp).toContain('frame-src https://hermes.test;');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(permissionsPolicy(cfg)).toContain('clipboard-read=(self "https://hermes.test")');
    expect(permissionsPolicy(cfg)).toContain('camera=()');
  });

  it('frames every configured app and lends each the clipboard', () => {
    const cfg = loadConfig({
      ...base,
      HERMES_URL: 'https://hermes.test',
      VSCODE_URL: 'https://code.test',
      OPENCODE_URL: 'https://opencode.test',
    });
    expect(contentSecurityPolicy(cfg)).toContain(
      'frame-src https://hermes.test https://code.test https://opencode.test;',
    );
    expect(permissionsPolicy(cfg)).toContain(
      'clipboard-write=(self "https://hermes.test" "https://code.test" "https://opencode.test")',
    );
  });

  it('names the variable that is wrong', () => {
    expect(() => loadConfig({ ...base, VSCODE_URL: 'https://code.test/x' })).toThrow('VSCODE_URL');
  });

  it.each([
    ['http://hermes.test', 'https'],
    ['https://hermes.test/app', 'bare origin'],
    ['https://u:p@hermes.test', 'bare origin'],
    ['https://deck.test', "Deck's own origin"],
    ['javascript:alert(1)', 'https'],
    ['not a url', 'not a URL'],
  ])('rejects %s', (HERMES_URL, msg) => {
    expect(() => loadConfig({ ...base, HERMES_URL })).toThrow(ConfigError);
    expect(() => loadConfig({ ...base, HERMES_URL })).toThrow(msg);
  });

  it('allows http only outside production', () => {
    const cfg = loadConfig({
      ...base,
      NODE_ENV: 'development',
      HERMES_URL: 'http://127.0.0.1:9120',
    });
    expect(cfg.embeds.hermes).toBe('http://127.0.0.1:9120');
  });
});
