const cache = new Map<string, Promise<string | null>>();

export const knownWatchPhoto = (brand: string, model: string) => {
  const key = `${brand} ${model}`.toLowerCase();
  const files: Record<string, string> = {
    'rolex cosmograph daytona': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/ef/Rolex_Cosmograph_Daytona_Panda.jpg/250px-Rolex_Cosmograph_Daytona_Panda.jpg',
    'omega speedmaster moonwatch': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/15/Speedmaster_%2823456608783%29.jpg/250px-Speedmaster_%2823456608783%29.jpg',
    'cartier santos de cartier': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/79/Cartier_Santos_wristwatch.jpg/250px-Cartier_Santos_wristwatch.jpg',
    'audemars piguet royal oak': 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/05/Audemars_Piguet_Royal_Oak_ref._15202.jpg/250px-Audemars_Piguet_Royal_Oak_ref._15202.jpg',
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
          return page?.imageinfo?.[0]?.thumburl ?? page?.imageinfo?.[0]?.url ?? null;
        })
        .catch(() => null),
    );
  }
  return cache.get(query)!;
}
