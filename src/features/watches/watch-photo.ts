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
      'https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrnamespace=6&gsrlimit=1&prop=imageinfo&iiprop=url&iiurlwidth=1200&format=json&origin=*' +
      '&gsrsearch=' + encodeURIComponent(query + ' watch');
    cache.set(
      query,
      fetch(url)
        .then((response) => (response.ok ? response.json() : null))
        .then((data) => {
          const page = data?.query?.pages ? Object.values(data.query.pages)[0] as { imageinfo?: { thumburl?: string; url?: string }[] } : null;
          return page?.imageinfo?.[0]?.thumburl ?? page?.imageinfo?.[0]?.url ?? null;
        })
        .catch(() => null),
    );
  }
  return cache.get(query)!;
}

/** Wikimedia originals can be several megabytes and are often refused; the 1200px thumbnail of the same file is not. */
export function thumbnailUrl(url?: string | null) {
  if (!url) return null;
  const match = url.match(/^(https:\/\/upload\.wikimedia\.org\/wikipedia\/commons)\/(?!thumb\/)([0-9a-f]\/[0-9a-f]{2})\/([^/]+)$/i);
  return match ? `${match[1]}/thumb/${match[2]}/${match[3]}/1200px-${match[3]}` : url;
}
