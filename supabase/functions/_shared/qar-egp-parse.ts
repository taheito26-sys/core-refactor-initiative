// Parsers for the public pages that publish QAR to EGP rates. Pure string functions with no runtime APIs,
// so the Edge Function and the unit tests share them. Every figure is EGP per 1 QAR unless a name says otherwise.

export type BankRate = { name: string; buy: number; sell: number; updatedAt: string | null };

const decode = (s: string) =>
  s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#039;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');

const text = (html: string) => decode(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

const firstNumber = (s: string): number | null => {
  const m = s.replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
};

/** "11:39 20/12/2026" in Cairo time (UTC+2 in winter) to an ISO instant. */
export function parseCairoStamp(s: string): string | null {
  const m = s.match(/(\d{1,2}):(\d{2})\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  const [, hh, mm, dd, mo, yy] = m;
  const iso = `${yy}-${mo.padStart(2, '0')}-${dd.padStart(2, '0')}T${hh.padStart(2, '0')}:${mm}:00+02:00`;
  return Number.isNaN(Date.parse(iso)) ? null : new Date(iso).toISOString();
}

function rows(html: string): string[][] {
  return (html.match(/<tr[\s\S]*?<\/tr>/gi) ?? []).map((tr) => (tr.match(/<td[\s\S]*?<\/td>/gi) ?? []).map(text));
}

const plausible = (n: number | null): n is number => n !== null && n > 5 && n < 40;

/** One row per Egyptian bank from the QAR to EGP table: the bank buys QAR at `buy` and sells it at `sell`. */
export function parseBankTable(html: string): BankRate[] {
  const out: BankRate[] = [];
  for (const cells of rows(html)) {
    if (cells.length < 3) continue;
    const buy = firstNumber(cells[1]);
    const sell = firstNumber(cells[2]);
    if (!cells[0] || !plausible(buy) || !plausible(sell)) continue;
    out.push({ name: cells[0], buy, sell, updatedAt: cells[3] ? parseCairoStamp(cells[3]) : null });
  }
  return out;
}

/** The Central Bank of Egypt page lists many currencies; this reads its Qatari riyal row. */
export function parseCbeQatariRow(html: string): BankRate | null {
  for (const cells of rows(html)) {
    if (cells.length < 3 || !/\(QAR\)|QAR/.test(cells[0])) continue;
    const buy = firstNumber(cells[1]);
    const sell = firstNumber(cells[2]);
    if (plausible(buy) && plausible(sell)) return { name: 'Central Bank of Egypt', buy, sell, updatedAt: cells[3] ? parseCairoStamp(cells[3]) : null };
  }
  return null;
}

/** QIIB quotes the Egyptian pound in QAR per EGP: it buys EGP at `buy` and sells it at `sell`. */
export function parseQiibEgp(html: string): { buyQarPerEgp: number; sellQarPerEgp: number } | null {
  for (const cells of rows(html)) {
    if (cells.length < 4 || cells[0] !== 'EGP') continue;
    const buy = firstNumber(cells[2]);
    const sell = firstNumber(cells[3]);
    if (buy && sell && buy > 0.02 && sell < 0.2 && buy <= sell) return { buyQarPerEgp: buy, sellQarPerEgp: sell };
  }
  return null;
}
