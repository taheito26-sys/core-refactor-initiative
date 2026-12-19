import { useEffect, useState } from 'react';
import { Watch } from 'lucide-react';
import { findWatchPhoto, knownWatchPhoto, thumbnailUrl } from './watch-photo';

type Subject = { brand: string; model: string; reference?: string | null; photo_url?: string | null };

/** Shows the saved photo, then the bundled one, then a live Commons lookup, and finally a plain watch icon. */
export function WatchPhoto({ item, className = 'wi-photo' }: { item: Subject; className?: string }) {
  const [sources, setSources] = useState<string[]>(() =>
    [thumbnailUrl(item.photo_url), knownWatchPhoto(item.brand, item.model)].filter(Boolean) as string[],
  );
  const [index, setIndex] = useState(0);
  const [searched, setSearched] = useState(false);
  const label = `${item.brand} ${item.model}`;
  const exhausted = index >= sources.length;

  useEffect(() => {
    if (!exhausted || searched) return;
    setSearched(true);
    let live = true;
    void findWatchPhoto(item.brand, item.model, item.reference || undefined)
      .then((found) => found ?? findWatchPhoto(item.brand, item.model))
      .then((found) => {
        if (live && found && !sources.includes(found)) setSources((list) => [...list, found]);
      });
    return () => {
      live = false;
    };
  }, [exhausted, searched, item.brand, item.model, item.reference, sources]);

  if (exhausted)
    return (
      <span className={className} role="img" aria-label={label} style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: 'hsl(var(--muted-foreground))' }}>
        <Watch size={26} aria-hidden="true" />
      </span>
    );
  return (
    <img
      className={className}
      src={sources[index]}
      alt={label}
      title={label}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setIndex((i) => i + 1)}
    />
  );
}
