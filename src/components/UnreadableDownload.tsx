import { download } from '../lib/download';
import { toIsoDate } from '../lib/format';

/** Saves the text of stored data that could not be read, exactly as it was. */
export function UnreadableDownload({ raw }: { raw: string }) {
  return (
    <button
      type="button"
      className="button"
      onClick={() => download(`saldo-unreadable-${toIsoDate(new Date())}.txt`, raw, 'text/plain')}
    >
      Download unreadable data
    </button>
  );
}
