export type Lang = 'en' | 'ar';

export interface ThemeDef {
  bg: string;
  panel: string;
  panel2: string;
  panel3: string;
  text: string;
  muted: string;
  muted2: string;
  line: string;
  line2: string;
  brand: string;
  brand2: string;
  brand3: string;
  good: string;
  bad: string;
  warn: string;
  sidebarBg: string;
  topbarBg: string;
  cardBg: string;
  inputBg: string;
  hoverCard: string;
  glow: string;
  /** Profit-trend bars on the home page; the profit colour (good) when unset. */
  chartBar?: string;
  /** Profit-trend volume line; the brand colour when unset. */
  chartLine?: string;
  /** The home page's cash card; the warning colour when unset. */
  cashTone?: string;
}

export interface LayoutDef {
  id: string;
  name: string;
  desc: string;
  font: string;
  fontMono: string;
  radius: string;
  radiusSm: string;
  radiusLg: string;
  shadow: string;
  swatches: string[];
  themes: Record<string, ThemeDef>;
  /** font-weight for labels, headings, badges. Default '900' */
  fontWeightUi?: string;
  /** font-weight for large numeric values. Default '800' */
  fontWeightVal?: string;
  /** letter-spacing for uppercase labels. Default '.5px' */
  labelTracking?: string;
  /** letter-spacing for numeric values. Default '-.3px' */
  valTracking?: string;
  /** opacity multiplier (0–1) for decorative card ornament blob. Default '1' */
  cardOrnament?: string;
}

export interface AppSettings {
  layout: string;
  theme: string;
  range: 'today' | '7d' | '30d' | 'this_month' | 'last_month' | 'all';
  currency: 'QAR' | 'EGP' | 'USDT';
  /** Preferred base fiat currency for new records (QAR or EGP) */
  baseFiatCurrency: 'QAR' | 'EGP';
  language: 'en' | 'ar';
  /** Colour palette of the customer portal's phone pages: emerald, gold, ocean or navy. */
  portalPalette?: 'emerald' | 'gold' | 'ocean' | 'navy' | 'violet';
  searchQuery: string;
  lowStockThreshold: number;
  priceAlertThreshold: number;
  allowInvalidTrades: boolean;
  ledgerFont: string;
  ledgerFontSize: number;
  fontVisionProfile: string;
  autoFontDisable: boolean;
  autoBackup: boolean;
  logsEnabled: boolean;
  logLevel: 'error' | 'warn' | 'info';
}

export interface LogEntry {
  id: string;
  ts: number;
  level: 'error' | 'warn' | 'info';
  message: string;
  detail?: string;
}