"""Repair vendas.csv: broken accents, stray spaces, "1.0"-style numbers.

    python tools/repair_data.py PATH/vendas.csv            # report only (changes nothing)
    python tools/repair_data.py PATH/vendas.csv --apply    # write, after saving a copy

What it fixes
  * accents garbled by an old UTF-8 -> Latin-1 conversion ("GONÃ\x87ALVES" -> "GONÇALVES")
  * non-breaking spaces and leading/trailing spaces
  * NIF / phone numbers: keeps digits (and a leading +) only
  * "1.0" -> "1" in VP, VU, VCL, VO, Comissao, Periodo
It only lists (never deletes) rows that look like tests or a header row copied as data.
Close the app (or at least don't save in it) while applying.
"""
import csv
import io
import re
import shutil
import sys
from datetime import datetime

INT_LIKE = ['VP', 'VU', 'VCL', 'VO', 'Comissao', 'Periodo']
DIGITS_ONLY = ['Nif', 'Telemovel_1', 'Telemovel_2']


def fix_mojibake(s):
    """Re-decode 2-char sequences like 'Ã§' / 'Ã\\x87' that are UTF-8 bytes read as Latin-1/CP1252."""
    if not re.search('[ÂÃ]', s):
        return s
    out, i = [], 0
    while i < len(s):
        ch = s[i]
        if ch in 'ÂÃ' and i + 1 < len(s):
            nxt = s[i + 1]
            try:
                second = nxt.encode('cp1252')
            except UnicodeEncodeError:
                second = bytes([ord(nxt)]) if ord(nxt) < 256 else b''
            try:
                decoded = (ch.encode('latin-1') + second).decode('utf-8') if second else None
            except UnicodeDecodeError:
                decoded = None
            if decoded:
                out.append(decoded)
                i += 2
                continue
        out.append(ch)
        i += 1
    return ''.join(out)


def clean(col, v):
    new = fix_mojibake(v).replace('�', '').replace(' ', ' ').replace('\t', ' ')
    new = re.sub(r' {2,}', ' ', new).strip()
    if col in DIGITS_ONLY and new:
        compact = re.sub(r'\.0$', '', new.replace(' ', ''))
        if re.fullmatch(r'\+?\d+', re.sub(r'[^\d+]', '', compact)) and len(re.sub(r'\D', '', compact)) <= 13:
            new = re.sub(r'[^\d+]', '', compact)  # one number with junk around it; two numbers are left alone
    if col in INT_LIKE and re.fullmatch(r'-?\d+\.0+', new):
        new = new.split('.')[0]
    return new


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    path, apply = sys.argv[1], '--apply' in sys.argv
    with open(path, 'rb') as f:
        text = f.read().decode('utf-8-sig')
    reader = csv.DictReader(io.StringIO(text, newline=''))
    header, rows = reader.fieldnames, list(reader)

    changes, samples = 0, {}
    for r in rows:
        for col in header:
            old = r.get(col) or ''
            new = clean(col, old)
            if new != old:
                changes += 1
                samples.setdefault(col, []).append((old, new))
                r[col] = new

    print(f"{len(rows)} linhas, {changes} células a corrigir")
    for col, items in samples.items():
        print(f"  {col}: {len(items)}  ex.: " + ' | '.join(f"{a!r} -> {b!r}" for a, b in items[:2]))

    still = [r.get('Cliente_Nome') for r in rows if re.search('[ÂÃ][\u0080-¿]', ' '.join(r.values()))]
    if still:
        print(f"\nAinda com caracteres estranhos (rever à mão): {len(still)}", still[:10])

    suspicious = [r for r in rows if re.fullmatch(r'(?i)\s*(test\w*|teste.*|nome)\s*', r.get('Cliente_Nome') or '')]
    if suspicious:
        print("\nLinhas que parecem testes / cabeçalhos (não são apagadas — apague-as na app se for o caso):")
        for r in suspicious:
            print(f"  ID={r.get('ID')}  Mes={r.get('Mes')!r}  Cliente={r.get('Cliente_Nome')!r}  Modelo={r.get('Modelo')!r}")

    if not apply:
        print("\nNada foi gravado. Para aplicar: acrescente --apply")
        return
    backup = path[:-4] + f"_antes_reparacao_{datetime.now():%Y%m%d_%H%M%S}.csv"
    shutil.copy2(path, backup)
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=header)
        w.writeheader()
        w.writerows(rows)
    print(f"\nGravado. Cópia do original: {backup}")


if __name__ == '__main__':
    main()
