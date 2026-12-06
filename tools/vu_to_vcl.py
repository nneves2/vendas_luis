"""Convert the old VU category to VCL, in the data folder (vendas.csv and objetivos.csv).

    python tools/vu_to_vcl.py "G:/My Drive/vendas_luis"            # report only (changes nothing)
    python tools/vu_to_vcl.py "G:/My Drive/vendas_luis" --apply    # write, after saving a copy of each file

vendas.csv:    a VU value moves to VCL (added to it, if the sale has both) and the VU column is removed.
objetivos.csv: Categoria VU -> VCL.
Close the app (or at least don't save in it) while applying.
"""
import csv
import io
import os
import shutil
import sys
from datetime import datetime


def num(v):
    try:
        return float(str(v or '').strip().replace(',', '.') or 0)
    except ValueError:
        return 0.0


def read(path):
    with open(path, 'rb') as f:
        text = f.read().decode('utf-8-sig')
    reader = csv.DictReader(io.StringIO(text, newline=''))
    return list(reader.fieldnames or []), list(reader)


def write(path, header, rows):
    backup = path[:-4] + f"_antes_vu_vcl_{datetime.now():%Y%m%d_%H%M%S}.csv"
    shutil.copy2(path, backup)
    with open(path, 'w', encoding='utf-8-sig', newline='') as f:
        w = csv.DictWriter(f, fieldnames=header, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)
    print(f"  gravado; cópia do original: {backup}")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    folder, apply = sys.argv[1], '--apply' in sys.argv

    path = os.path.join(folder, 'vendas.csv')
    header, rows = read(path)
    moved = 0
    if 'VU' in header:
        for r in rows:
            vu = num(r.get('VU'))
            if vu:
                total = num(r.get('VCL')) + vu
                r['VCL'] = str(int(total)) if total.is_integer() else str(total)
                moved += 1
            r.pop('VU', None)
        header = [h for h in header if h != 'VU']
    print(f"vendas.csv: {len(rows)} linhas, {moved} com VU passadas para VCL"
          + ('' if moved or 'VU' in read(path)[0] else ' (já não tem coluna VU)'))
    if apply and 'VU' in read(path)[0]:
        write(path, header, rows)

    path = os.path.join(folder, 'objetivos.csv')
    if os.path.exists(path):
        header, rows = read(path)
        changed = [r for r in rows if (r.get('Categoria') or '').strip().upper() == 'VU']
        for r in changed:
            r['Categoria'] = 'VCL'
        print(f"objetivos.csv: {len(changed)} objetivo(s) VU passados para VCL")
        if apply and changed:
            write(path, header, rows)

    if not apply:
        print("\nNada foi gravado. Para aplicar: acrescente --apply")


if __name__ == '__main__':
    main()
