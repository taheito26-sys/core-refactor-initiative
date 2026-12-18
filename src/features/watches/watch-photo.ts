const cache = new Map<string, Promise<string | null>>();

export const knownWatchPhoto = (brand: string, model: string) => {
  const key = `${brand} ${model}`.toLowerCase();
  const files: Record<string, string> = {
    'rolex cosmograph daytona': '/watch-photos/rolex-daytona-panda.jpg',
    'omega speedmaster moonwatch': '/watch-photos/omega-speedmaster.jpg',
    'cartier santos de cartier': '/watch-photos/cartier-santos.jpg',
    'audemars piguet royal oak': '/watch-photos/ap-royal-oak.jpg',
  };
  return files[key] ?? null;
};

/** Resolves a model-specific, openly licensed reference image from Wikimedia Commons. */
export function findWatchPhoto(brand: string, model: string, reference?: string) {
  const query = [brand, model, reference].filter(Boolean).join(' ');
  if (!query) return Promise.resolve(null);
  if (!cache.has(query)) {
    const url =
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=1&prop=imageinfo&iiprop=url&iiurlwidth=480&format=json&origin=*' +
      '&gsrsearch=' + encodeURIComponent(query + ' watch');
    cache.set(
      query,
      fetch(url)
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          const page = data?.query?.pages ? Object.values(data.query.pages)[0] as { imageinfo?: { thumburl?: string; url?: string }[] } : null;
          return page?.imageinfo?.[0]?.url ?? page?.imageinfo?.[0]?.thumburl ?? null;
        })
        .catch(() => null),
    );
  }
  return cache.get(query)!;
}
