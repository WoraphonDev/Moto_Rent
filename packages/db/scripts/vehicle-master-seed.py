# -*- coding: utf-8 -*-
"""
สร้างข้อมูลตั้งต้นของข้อมูลหลักรุ่นรถ (ADR 0004 ขั้น 2) จาก docs/data/vehicle-master-2026-12-02.json
กติกาที่เจ้าของเลือก (2 ธ.ค. 2569):
  - ชื่อที่เปลี่ยนตามปี = รุ่นเดียว (FAMILY ด้านล่าง) · ปีรุ่นเก็บที่รถแต่ละคัน
  - ซีซีเก็บเป็นรุ่นซีซี: ตัวเลขในชื่อรุ่น ถ้าใกล้ซีซีจริง (±12%) ไม่อย่างนั้นปัดเป็นขั้น 5 (<250) / 10
  - แบรนด์ที่แยกรุ่นย่อยละเอียด (Vespa ฯลฯ) = ตระกูลรุ่น
ใช้: python3 -I packages/db/scripts/vehicle-master-seed.py docs/data/vehicle-master-2026-12-02.json > out.sql
"""
import json
import re
import sys

src = json.load(open(sys.argv[1], encoding='utf-8'))

# ชื่อเดิม → ชื่อตระกูลรุ่น (ที่ไม่อยู่ในนี้ = ใช้ชื่อเดิม)
FAMILY = {
    'Honda': {
        'Click 125': 'Click 125', 'Click125i': 'Click 125', 'Click 150i': 'Click 150', 'Click160': 'Click 160',
        'PCX160': 'PCX 160', 'PCX 160 e:HEV': 'PCX 160', 'PCX150': 'PCX 150', 'PCX HYBRID': 'PCX 150',
        'ADV160': 'ADV 160', 'ADV150': 'ADV 150', 'ADV350': 'ADV 350',
        'SCOOPY': 'Scoopy', 'Scoopy i': 'Scoopy', 'LEAD125': 'Lead 125',
        'Forza350': 'Forza 350', 'Forza 300': 'Forza 300', 'FORZA750': 'Forza 750',
        'Wave110': 'Wave 110', 'Wave110i': 'Wave 110', 'Wave125': 'Wave 125', 'Wave125i': 'Wave 125',
        'Grom': 'Grom (MSX125)', 'MSX125SF': 'Grom (MSX125)', 'Dax125': 'Dax 125',
        'CBR250RR SP': 'CBR250RR', 'CB150R Exmotion': 'CB150R', 'CRF250RALLY': 'CRF250 Rally',
        'Rebel500': 'Rebel 500', 'TRANSALP': 'Transalp', 'X-ADV750': 'X-ADV 750',
    },
    'Yamaha': {
        'GRAND FILANO HYBRID': 'Grand Filano', 'Grand Filano': 'Grand Filano',
        'Fino 125': 'Fino', 'Fino': 'Fino', 'AEROX': 'Aerox', 'FAZZIO': 'Fazzio', 'QBIX': 'QBIX', 'FINN': 'Finn',
        'EXCITER 155': 'Exciter', 'Exciter 150': 'Exciter', 'Spark 115i': 'Spark 115', 'Spark LX': 'Spark 115',
        'Mio125i': 'Mio 125', 'LEXi 125 VVA': 'Lexi 125', 'TRICITY': 'Tricity 125', 'TRICITY 155': 'Tricity 155',
    },
    'Suzuki': {'Smash Fi 115 “Plus”': 'Smash 115', 'Burgman Street': 'Burgman Street 125'},
    'Vespa': {
        'LX 125 i-Get ABS': 'LX 125', 'LX 150 i-Get ABS': 'LX 150', 'S 125 i-Get': 'S 125', 'S 150 i-Get ABS': 'S 150',
        'Primavera 150 i-Get ABS': 'Primavera 150', 'Primavera S 150 i-Get ABS': 'Primavera 150',
        'Primavera 180 i-Get ABS': 'Primavera 180', 'Primavera S 180 i-Get ABS': 'Primavera 180',
        'Sprint 125 i-Get ABS': 'Sprint 125', 'Sprint 150 i-Get ABS': 'Sprint 150', 'Sprint S 150 i-Get ABS': 'Sprint 150',
        'Sprint Tech 150 i-Get ABS': 'Sprint 150', 'Sprint 180 i-Get ABS': 'Sprint 180', 'Sprint S 180 i-Get ABS': 'Sprint 180',
        'Sprint Tech 180 i-Get ABS': 'Sprint 180', 'GTS Super Sport 150 i-Get ABS': 'GTS 150',
        'GTS 300 HPE': 'GTS 300', 'GTS Super Tech 300 HPE': 'GTS 300', 'GTV 300 HPE': 'GTV 300',
    },
    'Lambretta': {'V200 GP': 'V200', 'X300 GP': 'X300', 'X300 GT': 'X300', 'X300 Casa': 'X300', 'G350 Series 3': 'G350'},
    'GPX': {
        'Drone 4 Valves': 'Drone 150', 'Drone': 'Drone 150', 'DZ3 Plus': 'DZ3', 'POPZ 110': 'Popz 110',
        'Legend 150Fi': 'Legend 150', 'Demon 150GR FI': 'Demon 150GR', 'GR200R Dacorsa2': 'Demon GR200R',
        'Legend250 Brighton': 'Legend 250', 'Legend250 TWIN III': 'Legend 250',
    },
    'Zontes': {'350D': '350', '350E': '350', '368D': '368', '368E': '368', '368G': '368', '368K': '368'},
}
CATEGORY = {'scooter': 'scooter', 'underbone': 'moped', 'underbone-moped': 'moped', 'moped': 'moped', 'big-scooter': 'big_scooter',
            'big_scooter': 'big_scooter', 'motorcycle': 'motorcycle', 'ATV': 'atv', 'atv': 'atv', 'electric': 'electric'}
# ชื่อรุ่นที่มีตัวเลขแต่ไม่ใช่ซีซี · แหล่งไม่บอกซีซี = เว้นว่าง (ทีมงานเติมทีหลังได้)
NOT_CC_NAMES = {('Vespa', '946')}
BRAND_ORDER = ['Honda', 'Yamaha', 'Suzuki', 'Kawasaki', 'Vespa', 'Lambretta', 'GPX', 'Zontes', 'AJ EV']


def cc_class(name, cc, category, brand=''):
    if category == 'electric':
        return None
    if (brand, name) in NOT_CC_NAMES:
        return None
    nums = [int(n) for n in re.findall(r'(?<!\d)(\d{2,4})(?!\d)', name)]
    if cc:
        for n in nums:
            if abs(n - cc) <= cc * 0.12:
                return n
        # รุ่นซีซีที่ใช้เรียก: ต่ำกว่า 250 ปัดทีละ 5 (114→115 · 156.9→155) · ตั้งแต่ 250 ปัดทีละ 50 (755→750 · 776→800)
        step = 5 if cc < 250 else 50
        return int(round(cc / step) * step)
    # ไม่มีซีซีจากแหล่ง: ใช้ตัวเลขในชื่อ (Vespa Sprint 150 ฯลฯ) ถ้าดูเป็นซีซี
    for n in nums:
        if 50 <= n <= 1500:
            return n
    return None


def q(s):
    return "'" + s.replace("'", "''") + "'"


families = {}
for b in src['brands']:
    brand = b['brand']
    fam_map = FAMILY.get(brand, {})
    for m in b['models']:
        fam = fam_map.get(m['name'], m['name'])
        key = (brand, fam.lower())
        cat = CATEGORY[m.get('category') or 'scooter']
        cur = m.get('status') != 'discontinued'
        f = families.setdefault(key, {'brand': brand, 'name': fam, 'cats': [], 'ccs': [], 'current': False, 'src': None, 'members': []})
        f['members'].append(m['name'])
        f['cats'].append(cat)
        if m.get('cc'):
            f['ccs'].append((cur, float(m['cc'])))
        if cur and not f['current']:
            f['current'] = True
            f['src'] = m.get('source') or f['src']
        if not f['src']:
            f['src'] = m.get('source')

rows = []
for (brand, _), f in families.items():
    cat = max(set(f['cats']), key=f['cats'].count)
    # ซีซีของรุ่นล่าสุด (ยังขาย) ก่อน
    ccs = sorted(f['ccs'], key=lambda x: (not x[0]))
    cc = ccs[0][1] if ccs else None
    rows.append((brand, f['name'], cat, cc_class(f['name'], cc, cat, brand), not f['current'], f['src'], f['members']))

brands = [b for b in BRAND_ORDER if any(r[0] == b for r in rows)] + sorted({r[0] for r in rows} - set(BRAND_ORDER))
out = ['-- ข้อมูลตั้งต้น: สร้างจาก packages/db/scripts/vehicle-master-seed.py · แหล่ง docs/data/vehicle-master-2026-12-02.json']
out.append('INSERT INTO platform.vehicle_brands (name, sort_order) VALUES\n  ' + ',\n  '.join(f'({q(b)}, {(i + 1) * 10})' for i, b in enumerate(brands)) + ';')
out.append('--> statement-breakpoint')
vals = []
for brand, name, cat, cc, disc, url, members in sorted(rows, key=lambda r: (brands.index(r[0]), r[4], r[1].lower())):
    vals.append(
        f"((SELECT id FROM platform.vehicle_brands WHERE name = {q(brand)}), {q(name)}, {q(cat)}, {cc if cc is not None else 'NULL'}, "
        f"{'true' if disc else 'false'}, {q(url) if url else 'NULL'})  -- {', '.join(members)}"
    )
out.append('INSERT INTO platform.vehicle_models (brand_id, name, category, cc_class, discontinued, source_url) VALUES\n  ' + ',\n  '.join(
    v.replace(')  --', '),  --', 1) if i < len(vals) - 1 else v.replace(')  --', ');  --', 1) for i, v in enumerate(vals)
))
print('\n'.join(out))
print(f'-- {len(brands)} แบรนด์ · {len(rows)} รุ่น (จาก {sum(len(b["models"]) for b in src["brands"])} ชื่อในแหล่ง)', file=sys.stderr)
