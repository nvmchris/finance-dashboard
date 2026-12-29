import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { App } from './App';
import { createSampleData } from './lib/sample';
import { BACKUP_KEY, emptyData, STORAGE_KEY } from './lib/storage';

const TODAY = new Date(2026, 5, 15);
const CSV =
  'Datum;Verwendungszweck;Betrag\n01.03.2026;Gehalt;3.000,00\n02.03.2026;REWE;-45,10\nx;y;z';

beforeEach(() => localStorage.clear());

test('starts empty and loads demo data', async () => {
  render(<App initial={emptyData()} />);
  expect(screen.getByRole('heading', { name: 'See where your money goes' })).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Load demo data' }));
  expect(screen.getByRole('heading', { name: 'Cash flow' })).toBeInTheDocument();
});

test('imports a CSV file and reports the result', async () => {
  render(<App initial={emptyData()} />);
  const file = new File([CSV], 'bank.csv', { type: 'text/csv' });
  await userEvent.upload(screen.getByLabelText('CSV file'), file);

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Imported 2 transactions (1 unreadable row ignored).',
  );
  expect(screen.getByLabelText('Month')).toHaveValue('2026-03');
});

test('imports a Windows-1252 file with its umlauts intact', async () => {
  render(<App initial={emptyData()} />);
  const text = 'Datum;Verwendungszweck;Betrag\n01.03.2026;Bäckerei;-4,50';
  const bytes = Uint8Array.from(text, (char) => char.charCodeAt(0));
  await userEvent.upload(screen.getByLabelText('CSV file'), new File([bytes], 'bank.csv'));
  expect(await screen.findByRole('status')).toHaveTextContent('Imported 1 transaction.');
  await userEvent.click(screen.getByRole('button', { name: 'Transactions' }));
  expect(screen.getByText('Bäckerei')).toBeInTheDocument();
});

test('shows an error for files without the required columns', async () => {
  render(<App initial={emptyData()} />);
  const file = new File(['foo,bar\n1,2'], 'bad.csv', { type: 'text/csv' });
  await userEvent.upload(screen.getByLabelText('CSV file'), file);
  expect(await screen.findByRole('alert')).toHaveTextContent('No date column');
});

test('shows the summary of the selected month and navigates between months', async () => {
  render(<App initial={createSampleData(TODAY)} />);
  const summary = screen.getByRole('region', { name: /Summary for June 2026/ });
  expect(within(summary).getByText('Income')).toBeInTheDocument();
  expect(within(summary).getByText('Savings rate')).toBeInTheDocument();

  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  await userEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  expect(screen.getByRole('region', { name: /Summary for May 2026/ })).toBeInTheDocument();
});

test('toggles and remembers the theme', async () => {
  render(<App initial={emptyData()} />);
  await userEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
  expect(document.documentElement.dataset.theme).toBe('dark');
  expect(screen.getByRole('button', { name: 'Switch to light theme' })).toBeInTheDocument();
});

test('does not save anything when persistence is off', async () => {
  render(<App initial={createSampleData(TODAY)} persist={false} />);
  await userEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
  expect(localStorage.length).toBe(0);
});

test('lists recurring payments with their yearly cost', () => {
  render(<App initial={createSampleData(TODAY)} persist={false} />);
  const card = screen.getByRole('heading', { name: 'Recurring payments' }).closest('section');
  expect(within(card as HTMLElement).getByText('Netflix')).toBeInTheDocument();
  expect(within(card as HTMLElement).getByText('€167.88')).toBeInTheDocument();
});

test('keeps unreadable data as a backup and offers it for download', async () => {
  localStorage.setItem(STORAGE_KEY, '{not json');
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
  expect(screen.getByRole('alert')).toHaveTextContent('could not be read');
  expect(screen.getByRole('button', { name: 'Download unreadable data' })).toBeInTheDocument();
  expect(localStorage.getItem(BACKUP_KEY)).toBe('{not json');
  expect(localStorage.length).toBe(2);
});

test('leaves unreadable data untouched when it cannot be backed up', async () => {
  localStorage.setItem(STORAGE_KEY, '{not json');
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  render(<App />);
  await userEvent.click(screen.getByRole('button', { name: 'Switch to dark theme' }));
  expect(screen.getByRole('alert')).toHaveTextContent('not saved');
  expect(localStorage.getItem(STORAGE_KEY)).toBe('{not json');
  setItem.mockRestore();
});
