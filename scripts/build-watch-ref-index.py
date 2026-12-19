"""Build one compact reference-number index from the catalog files, so a scanned reference finds its brand and model."""
import json, re
from pathlib import Path

folder = Path(__file__).resolve().parents[1] / 'public' / 'watch-catalog'
brands = json.loads((folder / 'index.json').read_text(encoding='utf8'))['brands']
key = lambda r: re.sub(r'[^a-z0-9]', '', r.lower())
refs = {}
for b, brand in enumerate(brands):
    for family, rows in json.loads((folder / f"{brand['file']}.json").read_text(encoding='utf8')):
        for ref, _name in rows:
            k = key(ref)
            if len(k) < 4:
                continue
            entry = [b, family, ref]
            if k not in refs:
                refs[k] = entry
            elif isinstance(refs[k][0], list):
                refs[k].append(entry)
            elif refs[k] != entry:
                refs[k] = [refs[k], entry]
(folder / 'ref-index.json').write_text(
    json.dumps(dict(brands=[b['brand'] for b in brands], refs=refs), ensure_ascii=False, separators=(',', ':')), encoding='utf8')
print(len(refs))
