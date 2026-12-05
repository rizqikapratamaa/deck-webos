import { describe, expect, it } from 'vitest';
import { langFor } from './languages';

describe('langFor', () => {
  it('picks a language by extension, alias or file name', () => {
    expect(langFor('/srv/app/main.tsx')?.label).toBe('TSX');
    expect(langFor('/srv/app/config.YML')?.label).toBe('YAML');
    expect(langFor('/srv/app/Dockerfile')?.label).toBe('Dockerfile');
    expect(langFor('/home/me/.bashrc')?.label).toBe('Shell');
    expect(langFor('/etc/systemd/system/x.service')?.label).toBe('INI');
    expect(langFor('/etc/nginx/sites-available/default')?.label).toBe('Nginx');
  });

  it('returns null for plain text', () => {
    expect(langFor('/var/log/syslog')).toBeNull();
    expect(langFor('/srv/notes.txt')).toBeNull();
  });
});
