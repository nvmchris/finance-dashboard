import { categorise } from './categories';
import type { Cents, IsoDate, Rule, Transaction } from './types';

const DELIMITERS = [';', ',', '\t'] as const;
const QUOTE = '"';
const BOM = '﻿';
/** Largest import accepted (characters); guards the browser tab against huge files. */
export const MAX_IMPORT_CHARS = 20_000_000;

/** Picks the delimiter that occurs most often in the header line. */
export function detectDelimiter(text: string): string {
  const header = text.split(/\r?\n/, 1)[0] ?? '';
  let best: string = DELIMITERS[0];
  let bestCount = 0;
  for (const delimiter of DELIMITERS) {
    const count = header.split(delimiter).length - 1;
    if (count > bestCount) {
      best = delimiter;
      bestCount = count;
    }
  }
  return best;
}

/** RFC 4180-style parser: quoted fields, escaped quotes, CRLF and embedded newlines. */
export function parseCsv(input: string, delimiter = detectDelimiter(input)): string[][] {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;

  const endField = () => {
    row.push(field.trim());
    field = '';
  };
  const endRow = () => {
    endField();
    if (row.some((cell) => cell !== '')) rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char !== QUOTE) field += char;
      else if (text[i + 1] === QUOTE) {
        field += QUOTE;
        i++;
      } else quoted = false;
    } else if (char === QUOTE) quoted = true;
    else if (char === delimiter) endField();
    else if (char === '\n') endRow();
    else if (char !== '\r') field += char;
  }
  endRow();
  return rows;
}

const CENTS_PER_UNIT = 100;

/**
 * Cells the export prefixes with an apostrophe: spreadsheets run these characters as formulas.
 * Leading apostrophes count too, so that removing exactly one on import restores the original.
 */
const NEEDS_GUARD = /^'*[=+\-@\t\r]/;
const EXPORT_HEADER = ['Date', 'Description', 'Amount', 'Category'];

/**
 * Parses amounts in German (`1.234,56`) and English (`1,234.56`) notation,
 * with currency symbols, a trailing minus or accounting parentheses.
 */
export function parseAmount(raw: string): Cents | null {
  let text = raw.replace(/[^\d.,()+-]/g, '');
  if (!/\d/.test(text)) return null;

  const negative = text.includes('-') || (text.startsWith('(') && text.endsWith(')'));
  text = text.replace(/[()+-]/g, '');

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  const decimalIndex = Math.max(lastComma, lastDot);
  const decimals = decimalIndex === -1 ? 0 : text.length - decimalIndex - 1;
  // A separator followed by exactly three digits is a thousands separator ("1.234").
  const hasDecimalPart = decimalIndex !== -1 && decimals !== 3;

  const whole = (hasDecimalPart ? text.slice(0, decimalIndex) : text).replace(/[.,]/g, '');
  const fraction = hasDecimalPart ? text.slice(decimalIndex + 1) : '';
  const value = Number(`${whole || '0'}.${fraction || '0'}`);
  if (!Number.isFinite(value)) return null;

  const cents = Math.round(value * CENTS_PER_UNIT);
  return negative ? -cents : cents;
}

const CENTURY = 2000;
const MAX_MONTH = 12;

function isoDate(year: number, month: number, day: number): IsoDate | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  const valid =
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  if (!valid) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${year}-${pad(month)}-${pad(day)}`;
}

/** Parses `YYYY-MM-DD`, `DD.MM.YYYY`, `DD/MM/YYYY` and `MM/DD/YYYY` (two-digit years allowed). */
export function parseDate(raw: string): IsoDate | null {
  const text = raw.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  if (iso) return isoDate(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const parts = /^(\d{1,2})([./-])(\d{1,2})\2(\d{2}|\d{4})$/.exec(text);
  if (!parts) return null;
  const first = Number(parts[1]);
  const second = Number(parts[3]);
  const year = parts[4].length === 2 ? CENTURY + Number(parts[4]) : Number(parts[4]);
  // Day-first is the default; only an impossible month flips to US order.
  const monthFirst = parts[2] === '/' && second > MAX_MONTH && first <= MAX_MONTH;
  return monthFirst ? isoDate(year, first, second) : isoDate(year, second, first);
}

export interface ColumnMap {
  date: number;
  description: number[];
  /** Single signed amount column, or separate debit/credit columns. */
  amount?: number;
  debit?: number;
  credit?: number;
  /** Column saying whether an unsigned `amount` is a debit or a credit. */
  indicator?: number;
}

const HEADER_KEYWORDS = {
  date: ['buchungstag', 'buchungsdatum', 'datum', 'date', 'valuta'],
  description: [
    'verwendungszweck',
    'buchungstext',
    'beschreibung',
    'description',
    'empfänger',
    'auftraggeber',
    'payee',
    'merchant',
    'name',
    'memo',
    'text',
    'details',
  ],
  amount: ['betrag', 'amount', 'umsatz', 'value'],
  debit: ['soll', 'debit', 'ausgabe', 'withdrawal'],
  credit: ['haben', 'credit', 'eingang', 'deposit'],
} as const;

/** A header naming both sides ("Soll/Haben", "S/H"), unlike separate debit or credit amounts. */
const INDICATOR_HEADER =
  /^(soll[\s-]*\/[\s-]*haben|s\s*\/\s*h|debit\s*\/\s*credit|credit\s*\/\s*debit)([\s-]*(kennzeichen|kennz\.?|kz\.?|indicator))?$/i;

const INDICATOR_SIGNS = new Map([
  ['s', -1],
  ['soll', -1],
  ['d', -1],
  ['debit', -1],
  ['h', 1],
  ['haben', 1],
  ['c', 1],
  ['credit', 1],
]);

function findColumns(header: string[], keywords: readonly string[]): number[] {
  const cells = header.map((cell) => cell.toLowerCase());
  const found: number[] = [];
  for (const keyword of keywords) {
    cells.forEach((cell, index) => {
      if (cell.includes(keyword) && !found.includes(index)) found.push(index);
    });
  }
  return found;
}

/** Maps header names to columns; throws when a required column is missing. */
export function detectColumns(header: string[]): ColumnMap {
  const [date] = findColumns(header, HEADER_KEYWORDS.date);
  const [amount] = findColumns(header, HEADER_KEYWORDS.amount);
  // Only meaningful next to an amount column.
  const found = header.findIndex((cell) => INDICATOR_HEADER.test(cell));
  const indicator = amount !== undefined && found !== -1 ? found : undefined;
  const notIndicator = (index: number) => index !== indicator;
  const [debit] = findColumns(header, HEADER_KEYWORDS.debit).filter(notIndicator);
  const [credit] = findColumns(header, HEADER_KEYWORDS.credit).filter(notIndicator);
  const taken = [date, debit, credit, amount, indicator];
  const description = findColumns(header, HEADER_KEYWORDS.description).filter(
    (index) => !taken.includes(index),
  );

  if (date === undefined) throw new Error('No date column found in the CSV header.');
  if (amount === undefined && debit === undefined && credit === undefined) {
    throw new Error('No amount column found in the CSV header.');
  }
  if (description.length === 0) throw new Error('No description column found in the CSV header.');
  return { date, description, amount, debit, credit, indicator };
}

/** A sign written in the cell wins; only unsigned amounts take theirs from the indicator. */
function applyIndicator(amount: Cents, raw: string, indicator: string): Cents | null {
  if (/[+-]|^\s*\(.*\)/.test(raw)) return amount;
  const sign = INDICATOR_SIGNS.get(indicator.toLowerCase());
  return sign === undefined ? null : sign * amount;
}

function readAmount(row: string[], columns: ColumnMap): Cents | null {
  if (columns.amount !== undefined) {
    const raw = row[columns.amount] ?? '';
    const amount = parseAmount(raw);
    if (amount !== null) {
      if (columns.indicator === undefined) return amount;
      return applyIndicator(amount, raw, row[columns.indicator] ?? '');
    }
  }
  const debit = columns.debit === undefined ? null : parseAmount(row[columns.debit] ?? '');
  const credit = columns.credit === undefined ? null : parseAmount(row[columns.credit] ?? '');
  if (debit === null && credit === null) return null;
  return Math.abs(credit ?? 0) - Math.abs(debit ?? 0);
}

/** Identity of a transaction for duplicate detection across imports. */
export function fingerprint(t: Pick<Transaction, 'date' | 'amount' | 'description'>): string {
  return `${t.date}|${t.amount}|${t.description.toLowerCase().replace(/\s+/g, ' ')}`;
}

/** How many non-blank lines from the top may come before (or be) the header. */
const HEADER_SEARCH_LINES = 20;

function hasColumns(header: string[]): boolean {
  try {
    detectColumns(header);
    return true;
  } catch {
    return false;
  }
}

function removeGuard(cell: string): string {
  const rest = cell.slice(1);
  return cell.startsWith("'") && NEEDS_GUARD.test(rest) ? rest.trim() : cell;
}

/** Parses the file from its header row on, skipping account lines banks put above it. */
function parseTable(text: string): string[][] {
  const rows = parseCsv(text);
  if (rows.length === 0 || hasColumns(rows[0])) return rows;

  // Line by line, so neither a stray quote nor another delimiter above the header matters.
  const lines = text.split('\n');
  let searched = 0;
  for (let i = 0; i < lines.length && searched < HEADER_SEARCH_LINES; i++) {
    if (!lines[i].trim()) continue;
    searched++;
    const delimiter = detectDelimiter(lines[i]);
    const cells = parseCsv(lines[i], delimiter)[0] ?? [];
    // A date means a data row whose words merely look like column names.
    if (hasColumns(cells) && !cells.some((cell) => parseDate(cell))) {
      return parseCsv(lines.slice(i).join('\n'), delimiter);
    }
  }
  // No header found: the first row yields the error message.
  return rows;
}

export interface ImportResult {
  transactions: Transaction[];
  /** Rows without a readable date or amount. */
  invalid: number;
  /** Rows already present in `existing`. */
  duplicates: number;
}

export function importCsv(
  text: string,
  rules: Rule[],
  existing: Transaction[] = [],
  createId: () => string = () => crypto.randomUUID(),
): ImportResult {
  if (text.length > MAX_IMPORT_CHARS) throw new Error('The CSV file is too large to import.');
  const [header, ...rows] = parseTable(text);
  if (!header) throw new Error('The CSV file is empty.');
  const columns = detectColumns(header);
  // Other files never got our guard, so their apostrophes are part of the text.
  const ownExport = header.join() === EXPORT_HEADER.join();

  // Counted, so two genuinely identical purchases on one day both survive a first import.
  const known = new Map<string, number>();
  for (const t of existing) known.set(fingerprint(t), (known.get(fingerprint(t)) ?? 0) + 1);

  const result: ImportResult = { transactions: [], invalid: 0, duplicates: 0 };
  for (const row of rows) {
    const date = parseDate(row[columns.date] ?? '');
    const amount = readAmount(row, columns);
    if (date === null || amount === null) {
      result.invalid++;
      continue;
    }
    const description =
      columns.description
        .map((index) => (ownExport ? removeGuard(row[index] ?? '') : row[index]))
        .filter(Boolean)
        .join(' · ') || 'Unnamed transaction';
    const key = fingerprint({ date, amount, description });
    const seen = known.get(key) ?? 0;
    if (seen > 0) {
      known.set(key, seen - 1);
      result.duplicates++;
      continue;
    }
    result.transactions.push({
      id: createId(),
      date,
      description,
      amount,
      categoryId: categorise(description, amount, rules),
    });
  }
  return result;
}


function escapeCell(value: string): string {
  // Defuse formula injection (imported descriptions are untrusted) with a leading apostrophe.
  if (NEEDS_GUARD.test(value)) value = `'${value}`;
  return /[",\n;]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

/** Exports transactions as CSV that `importCsv` can read back. */
export function exportCsv(transactions: Transaction[], categoryName: (id: string) => string) {
  const lines = transactions.map((t) =>
    [
      t.date,
      escapeCell(t.description),
      (t.amount / CENTS_PER_UNIT).toFixed(2),
      escapeCell(categoryName(t.categoryId)),
    ].join(','),
  );
  return [EXPORT_HEADER.join(','), ...lines].join('\n');
}
