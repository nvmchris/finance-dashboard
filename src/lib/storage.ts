import { DEFAULT_CATEGORIES, DEFAULT_RULES } from './categories';
import { MAX_IMPORT_CHARS } from './csv';
import type { AppData, Budget, Category, Rule, Transaction } from './types';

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

/** Whether there is anything a restore or reset would destroy. */
export function hasUserData({ transactions, budgets, rules, categories }: AppData): boolean {
  const initial = emptyData();
  return (
    transactions.length > 0 ||
    budgets.length > 0 ||
    JSON.stringify([rules, categories]) !== JSON.stringify([initial.rules, initial.categories])
  );
}

type Fields<T> = Partial<Record<keyof T, unknown>>;

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** Ids and names are only shown or compared, so a missing one is harmless; an object is not. */
function isPlain(...values: unknown[]): boolean {
  return !values.some(isObject);
}

function isValidDay(year: number, month: number, day: number): boolean {
  return !Number.isNaN(new Date(Date.UTC(year, month - 1, day)).getTime());
}

/** Whether date and month formatting accept the value; they throw otherwise. */
function isDate(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const [year, month, day] = value.split('-').map(Number);
  // The month picker formats the first seven characters on their own.
  const [monthYear, monthOnly] = value.slice(0, 7).split('-').map(Number);
  return isValidDay(year, month, day) && isValidDay(monthYear, monthOnly, 1);
}

function isTransaction(value: unknown): boolean {
  if (!isObject(value)) return false;
  const t = value as Fields<Transaction>;
  return (
    isDate(t.date) &&
    typeof t.description === 'string' &&
    Number.isFinite(t.amount) &&
    isPlain(t.id, t.categoryId)
  );
}

function isCategory(value: unknown): boolean {
  if (!isObject(value)) return false;
  const category = value as Fields<Category>;
  return isPlain(category.id, category.name);
}

function isBudget(value: unknown): boolean {
  if (!isObject(value)) return false;
  const budget = value as Fields<Budget>;
  return Number.isFinite(budget.limit) && isPlain(budget.categoryId);
}

function isRule(value: unknown): boolean {
  if (!isObject(value)) return false;
  const rule = value as Fields<Rule>;
  return typeof rule.keyword === 'string' && isPlain(rule.categoryId);
}

function isCurrency(currency: unknown): boolean {
  if (typeof currency !== 'string') return false;
  try {
    new Intl.NumberFormat(undefined, { style: 'currency', currency });
    return true;
  } catch {
    return false;
  }
}

function isAppData(value: unknown): value is AppData {
  if (!isObject(value)) return false;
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
  const rowsAreValid =
    parsed.transactions.every(isTransaction) &&
    parsed.categories.every(isCategory) &&
    parsed.budgets.every(isBudget) &&
    parsed.rules.every(isRule);
  if (!rowsAreValid) throw new Error('The backup contains a damaged entry.');
  // Money formatting throws on an unusable currency; not worth rejecting the data for.
  if (isCurrency(parsed.settings.currency)) return parsed;
  return { ...parsed, settings: { ...parsed.settings, currency: DEFAULT_CURRENCY } };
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
