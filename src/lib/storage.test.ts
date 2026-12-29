import { categorise, DEFAULT_RULES, INCOME_OTHER_ID, UNCATEGORISED_ID } from './categories';
import { createSampleData } from './sample';
import {
  BACKUP_KEY,
  emptyData,
  loadBackups,
  loadData,
  parseData,
  saveData,
  STORAGE_KEY,
} from './storage';

describe('storage', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips data through localStorage', () => {
    const data = createSampleData(new Date(2026, 5, 15));
    saveData(data);
    expect(loadData()).toEqual({ data });
  });

  it('starts empty without a backup when nothing is stored', () => {
    expect(loadData()).toEqual({ data: emptyData() });
    expect(localStorage.length).toBe(0);
  });

  it.each([
    ['corrupt data', '{not json'],
    ['an unknown version', JSON.stringify({ ...emptyData(), version: 2 })],
  ])('backs up %s before anything is saved', (_, raw) => {
    localStorage.setItem(STORAGE_KEY, raw);
    const expected = { data: emptyData(), unreadable: { raw, backedUp: true } };
    expect(loadData()).toEqual(expected);
    expect(loadData()).toEqual(expected);
    expect(localStorage.getItem(BACKUP_KEY)).toBe(raw);
    expect(loadBackups()).toEqual([raw]);
  });

  it('keeps an earlier, different backup', () => {
    localStorage.setItem(BACKUP_KEY, 'older');
    localStorage.setItem(STORAGE_KEY, 'newer');
    loadData();
    expect(loadBackups()).toEqual(['older', 'newer']);
  });

  it('reports a failed backup', () => {
    const storage = {
      getItem: (key: string) => (key === STORAGE_KEY ? 'broken' : null),
      setItem: () => {
        throw new DOMException('full', 'QuotaExceededError');
      },
    };
    expect(loadData(storage).unreadable).toEqual({ raw: 'broken', backedUp: false });
  });

  const transaction = { id: '1', date: '2026-03-02', description: 'x', amount: -1 };

  it.each([
    ['an empty row', { transactions: [null] }],
    ['a missing date', { transactions: [{ ...transaction, date: undefined }] }],
    ['an unreadable date', { transactions: [{ ...transaction, date: '02.03.2026' }] }],
    ['a missing description', { transactions: [{ ...transaction, description: undefined }] }],
    ['a text amount', { transactions: [{ ...transaction, amount: '1' }] }],
    ['an object as category id', { transactions: [{ ...transaction, categoryId: {} }] }],
    ['an empty category', { categories: [null] }],
    ['a budget without limit', { budgets: [{ categoryId: 'dining' }] }],
    ['a rule without keyword', { rules: [{ categoryId: 'dining' }] }],
  ])('rejects %s and backs stored data up', (_, patch) => {
    const raw = JSON.stringify({ ...emptyData(), ...patch });
    expect(() => parseData(raw)).toThrow('damaged entry');
    localStorage.setItem(STORAGE_KEY, raw);
    expect(loadData().unreadable).toEqual({ raw, backedUp: true });
  });

  it('accepts harmless gaps', () => {
    const data = {
      ...emptyData(),
      transactions: [{ date: '500-1-2', description: '', amount: 0 }],
      categories: [{ id: 'a' }],
      budgets: [{ limit: 1 }],
      rules: [{ keyword: 'x' }],
    };
    expect(parseData(JSON.stringify(data))).toEqual(data);
  });

  it.each([undefined, 'euro'])('replaces the unusable currency %s', (currency) => {
    const raw = JSON.stringify({ ...emptyData(), settings: { currency, theme: null } });
    expect(parseData(raw).settings.currency).toBe('EUR');
  });

  it('rejects files that are not backups', () => {
    expect(() => parseData('[]')).toThrow('not a Saldo backup');
    expect(() => parseData('nope')).toThrow('not valid JSON');
  });
});

describe('createSampleData', () => {
  const today = new Date(2026, 5, 15);

  it('is deterministic and never dated in the future', () => {
    const data = createSampleData(today);
    expect(createSampleData(today)).toEqual(data);
    expect(data.transactions.length).toBeGreaterThan(100);
    expect(data.transactions.every((t) => t.date <= '2026-06-15')).toBe(true);
  });

  it('only uses known categories', () => {
    const data = createSampleData(today);
    const ids = new Set(data.categories.map((c) => c.id));
    expect(data.transactions.every((t) => ids.has(t.categoryId))).toBe(true);
    expect(data.budgets.every((b) => ids.has(b.categoryId))).toBe(true);
  });
});

describe('categorise', () => {
  it('matches keywords case-insensitively', () => {
    expect(categorise('REWE Markt 123', -2000, DEFAULT_RULES)).toBe('groceries');
    expect(categorise('Netflix.com', -1399, DEFAULT_RULES)).toBe('subscriptions');
  });

  it('falls back by sign of the amount', () => {
    expect(categorise('Unknown shop', -100, DEFAULT_RULES)).toBe(UNCATEGORISED_ID);
    expect(categorise('Refund', 100, DEFAULT_RULES)).toBe(INCOME_OTHER_ID);
  });
});
