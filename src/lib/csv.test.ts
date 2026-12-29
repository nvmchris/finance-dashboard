import { DEFAULT_RULES } from './categories';
import {
  detectColumns,
  detectDelimiter,
  exportCsv,
  importCsv,
  MAX_IMPORT_CHARS,
  parseAmount,
  parseCsv,
  parseDate,
} from './csv';

describe('parseCsv', () => {
  it('detects the delimiter from the header', () => {
    expect(detectDelimiter('a;b;c\n1,5;2;3')).toBe(';');
    expect(detectDelimiter('a,b,c')).toBe(',');
    expect(detectDelimiter('a\tb')).toBe('\t');
  });

  it('handles quotes, escaped quotes, embedded newlines and CRLF', () => {
    const text = '﻿name,note\r\n"Doe, Jane","said ""hi""\nthere"\r\n\r\nx,y\r\n';
    expect(parseCsv(text)).toEqual([
      ['name', 'note'],
      ['Doe, Jane', 'said "hi"\nthere'],
      ['x', 'y'],
    ]);
  });
});

describe('parseAmount', () => {
  it.each([
    ['1.234,56', 123456],
    ['1,234.56', 123456],
    ['-12,50 €', -1250],
    ['12,50-', -1250],
    ['(12.50)', -1250],
    ['$1,000', 100000],
    ['1.000', 100000],
    ['+7', 700],
    ['0,5', 50],
    ['19.99', 1999],
  ])('parses %s', (input, expected) => {
    expect(parseAmount(input)).toBe(expected);
  });

  it('returns null for text without digits', () => {
    expect(parseAmount('n/a')).toBeNull();
    expect(parseAmount('')).toBeNull();
  });
});

describe('parseDate', () => {
  it.each([
    ['2026-03-07', '2026-03-07'],
    ['2026-03-07T10:00:00', '2026-03-07'],
    ['07.03.2026', '2026-03-07'],
    ['7.3.26', '2026-03-07'],
    ['07/03/2026', '2026-03-07'],
    ['03/25/2026', '2026-03-25'],
  ])('parses %s', (input, expected) => {
    expect(parseDate(input)).toBe(expected);
  });

  it('rejects impossible dates', () => {
    expect(parseDate('31.02.2026')).toBeNull();
    expect(parseDate('yesterday')).toBeNull();
  });
});

describe('detectColumns', () => {
  it('maps German bank headers', () => {
    const header = [
      'Buchungstag',
      'Valuta',
      'Auftraggeber/Empfänger',
      'Verwendungszweck',
      'Betrag',
    ];
    expect(detectColumns(header)).toEqual({
      date: 0,
      description: [3, 2],
      amount: 4,
      debit: undefined,
      credit: undefined,
    });
  });

  it('supports separate debit and credit columns', () => {
    const columns = detectColumns(['Date', 'Description', 'Debit', 'Credit']);
    expect(columns).toMatchObject({ date: 0, description: [1], debit: 2, credit: 3 });
  });

  it('fails fast with a clear message', () => {
    expect(() => detectColumns(['foo', 'Betrag', 'Text'])).toThrow('No date column');
    expect(() => detectColumns(['Datum', 'Text'])).toThrow('No amount column');
    expect(() => detectColumns(['Datum', 'Betrag'])).toThrow('No description column');
  });
});

describe('importCsv', () => {
  let counter = 0;
  const createId = () => `id-${counter++}`;
  const CSV = [
    'Buchungstag;Verwendungszweck;Betrag',
    '01.03.2026;Gehalt März;3.240,00',
    '02.03.2026;REWE Markt;-45,10',
    '02.03.2026;REWE Markt;-45,10',
    'kaputt;Zeile;-1,00',
  ].join('\n');

  it('imports, categorises and counts invalid rows', () => {
    const result = importCsv(CSV, DEFAULT_RULES, [], createId);
    expect(result.invalid).toBe(1);
    expect(result.duplicates).toBe(0);
    expect(result.transactions.map((t) => [t.date, t.amount, t.categoryId])).toEqual([
      ['2026-03-01', 324000, 'salary'],
      ['2026-03-02', -4510, 'groceries'],
      ['2026-03-02', -4510, 'groceries'],
    ]);
  });

  it('skips rows that were already imported', () => {
    const first = importCsv(CSV, DEFAULT_RULES, [], createId);
    const second = importCsv(CSV, DEFAULT_RULES, first.transactions, createId);
    expect(second.transactions).toEqual([]);
    expect(second.duplicates).toBe(3);
  });

  it('reads debit and credit columns', () => {
    const csv = 'Date,Description,Debit,Credit\n2026-03-01,Coffee,3.50,\n2026-03-02,Refund,,10.00';
    const result = importCsv(csv, [], [], createId);
    expect(result.transactions.map((t) => t.amount)).toEqual([-350, 1000]);
  });

  it.each([
    ['Soll/Haben', 'S', 'H'],
    ['S/H', 's', 'h'],
    ['Soll-/Haben-Kennzeichen', 'Soll', 'Haben'],
    ['Debit/Credit', 'D', 'C'],
    ['Credit/Debit Indicator', 'Debit', 'Credit'],
  ])('takes the sign of unsigned amounts from a %s column', (column, debit, credit) => {
    const csv = `Datum;Text;Betrag;${column}\n01.03.2026;Miete;980,00;${debit}\n02.03.2026;Gehalt;3.240,00;${credit}`;
    const result = importCsv(csv, [], [], createId);
    expect(result.transactions.map((t) => [t.description, t.amount])).toEqual([
      ['Miete', -98000],
      ['Gehalt', 324000],
    ]);
  });

  it('keeps the sign of a signed amount despite the indicator', () => {
    const csv =
      'Datum;Text;Betrag;S/H\n01.03.2026;a;-1,00;H\n02.03.2026;b;+1,00;S\n03.03.2026;c;(1,00);?\n04.03.2026;d;1,00-;';
    const result = importCsv(csv, [], [], createId);
    expect(result.transactions.map((t) => t.amount)).toEqual([-100, 100, -100, -100]);
  });

  it('counts unsigned amounts with an unknown indicator as invalid', () => {
    const csv = 'Datum;Text;Betrag;S/H\n01.03.2026;a;1,00;X\n02.03.2026;b;1,00;';
    const result = importCsv(csv, [], [], createId);
    expect(result.transactions).toEqual([]);
    expect(result.invalid).toBe(2);
  });

  it('does not take separate Soll and Haben amount columns for an indicator', () => {
    const columns = detectColumns(['Datum', 'Text', 'Betrag', 'Soll', 'Haben']);
    expect(columns).toMatchObject({ amount: 2, debit: 3, credit: 4, indicator: undefined });
    const result = importCsv('Datum;Text;Soll;Haben\n01.03.2026;a;1,00;\n02.03.2026;b;;2,00', []);
    expect(result.transactions.map((t) => t.amount)).toEqual([-100, 200]);
  });

  it.each([
    [
      'a German export with account lines',
      [
        '\uFEFF"Umsätze Girokonto";"DE00 0000 0000 0000 0000 00"',
        '"Kontostand vom 31.03.2026:";"1.234,56 EUR"',
        '',
        '"Buchungstag";"Verwendungszweck";"Betrag (EUR)"',
        '"01.03.2026";"Gehalt; März";"3.240,00"',
      ],
    ],
    [
      'an Austrian export with a title and a stray quote',
      [
        'Kontoauszug 12" Ordner, erstellt am 31.03.2026',
        'IBAN: AT00 0000 0000 0000 0000',
        '',
        'Buchungsdatum;Valutadatum;Buchungstext;Betrag;Währung',
        '01.03.2026;01.03.2026;Gehalt; März;EUR',
        '01.03.2026;01.03.2026;Gehalt März;3.240,00;EUR',
      ],
    ],
    [
      'a comma separated file below semicolon lines',
      ['Konto;Test', 'Date,Description,Amount', '2026-03-01,"Gehalt März",3240.00'],
    ],
  ])('finds the header of %s', (_, lines) => {
    const result = importCsv(lines.join('\r\n'), [], [], createId);
    expect(result.transactions.map((t) => [t.date, t.amount])).toContainEqual([
      '2026-03-01',
      324000,
    ]);
    expect(result.transactions).toHaveLength(1);
  });

  it('does not count preamble lines as invalid rows', () => {
    const result = importCsv(`Konto;Test\nZeitraum;März\n\n${CSV}`, [], [], createId);
    expect(result.invalid).toBe(1);
    expect(result.transactions).toHaveLength(3);
  });

  it('does not take a data row for the header', () => {
    const csv = 'Konto;Test\n01.03.2026;Software update;Amazon value;memo';
    expect(() => importCsv(csv, [])).toThrow('No date column');
  });

  it('searches only the first lines for a header', () => {
    const preamble = 'Konto;Test\n'.repeat(20);
    expect(() => importCsv(preamble + CSV, [])).toThrow('No date column');
    expect(importCsv(preamble.slice('Konto;Test\n'.length) + CSV, []).transactions).toHaveLength(3);
  });

  it('rejects empty files', () => {
    expect(() => importCsv('', [])).toThrow('empty');
  });

  it('round-trips through exportCsv', () => {
    const { transactions } = importCsv(CSV, DEFAULT_RULES, [], createId);
    const exported = exportCsv(transactions, (id) => id);
    const again = importCsv(exported, DEFAULT_RULES, [], createId);
    expect(again.transactions.map((t) => [t.date, t.amount])).toEqual(
      transactions.map((t) => [t.date, t.amount]),
    );
  });
});

describe('hardening', () => {
  it('neutralises spreadsheet formulas on export', () => {
    const t = {
      id: '1',
      date: '2026-01-01',
      description: '=HYPERLINK("x")',
      amount: -100,
      categoryId: '@c',
    };
    const out = exportCsv([t], (id) => id).split('\n')[1];
    expect(out).toBe('2026-01-01,"\'=HYPERLINK(""x"")",-1.00,\'@c');
  });

  it('recognises a re-imported export of formula-like descriptions as duplicates', () => {
    const transactions = ['=1+1', '+49 Telefon', '-Gutschrift', '@shop', "'=quoted", "'t Huis"].map(
      (description, i) => ({
        id: String(i),
        date: '2026-01-01',
        description,
        amount: -100,
        categoryId: 'x',
      }),
    );
    const exported = exportCsv(transactions, (id) => id);
    const again = importCsv(exported, [], transactions);
    expect(again.duplicates).toBe(transactions.length);
    expect(importCsv(exported, []).transactions.map((t) => t.description)).toEqual(
      transactions.map((t) => t.description),
    );
  });

  it('keeps leading apostrophes of other files', () => {
    const csv = "Datum;Text;Betrag\n01.03.2026;'=abc;-1,00";
    expect(importCsv(csv, []).transactions[0].description).toBe("'=abc");
  });

  it('rejects oversized imports', () => {
    expect(() => importCsv('x'.repeat(MAX_IMPORT_CHARS + 1), [])).toThrow(/too large/);
  });
});
