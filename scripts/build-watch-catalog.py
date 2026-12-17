"""Build the portal's online lookup from the CC0 Timepiecepedia reference catalog."""
import csv, hashlib, io, json, sys, urllib.request
from pathlib import Path
from collections import defaultdict

revision = "d37b781c12475cee5dc9a4f270037204590c1575"
source = f"https://raw.githubusercontent.com/timepiecepedia/timepiecepedia-data/{revision}/references.csv"
raw = Path(sys.argv[1]).read_bytes() if len(sys.argv)>1 else urllib.request.urlopen(source, timeout=90).read()
brands = defaultdict(lambda: defaultdict(list))
for row in csv.DictReader(io.StringIO(raw.decode('utf-8-sig'))):
    brand, family, ref, name = [row[k].strip() for k in ('brand','family','reference','name')]
    brand = {'Bvlgari':'Bulgari','Gronefeld':'Grönefeld'}.get(brand,brand)
    if brand and family and ref:
        brands[brand][family].append([ref.split(' (aka:')[0], name or family])

folder = Path(__file__).resolve().parents[1] / 'public' / 'watch-catalog'
folder.mkdir(exist_ok=True)
index = []
for brand, families in sorted(brands.items()):
    payload = json.dumps(sorted(families.items()), ensure_ascii=False, separators=(',',':')).encode()
    slug = hashlib.sha256(payload).hexdigest()[:16]
    (folder/f'{slug}.json').write_bytes(payload)
    index.append(dict(brand=brand, file=slug, count=sum(map(len,families.values()))))
print(len(index),sum(row['count'] for row in index))
(folder/'index.json').write_text(json.dumps(dict(source=source,brands=index),ensure_ascii=False,indent=1),encoding='utf8')
