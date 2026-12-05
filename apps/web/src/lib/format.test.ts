import { describe, expect, it } from 'vitest';
import { formatBytes, formatClock, modeString } from './format';

describe('format', () => {
  it('formats bytes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.5 KiB');
    expect(formatBytes(2 * 1024 ** 3)).toBe('2.0 GiB');
    expect(formatBytes(null)).toBe('—');
  });
  it('formats clocks', () => {
    expect(formatClock(125)).toBe('2:05');
    expect(formatClock(3725)).toBe('1:02:05');
  });
  it('formats modes', () => {
    expect(modeString(0o755)).toBe('rwxr-xr-x');
    expect(modeString(0o644)).toBe('rw-r--r--');
    expect(modeString(0o4755)).toBe('rwsr-xr-x');
    expect(modeString(0o1777)).toBe('rwxrwxrwt');
  });
});
