// ─── Bank SMS transactions ───
// Pure: turns one bank SMS into a transaction (who, how much, which way, which
// account), or null when the message is not one: OTPs, promotions, balance
// notices with no movement. Bank templates differ, so the parser reads the
// words around the amount rather than a fixed layout, and the original text is
// kept so the details view can always show exactly what the bank sent.

import { canonicalCurrency, extractLast4, normalizeDigits, parseBalanceSms, senderLabel, type RawSms } from './parser';
import { normalizeSender, smsLinkKey } from './links';

export type TxDirection = 'in' | 'out' | 'unknown';
export type TxChannel = 'transfer' | 'card' | 'cash' | 'other';

export interface BankTransaction {
  id: string;
  sender: string;
  last4: string;
  currency: string;
  amount: number;
  direction: TxDirection;
  channel: TxChannel;
  /** Who paid or was paid, as the bank wrote it. Empty when the message names no one. */
  counterparty: string;
  reference: string;
  /** Balance the bank reported after this movement, when it said so. */
  balanceAfter: number | null;
  timestamp: number;
  /** The SMS text, kept on this device only, for the details view. */
  body: string;
}

const CURRENCY = '(?:QAR|QR|EGP|LE|E£|USDT|USD|SAR|AED|EUR|GBP|KWD|\\$|€|£|ر\\.?\\s?ق|ج\\.?\\s?م|ر\\.?\\s?س|د\\.?\\s?إ|ريال(?:\\s+قطري)?|جنيه(?:\\s+مصري)?|دولار)';
const NUMBER = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const AMOUNT_RE = new RegExp(`(?:(${CURRENCY})\\s*(${NUMBER})(?![\\d,]))|(?:(?<![\\d.,])(${NUMBER})\\s*(${CURRENCY}))`, 'i');

const BALANCE_CLAUSE_RE = new RegExp(
  `(?:\\bavailable\\s+balance\\b|avail(?:able)?\\.?\\s*bal(?:ance)?\\.?|avl\\.?\\s*bal(?:ance)?\\.?|current\\s+balance|remaining\\s+balance|new\\s+balance|ledger\\s+balance|\\bbalance\\b|\\bbal\\b|الرصيد\\s+المتاح|رصيدك\\s+المتاح|رصيدك\\s+الحالي|رصيدك|الرصيد\\s+الحالي|الرصيد\\s+المتبقي|الرصيد|رصيد)[^.]*?(?:${NUMBER})[^.\\n]*`,
  'i',
);

const OTP_RE = /\b(otp|one[\s-]?time|verification code|passcode)\b|رمز\s+(?:التحقق|الدخول)/i;

const IN_RE = /\b(credited|credit(?!\s+card)|received|deposit(?:ed)?|incoming|refund(?:ed)?|salary)\b|إيداع|ايداع|تم\s+إضافة|تم\s+اضافة|استلام|استلمت|وارد|أضيف|اضيف|تحويل\s+إلى\s+حسابك|تحويل\s+الى\s+حسابك/i;
const OUT_RE = /\b(debited|debit|withdrawn|withdrawal|purchase[ds]?|spent|paid|payment|charged|sent|outgoing|deducted|pos|atm)\b|سحب|خصم|شراء|مشتريات|دفع|صادر/i;

const TRANSFER_RE = /\b(transfer(?:red)?|instapay|remittance|iban)\b|حوالة|تحويل/i;
const CARD_RE = /\b(?:card|pos|purchase[ds]?)\b|بطاقة|بطاقتك|شراء|مشتريات/i;
const CASH_RE = /\b(?:atm|cash|withdraw(?:n|al)?|deposit(?:ed)?)\b|سحب|إيداع|ايداع|صراف/i;

const STOP = '(?:on|at|ref|reference|dated|date|via|to|with|using|has|is|was|for|value|available|avl|bal|balance|from|in|your|qar|qr|egp|usd|usdt|sar|aed)';
const NAME = `([A-Za-z\\u0600-\\u06FF][A-Za-z\\u0600-\\u06FF .'&-]{2,60}?)(?=\\s+${STOP}\\b|\\s+\\d|[.,;:\\n]|$)`;
const START = '(?<![A-Za-z\\u0600-\\u06FF])';
const FROM_RE = new RegExp(`${START}(?:from|by|sender|من)\\s*:?\\s*${NAME}`, 'i');
const TO_RE = new RegExp(`${START}(?:to|at|beneficiary|merchant|لدى|إلى|الى|المستفيد)\\s*:?\\s*${NAME}`, 'i');
const NOT_A_NAME = /^(your|my|a\/c|acct|account|card|the|inquire(?:\s+about)?|please\s+call|الحساب|حسابك|حساب|بطاقة|بطاقتك|ending|xx)/i;
const REFERENCE_RE = /(?:\bref(?:erence)?\.?(?:\s*(?:no|number|#))?|رقم\s+المرجع|المرجع)\s*[:#-]?\s*([A-Za-z0-9-]{4,})/i;
const CARD_MERCHANT_RE = /(?:purchase\s+at|purchased?\s+at)\s+(.+?)(?=\s+by\s+(?:your|the)\s+(?:debit|credit)\s+card\b|\s+on\s+\d{1,2}[/-]\d{1,2}|\s+available\s+balance\b|\s+to\s+inquire\b|$)/i;

const LABELED_SENDER_RE = /^\s*sender\s*[:：]\s*([^\r\n]+?)\s*$/im;

function hash(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

const earliest = (body: string, re: RegExp): number => {
  const m = re.exec(body);
  return m ? m.index : -1;
};

function direction(body: string): TxDirection {
  const inAt = earliest(body, IN_RE);
  const outAt = earliest(body, OUT_RE);
  if (inAt >= 0 && (outAt < 0 || inAt < outAt)) return 'in';
  if (outAt >= 0) return 'out';
  // "Transfer to X" leaves, "transfer from X" arrives.
  if (TRANSFER_RE.test(body)) {
    const to = earliest(body, /\bto\b|\bإلى\b|\bالى\b/i);
    const from = earliest(body, /\bfrom\b|\bمن\b/i);
    if (from >= 0 && (to < 0 || from < to)) return 'in';
    if (to >= 0) return 'out';
  }
  return 'unknown';
}

function pickName(body: string, re: RegExp): string {
  const scan = new RegExp(re.source, re.flags.replace('g', '') + 'g');
  let m: RegExpExecArray | null;
  while ((m = scan.exec(body))) {
    const name = (m[1] ?? '').replace(/\s+/g, ' ').trim();
    if (name && !NOT_A_NAME.test(name)) return name;
  }
  return '';
}

function pickLabeledSender(body: string): string {
  const name = LABELED_SENDER_RE.exec(body)?.[1]?.replace(/\s+/g, ' ').trim() ?? '';
  return !name || NOT_A_NAME.test(name) ? '' : name;
}

export function parseTransactionSms(sms: RawSms): BankTransaction | null {
  const body = normalizeDigits(sms.body || '');
  if (!body || OTP_RE.test(body)) return null;

  const balance = parseBalanceSms(sms);
  // The balance clause carries a number too; read the amount from the rest.
  // Keep the original body for merchant extraction: a legitimate merchant can
  // contain a balance keyword, so balance cleanup must not run before this.
  const cardMerchant = CARD_MERCHANT_RE.exec(body)?.[1]?.replace(/[.\s]+$/, '').trim() ?? '';
  const rest = body.replace(BALANCE_CLAUSE_RE, ' ');
  const m = AMOUNT_RE.exec(rest);
  if (!m) return null;
  const amount = Number((m[2] ?? m[3]).replace(/,/g, ''));
  const currency = canonicalCurrency(m[1] ?? m[4]) ?? '';
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const dir = direction(rest);
  const transfer = TRANSFER_RE.test(rest);
  if (dir === 'unknown' && !transfer) return null;

  const channel: TxChannel = transfer ? 'transfer' : CARD_RE.test(rest) ? 'card' : CASH_RE.test(rest) ? 'cash' : 'other';
  // Structured bank templates (notably DukhanBank/FAWRAN) put the exact
  // counterparty on a dedicated `Sender : ...` line. Prefer that field over
  // the generic prose matcher so Alias, Alias type, and balance fields never
  // become part of the displayed name.
  const labeledSender = pickLabeledSender(rest);
  const counterparty = labeledSender || (channel === 'card' ? cardMerchant : '') || (dir === 'out' ? pickName(rest, TO_RE) || pickName(rest, FROM_RE) : pickName(rest, FROM_RE) || pickName(rest, TO_RE));
  const sender = senderLabel(sms.address);

  return {
    id: `${hash(`${sender}|${sms.date}|${body}`)}`,
    sender,
    last4: extractLast4(body),
    currency: currency || balance?.currency || '',
    amount,
    direction: dir,
    channel,
    counterparty,
    reference: REFERENCE_RE.exec(rest)?.[1] ?? '',
    balanceAfter: balance && Number.isFinite(balance.balance) ? balance.balance : null,
    timestamp: sms.date,
    body: sms.body,
  };
}

/** The list tab a transaction belongs to: money in, money out, or anything the bank did not make clear. */
export type TxTab = 'expenses' | 'income' | 'others';
export const txTab = (t: Pick<BankTransaction, 'direction'>): TxTab => (t.direction === 'in' ? 'income' : t.direction === 'out' ? 'expenses' : 'others');

/** Name to show in a list row; messages that name no one fall back to what kind of movement it was. */
export function txTitle(t: Pick<BankTransaction, 'counterparty' | 'channel' | 'direction'>): string {
  if (t.counterparty) return t.counterparty;
  const way = t.direction === 'in' ? 'CREDIT' : t.direction === 'out' ? 'DEBIT' : '';
  const kind = t.channel === 'transfer' ? 'TRANSFER' : t.channel === 'card' ? 'CARD PAYMENT' : t.channel === 'cash' ? 'CASH' : 'TRANSACTION';
  return way ? `${kind} - ${way}` : kind;
}

export const txAccountKey = (t: Pick<BankTransaction, 'sender' | 'currency'>): string => smsLinkKey(t);

// Android can hand the same bank SMS to the app more than once, with a
// slightly different sender label or a few milliseconds between copies.
// Normalize those fields and group by minute so one bank movement is shown
// once, while two genuinely separate movements still stay separate.
const transactionKey = (t: Pick<BankTransaction, 'sender' | 'timestamp' | 'body'>): string => [
  normalizeSender(t.sender),
  Math.floor(t.timestamp / 60000),
  t.body.replace(/\s+/g, ' ').trim(),
].join('|');

/** Newest first, each message once. */
export function mergeTransactions(existing: BankTransaction[], incoming: BankTransaction[], max = 3000): BankTransaction[] {
  if (incoming.length === 0) return existing;
  const byKey = new Map(existing.map((t) => [transactionKey(t), t]));
  let changed = false;
  for (const t of incoming) {
    if (!byKey.has(transactionKey(t))) { byKey.set(transactionKey(t), t); changed = true; }
  }
  if (!changed) return existing;
  return [...byKey.values()].sort((a, b) => b.timestamp - a.timestamp).slice(0, max);
}

export function parseTransactionBatch(messages: RawSms[]): BankTransaction[] {
  const out: BankTransaction[] = [];
  for (const sms of messages) {
    const tx = parseTransactionSms(sms);
    if (tx) out.push(tx);
  }
  return out;
}

/** Reapply the current parser to cached SMS bodies without creating duplicates. */
export function reparseTransactions(cached: BankTransaction[]): BankTransaction[] {
  return cached.map((old) => {
    const parsed = parseTransactionSms({ address: old.sender, body: old.body, date: old.timestamp });
    return parsed ? { ...parsed, id: old.id } : old;
  }).sort((a, b) => b.timestamp - a.timestamp);
}
