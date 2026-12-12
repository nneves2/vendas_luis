# Mapa de Vendas

Desktop app to record car sales, follow monthly/yearly **targets** and commissions.
The data lives in plain **CSV files in a folder you choose** (e.g. a Google Drive
folder), so it can be opened in Excel, shared, and later used by a mobile app.

## Run

```bash
python -m venv .venv
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python api.py            # opens the app window
.venv\Scripts\python api.py --browser  # or: open it in the browser instead
```

On first run, click the folder chip at the top right and pick the data folder
(the one with `vendas.csv`). The choice is saved in `%APPDATA%\VendasLuis\config.json`.
`VENDAS_DATA_DIR` overrides it (handy for testing on a copy).

## Build the .exe

```bash
.venv\Scripts\python tools\release.py    # -> dist\MapaVendas <versão>.exe, copied to the Desktop and G:\My Drive\vendas_luis
```

The version is `APP_VERSION` in `web/app.js` (2.01, 2.02, …): bump it for every release. It is shown in
*Pasta de dados* (PC and phone) and names the exe; older `MapaVendas *.exe` on the Desktop go to the Recycle Bin; the ones in Google Drive are kept.

## Data folder

| File | Content |
|---|---|
| `vendas.csv` | one row per sale (`ID` is a UUID; `Mes` empty = sale still open) |
| `objetivos.csv` | targets: `Tipo` (Mensal/Anual), `Ano`, `Mes` (1-12, empty = every month), `Metrica` (unidades/faturacao/comissao), `Categoria` (Total/VP/VU/VCL/VO), `Valor` |
| `backup/` | automatic daily copy before the first change of the day (last 60 kept) |

Formats: UTF-8 with BOM, comma separator, dates `dd/mm/yyyy`, decimals with a dot,
`Taxa` as a fraction (0.069 = 6.9%). **Units** = VP + VU + VCL + VO of each row.

Rows added directly in Excel get an `ID` automatically the next time the app loads.
If Google Drive creates conflict copies (`vendas (1).csv`), the app shows a warning.

## Project layout

| Path | |
|---|---|
| `api.py` | local server: stores records in the CSVs, serves `web/` |
| `web/` | the whole UI and all the calculations (index.html, app.js, style.css) |
| `web/storage.js` | storage layer: `LocalServerStore` (PC, via api.py) or `FileStore` + a file backend (phone: Google Drive). Same CSV rules as api.py |
| `web/drive.js` | Google Drive backend: sign-in (drive.file scope), Google Picker, read/overwrite files in place, daily "keep forever" versions |
| `web/config.js` | Google Cloud client ID / API key / project number (not secrets) |
| `web/env.js` | `VENDAS_MODE`: `'drive'` when hosted; api.py answers `'local'` instead |
| `web/manifest.webmanifest`, `web/sw.js` | installable phone app (PWA) and offline app shell |
| `.github/workflows/pages.yml` | publishes `web/` to GitHub Pages on every push to main (no data there) |
| `instructions.txt` | setup guide for the end user (Portuguese): Drive folder, PC app, phone |
| `tools/release.py` | builds the exe and copies it to the Desktop and the Drive folder (see Build) |
| `tools/vu_to_vcl.py` | one-off: moves the old VU category to VCL in `vendas.csv` / `objetivos.csv` (report-only unless `--apply`) |
| `tools/repair_data.py` | fixes garbled accents / spaces in an existing `vendas.csv` (report-only unless `--apply`) |
| `vendas.spec` | PyInstaller build |

## API

`GET /api/status` · `GET|POST /api/config` · `GET|POST /api/vendas` · `PUT|DELETE /api/vendas/<ID>` ·
same for `/api/objetivos`.
