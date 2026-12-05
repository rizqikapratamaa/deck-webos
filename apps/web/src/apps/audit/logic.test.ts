import { describe, expect, it } from 'vitest';
import { auditQuery, EMPTY_FILTERS, pageCount } from './logic';

describe('auditQuery', () => {
  it('omits empty filters', () => {
    expect(auditQuery(EMPTY_FILTERS)).toBe('');
    expect(auditQuery({ ...EMPTY_FILTERS, action: '  ', q: ' ' })).toBe('');
  });

  it('includes trimmed filters and paging', () => {
    const s = auditQuery(
      { ...EMPTY_FILTERS, action: ' fs. ', result: 'fail', q: 'a b&c' },
      { page: 3, pageSize: 50 },
    );
    expect(Object.fromEntries(new URLSearchParams(s))).toEqual({
      action: 'fs.',
      result: 'fail',
      q: 'a b&c',
      page: '3',
      pageSize: '50',
    });
  });

  it('turns local days into inclusive ISO bounds', () => {
    const p = new URLSearchParams(
      auditQuery({ ...EMPTY_FILTERS, from: '2026-12-01', to: '2026-12-05' }),
    );
    expect(p.get('from')).toBe(new Date(2026, 11, 1, 0, 0, 0, 0).toISOString());
    expect(p.get('to')).toBe(new Date(2026, 11, 5, 23, 59, 59, 999).toISOString());
  });

  it('drops malformed dates', () => {
    expect(auditQuery({ ...EMPTY_FILTERS, from: '2026-13-45', to: 'yesterday' })).toBe('');
  });
});

describe('pageCount', () => {
  it('is at least one', () => {
    expect(pageCount(0, 50)).toBe(1);
    expect(pageCount(50, 50)).toBe(1);
    expect(pageCount(51, 50)).toBe(2);
  });
});
