import { DEFAULT_CATEGORIES, DEFAULT_RULES } from './categories';
import { MAX_IMPORT_CHARS } from './csv';
import type { AppData } from './types';

export const STORAGE_KEY = 'saldo:data:v1';
export const BACKUP_KEY = `${STORAGE_KEY}:unreadable`;
const DEFAULT_CURRENCY = 'EUR';

export function emptyData(): AppData {
  return {
    version: 1,
    transactions: [],
    categories: DEFAULT_CATEGORIES,
    budgets: [],
    rules: DEFAULT_RULES,
    settings: { currency: DEFAULT_CURRENCY, theme: null },
  };
}

function isAppData(value: unknown): value is AppData {
  if (typeof value !== 'object' || value === null) return false;
  const data = value as Partial<AppData>;
  return (
    data.version === 1 &&
    Array.isArray(data.transactions) &&
    Array.isArray(data.categories) &&
    Array.isArray(data.budgets) &&
    Array.isArray(data.rules) &&
    typeof data.settings === 'object' &&
    data.settings !== null
  );
}

/** Parses a JSON backup; throws with a clear message when the shape is wrong. */
export function parseData(json: string): AppData {
  if (json.length > MAX_IMPORT_CHARS) throw new Error('The file is too large to import.');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('The file is not valid JSON.');
  }
  if (!isAppData(parsed)) throw new Error('The file is not a Saldo backup.');
  return parsed;
}

export interface LoadResult {
  data: AppData;
  /** Set when something is stored that cannot be read. */
  unreadable?: {
    raw: string;
    /** `false` means `raw` exists only under `STORAGE_KEY`, which must not be overwritten. */
    backedUp: boolean;
  };
}

function backupKey(slot: number): string {
  return slot === 1 ? BACKUP_KEY : `${BACKUP_KEY}:${slot}`;
}

/** Texts of stored data that could not be read, oldest first. */
export function loadBackups(storage: Pick<Storage, 'getItem'> = localStorage): string[] {
  const backups: string[] = [];
  let raw: string | null;
  while ((raw = storage.getItem(backupKey(backups.length + 1))) !== null) backups.push(raw);
  return backups;
}

/** Removes every backup of unreadable data. */
export function deleteBackups(
  storage: Pick<Storage, 'getItem' | 'removeItem'> = localStorage,
): void {
  for (let slot = loadBackups(storage).length; slot > 0; slot--)
    storage.removeItem(backupKey(slot));
}

/** Copies `raw` to a free backup key; safe to repeat, never replaces an earlier backup. */
function backUp(raw: string, storage: Pick<Storage, 'getItem' | 'setItem'>): boolean {
  const backups = loadBackups(storage);
  if (backups.includes(raw)) return true;
  try {
    storage.setItem(backupKey(backups.length + 1), raw);
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads saved data. Missing data yields a fresh, empty state; unreadable data does too,
 * but its text is backed up first and returned so the user can be told.
 */
export function loadData(storage: Pick<Storage, 'getItem' | 'setItem'> = localStorage): LoadResult {
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return { data: emptyData() };
  try {
    return { data: parseData(raw) };
  } catch {
    return { data: emptyData(), unreadable: { raw, backedUp: backUp(raw, storage) } };
  }
}

export function saveData(data: AppData, storage: Pick<Storage, 'setItem'> = localStorage): void {
  storage.setItem(STORAGE_KEY, JSON.stringify(data));
}
