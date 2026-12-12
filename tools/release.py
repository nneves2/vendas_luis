"""Build the PC app and put it where it is used.

    .venv\\Scripts\\python tools\\release.py            # build + copy
    .venv\\Scripts\\python tools\\release.py --no-build # copy the exe already in dist\\

1. Builds dist\\MapaVendas <versão>.exe (the version is APP_VERSION in web/app.js: bump it first).
2. Copies it to the Desktop and to the Google Drive app folder.
3. Sends the older "MapaVendas *.exe" on the Desktop to the Recycle Bin (skipped, with a
   message, if that copy is open). The older versions in Google Drive are kept.
"""
import glob
import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DRIVE_FOLDER = r'G:\My Drive\vendas_luis'


def version():
    text = open(os.path.join(ROOT, 'web', 'app.js'), encoding='utf-8').read()
    return re.search(r"APP_VERSION = '([^']+)'", text).group(1)


def desktop():
    out = subprocess.run(['powershell', '-NoProfile', '-Command', "[Environment]::GetFolderPath('Desktop')"],
                         capture_output=True, text=True).stdout.strip()
    return out or os.path.join(os.path.expanduser('~'), 'Desktop')


def recycle(path):
    cmd = ("Add-Type -AssemblyName Microsoft.VisualBasic; "
           "[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:F, 'OnlyErrorDialogs', 'SendToRecycleBin')")
    r = subprocess.run(['powershell', '-NoProfile', '-Command', cmd], env={**os.environ, 'F': path},
                       capture_output=True, text=True)
    return r.returncode == 0


def main():
    v = version()
    name = f'MapaVendas {v}.exe'
    exe = os.path.join(ROOT, 'dist', name)
    if '--no-build' not in sys.argv:
        print(f'A criar {name}…')
        r = subprocess.run([sys.executable, '-m', 'PyInstaller', '--noconfirm', '--clean', 'vendas.spec'],
                           cwd=ROOT, capture_output=True, text=True)
        if r.returncode != 0 or not os.path.exists(exe):
            print(r.stdout[-2000:], r.stderr[-2000:])
            sys.exit('A criação do .exe falhou.')
    for folder in (desktop(), DRIVE_FOLDER):
        if not os.path.isdir(folder):
            print(f'  {folder}: pasta não encontrada (Google Drive desligado?) - não copiado')
            continue
        shutil.copy2(exe, os.path.join(folder, name))
        print(f'  copiado para {folder}')
        if folder == DRIVE_FOLDER:
            continue  # older versions stay in Google Drive
        for old in glob.glob(os.path.join(folder, 'MapaVendas *.exe')):
            if os.path.basename(old) == name:
                continue
            ok = recycle(old)
            print(f'    {os.path.basename(old)}: ' + ('enviado para a Reciclagem' if ok else 'não removido (está aberto?)'))
    print(f'Versão {v} pronta.')


if __name__ == '__main__':
    main()
