# -*- mode: python ; coding: utf-8 -*-
# Build:  .venv\Scripts\python tools\release.py   (or: pyinstaller vendas.spec  ->  dist\MapaVendas <versão>.exe)
# The web UI (web/) is bundled inside the exe; the CSV files stay in the data folder.

import re
VERSION = re.search(r"APP_VERSION = '([^']+)'", open('web/app.js', encoding='utf-8').read()).group(1)   # one version number, in web/app.js

a = Analysis(
    ['api.py'],
    pathex=[],
    binaries=[],
    datas=[('web', 'web')],
    hiddenimports=[],
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=['pandas', 'numpy', 'matplotlib'],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name=f'MapaVendas {VERSION}',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=True,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,          # runs in its own window (pywebview); closing it stops the app
    icon='web/icon.ico',    # drawn by tools/make_icon.py
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
