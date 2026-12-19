import { useState, useEffect, useId, useMemo } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { findWatchPhoto } from './watch-photo';
import { WatchScanButton } from './WatchScanButton';

export type Selection = { brand: string; model: string; reference: string; photoUrl?: string };
type Brand = { brand: string; file: string; count: number };
type Family = [string, [string, string][]];
type Option = { label: string; detail: string; value: Partial<Selection>; key: string };
const aliases: Record<string, string> = {
  Rolex: 'رولكس',
  Cartier: 'كارتييه',
  'Patek Philippe': 'باتيك فيليب',
  Omega: 'أوميغا اوميغا',
  'Audemars Piguet': 'أوديمار بيغيه اوديمار',
  'Richard Mille': 'ريتشارد ميل',
  Tudor: 'تيودور',
  Hublot: 'هوبلو',
  Breitling: 'بريتلينغ',
  'Vacheron Constantin': 'فاشرون كونستانتين',
};
const normalize = (value: string) =>
  value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f\u064b-\u065f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]/g, '');
/** Bolds the part of an option that the merchant has typed. */
function marked(text: string, query: string) {
  const q = query.trim();
  const at = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + q.length)}</mark>
      {text.slice(at + q.length)}
    </>
  );
}
const cache = new Map<string, Promise<unknown>>();
function lookup<T>(file: string) {
  if (!cache.has(file))
    cache.set(
      file,
      fetch('/watch-catalog/' + file + '.json')
        .then((r) => {
          if (!r.ok) throw Error('Catalog unavailable');
          return r.json();
        })
        .catch((error) => {
          cache.delete(file);
          throw error;
        }),
    );
  return cache.get(file) as Promise<T>;
}

export function WatchLookup({
  value,
  onChange,
  referenceName = 'reference',
}: {
  value?: Selection;
  onChange?: (v: Selection) => void;
  referenceName?: string;
}) {
  const ar = useT().isRTL;
  const t = (en: string, arabic: string) => (ar ? arabic : en);
  const [local, setLocal] = useState<Selection>({ brand: '', model: '', reference: '' });
  const current = value ?? local;
  const [brands, setBrands] = useState<Brand[]>([]);
  const [catalog, setCatalog] = useState<{ file: string; families: Family[] }>();
  const [error, setError] = useState(false);
  const [focus, setFocus] = useState<keyof Selection | null>(null);
  const [limit, setLimit] = useState(20);
  const [highlight, setHighlight] = useState(-1);
  const id = useId();
  const selected = brands.find(
    (b) => normalize(b.brand) === normalize(current.brand) && current.brand.trim(),
  );
  const file = selected?.file;
  useEffect(() => {
    let active = true;
    lookup<{ brands: Brand[] }>('index')
      .then((x) => {
        if (active) setBrands(x.brands);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!file) return;
    let active = true;
    setError(false);
    lookup<Family[]>(file)
      .then((families) => {
        if (active) setCatalog({ file, families });
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [file]);
  function update(next: Partial<Selection>) {
    const v = { ...current, ...next };
    setLocal(v);
    onChange?.(v);
    setLimit(20);
    setHighlight(-1);
  }
  const options = useMemo(() => {
    const t = (en: string, arabic: string) => (ar ? arabic : en);
    if (!focus) return [];
    const q = normalize(current[focus]);
    if (focus === 'brand')
      return brands
        .filter((b) => normalize(b.brand).includes(q) || normalize(aliases[b.brand] ?? '').includes(q))
        .sort((a, b) => Number(normalize(b.brand).startsWith(q)) - Number(normalize(a.brand).startsWith(q)))
        .map((b) => ({
          key: b.brand,
          label: b.brand,
          detail: b.count + ' ' + t('references', 'مرجع'),
          value: { brand: b.brand, model: '', reference: '' },
        }));
    if (!file || catalog?.file !== file) return [];
    const families: Option[] = [],
      variants: Option[] = [];
    for (const [family, refs] of catalog.families) {
      const matches = normalize(family).includes(q);
      if (focus === 'model' && matches)
        families.push({
          key: family,
          label: family,
          detail: refs.length + ' ' + t('references', 'مرجع'),
          value: { model: family, reference: '' },
        });
      if (focus === 'model' && !q) continue;
      for (const [reference, name] of refs) {
        if (
          focus === 'reference' &&
          current.model &&
          ![family, name].some((v) => normalize(v).includes(normalize(current.model)))
        )
          continue;
        if (![reference, name, family].some((v) => normalize(v).includes(q))) continue;
        variants.push({
          key: family + reference + variants.length,
          label: reference,
          detail: name,
          value: { model: family, reference },
        });
      }
    }
    return [...families, ...variants];
  }, [focus, current, brands, catalog, file, ar]);
  function choose(o: Option) {
    update(o.value);
    if (o.value.reference && o.value.model) {
      void findWatchPhoto(current.brand || String(o.value.brand || ''), String(o.value.model), o.value.reference).then((photoUrl) => {
        if (photoUrl) update({ photoUrl });
      });
    }
    setFocus(null);
  }
  return (
    <>
      <WatchScanButton
        onRead={(w) =>
          update({
            brand: w.brand || current.brand,
            model: w.found ? w.model : w.brand ? w.model : current.model,
            reference: w.reference,
          })
        }
      />
      {(['brand', 'model', 'reference'] as const).map((key, i) => {
        const opened = focus === key;
        const title = [t('Brand', 'العلامة'), t('Model', 'الموديل'), t('Reference', 'المرجع')][i];
        const loading = !error && (key === 'brand' ? !brands.length : file && catalog?.file !== file);
        return (
          <div className="wl-field" key={key} data-field={key} data-filled={current[key].trim() ? 'true' : 'false'}>
            <label htmlFor={id + key}>
              {title}
              {current[key].trim() && <Check size={13} aria-hidden className="wl-tick" />}
            </label>
            <div className="relative">
              <input
                role="combobox"
                id={id + key}
                name={key === 'reference' ? referenceName : key}
                required={i < 2}
                autoComplete="off"
                placeholder={['Rolex', 'Daytona', '126500LN'][i]}
                value={current[key]}
                aria-expanded={opened}
                aria-autocomplete="list"
                aria-controls={opened ? id + 'list' : undefined}
                aria-activedescendant={opened && highlight >= 0 ? id + 'opt' + highlight : undefined}
                onFocus={(e) => {
                  setFocus(key);
                  setLimit(20);
                  setHighlight(-1);
                  e.target.select();
                }}
                onBlur={() => setFocus(null)}
                onChange={(e) => {
                  setFocus(key);
                  update(
                    key === 'brand'
                      ? { brand: e.target.value, model: '', reference: '' }
                      : key === 'model'
                        ? { model: e.target.value, reference: '' }
                        : { reference: e.target.value },
                  );
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setFocus(null);
                    return;
                  }
                  if (e.key === 'Enter' && opened && options[highlight]) {
                    e.preventDefault();
                    choose(options[highlight]);
                    return;
                  }
                  if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
                  e.preventDefault();
                  setFocus(key);
                  const n = Math.min(
                    options.length - 1,
                    Math.max(0, highlight + (e.key === 'ArrowDown' ? 1 : -1)),
                  );
                  setHighlight(n);
                  setLimit(Math.max(limit, n + 1));
                  requestAnimationFrame(() =>
                    document.getElementById(id + 'opt' + n)?.scrollIntoView({ block: 'nearest' }),
                  );
                }}
              />
              {current[key].trim() ? (
                <Check size={16} aria-hidden className="wl-done pointer-events-none absolute end-2 top-1/2 -translate-y-1/2" />
              ) : (
                <ChevronDown
                  size={15}
                  aria-hidden
                  className="pointer-events-none absolute end-2 top-1/2 -translate-y-1/2"
                />
              )}
            </div>
            {opened && (
              <div
                className="wl-options"
                role="listbox"
                id={id + 'list'}
                aria-label={title}
                onScroll={(e) => {
                  const el = e.currentTarget;
                  if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) setLimit((l) => l + 30);
                }}
              >
                {!!options.length && (
                  <div className="wl-head">
                    {options.length} {t('results', 'نتيجة')}
                  </div>
                )}
                {!options.length && (
                  <p>
                    {loading
                      ? t('Searching catalog…', 'جارٍ البحث…')
                      : error
                        ? t('Catalog unavailable. Enter manually.', 'الكتالوج غير متاح. أدخل يدوياً.')
                        : t('No match. You can enter your own.', 'لا توجد نتيجة، يمكنك الإدخال يدوياً.')}
                  </p>
                )}
                {options.slice(0, limit).map((o, n) => (
                  <button
                    type="button"
                    tabIndex={-1}
                    key={o.key}
                    role="option"
                    aria-label={o.label + ' ' + o.detail}
                    id={id + 'opt' + n}
                    aria-selected={highlight === n}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(o)}
                  >
                    <span className="wl-badge" aria-hidden>
                      {o.value.reference ? '#' : (o.label.trim()[0] ?? '?').toUpperCase()}
                    </span>
                    <span className="wl-text">
                      <bdi>{marked(o.label, current[key])}</bdi>
                      <small>{o.detail}</small>
                    </span>
                    {normalize(o.label) === normalize(current[key]) && <Check size={15} aria-hidden className="wl-picked" />}
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}
