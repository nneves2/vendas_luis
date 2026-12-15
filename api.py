"""Mapa de Vendas - local server.

Serves the web UI (web/) and a small JSON API over two CSV files that live in a
configurable data folder (e.g. a Google Drive for Desktop folder):

    vendas.csv     one row per sale
    objetivos.csv  sales targets (monthly / yearly)

The CSV files are the source of truth so they can be opened in Excel, synced by
Google Drive and later read by a mobile app.  All values are kept as text
exactly as stored; the UI does the number/date parsing.
"""
import csv
import io
import json
import os
import re
import shutil
import socket
import sys
import threading
import time
import uuid
import webbrowser
from datetime import date, datetime

from flask import Flask, jsonify, request, send_from_directory
from werkzeug.exceptions import HTTPException

APP_NAME = 'VendasLuis'
HOST, PORT = '127.0.0.1', int(os.environ.get('VENDAS_PORT', 5000))
BACKUPS_TO_KEEP = 60  # daily backups per file

VENDAS_COLUMNS = [
    'ID', 'Mes', 'VP', 'VCL', 'VO', 'Cliente_Nome', 'Telemovel_1', 'Telemovel_2', 'Email',
    'Modelo', 'Valor_Venda', 'Nif', 'Data_Encomenda', 'Car', 'Pagamento', 'Chassi', 'Matricula',
    'Data_de_Matricula', 'Data_Entrega', 'Comissao', 'Retoma_Marca_Modelo', 'Retoma_Matricula',
    'Retoma_Valor', 'Financeira', 'Valor_Financiado', 'Periodo', 'Mensalidade', 'Taxa',
    'Contrato_Servicos', 'Obs', 'Retoma_Data_Avaliacao', 'Tipo_Cliente', 'Atividade', 'Aniversario', 'Propulsao',
]
OBJETIVOS_COLUMNS = ['ID', 'Tipo', 'Ano', 'Mes', 'Metrica', 'Categoria', 'Valor', 'Obs', 'Minimo']


def log(level, message):
    line = f"[{datetime.now():%Y-%m-%d %H:%M:%S}] [{level}] {message}"
    if sys.stdout:  # the windowed .exe has no console
        print(line, flush=True)
    try:  # %APPDATA%\VendasLuis\app.log
        path = os.path.join(os.environ.get('APPDATA') or os.path.expanduser('~'), APP_NAME, 'app.log')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        if os.path.exists(path) and os.path.getsize(path) > 1_000_000:
            os.replace(path, path + '.old')
        with open(path, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except OSError:
        pass


# ---------------------------------------------------------------- paths / config

def app_dir():
    """Folder of the .exe when frozen, otherwise of this script."""
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))


def resource_path(relative):
    """Bundled read-only resources (PyInstaller unpacks them to _MEIPASS)."""
    base = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
    return os.path.join(base, relative)


def config_path():
    base = os.environ.get('APPDATA') or os.path.expanduser('~')
    return os.path.join(base, APP_NAME, 'config.json')


def load_config():
    try:
        with open(config_path(), encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return {}


def save_config(cfg):
    os.makedirs(os.path.dirname(config_path()), exist_ok=True)
    with open(config_path(), 'w', encoding='utf-8') as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


class NoFolder(OSError):
    """No data folder chosen yet: the user has to pick one in the app."""


def data_dir():
    """Data folder: env var > saved config. No default: until the user picks a folder
    this returns '' and the app asks for one."""
    folder = os.environ.get('VENDAS_DATA_DIR') or load_config().get('data_dir') or ''
    return os.path.abspath(folder) if folder else ''


def require_dir():
    folder = data_dir()
    if not folder:
        raise NoFolder('Escolha a pasta dos ficheiros de vendas.')
    return folder


# ---------------------------------------------------------------- CSV storage

class FileBusy(Exception):
    pass


class CsvTable:
    """A CSV file treated as a table of string records keyed by ID."""

    def __init__(self, filename, columns):
        self.filename = filename
        self.columns = columns
        self.lock = threading.Lock()

    @property
    def path(self):
        return os.path.join(require_dir(), self.filename)

    def version(self):
        try:
            st = os.stat(self.path)
            return f"{st.st_mtime_ns}-{st.st_size}"
        except OSError:
            return None

    def read(self):
        """Return (header, rows). Missing file -> default header, no rows."""
        if not os.path.exists(self.path):
            return list(self.columns), []
        with open(self.path, 'rb') as f:
            raw = f.read()
        try:
            text = raw.decode('utf-8-sig')
        except UnicodeDecodeError:
            text = raw.decode('cp1252', errors='replace')
        reader = csv.DictReader(io.StringIO(text, newline=''))
        header = [h for h in (reader.fieldnames or []) if h]
        rows = []
        for r in reader:
            rows.append({k: (v if v is not None else '') for k, v in r.items() if k})
        return header or list(self.columns), rows

    def write(self, header, rows):
        """Write all rows. Writes a temp file first, then copies it over the original
        (in place, so Google Drive keeps the same file, its sharing and history)."""
        for col in self.columns:  # make sure the known columns are present
            if col not in header:
                header.append(col)
        for r in rows:
            for k in r:
                if k not in header:
                    header.append(k)
        os.makedirs(os.path.dirname(self.path), exist_ok=True)
        self._backup()
        tmp = self.path + '.tmp'
        with open(tmp, 'w', encoding='utf-8-sig', newline='') as f:
            w = csv.DictWriter(f, fieldnames=header, extrasaction='ignore')
            w.writeheader()
            w.writerows(rows)
        last_error = None
        for _ in range(5):
            try:
                shutil.copyfile(tmp, self.path)
                os.remove(tmp)
                return
            except PermissionError as e:  # Excel or the sync client has the file open
                last_error = e
                time.sleep(0.4)
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise FileBusy(f"Não foi possível gravar {self.filename}: o ficheiro está aberto noutro "
                       f"programa (Excel?). Feche-o e tente de novo. ({last_error})")

    def _backup(self):
        """One copy per day in backup/: when the app opens (POST /api/backup) and before the
        first change of the day. Skipped if the phone app already made today's copy
        (it keeps its own copies in backup_telemovel/: it cannot see the PC's folder)."""
        if not os.path.exists(self.path):
            return
        folder = os.path.join(data_dir(), 'backup')
        stem = os.path.splitext(self.filename)[0]
        name = f"{stem}_{date.today():%Y-%m-%d}.csv"
        target = os.path.join(folder, name)
        if os.path.exists(os.path.join(data_dir(), 'backup_telemovel', name)):
            return
        os.makedirs(folder, exist_ok=True)
        if not os.path.exists(target):
            shutil.copy2(self.path, target)
            log('INFO', f"Backup criado: {target}")
            old = sorted(f for f in os.listdir(folder) if re.fullmatch(rf"{stem}_\d{{4}}-\d{{2}}-\d{{2}}\.csv", f))
            for name in old[:-BACKUPS_TO_KEEP]:
                os.remove(os.path.join(folder, name))

    # -- record operations (each one re-reads the file, so external edits are kept)

    @staticmethod
    def _clean(record):
        out = {}
        for k, v in (record or {}).items():
            if not k or k.startswith('_'):
                continue
            out[k] = '' if v is None else str(v).strip()
        return out

    def create(self, record):
        with self.lock:
            header, rows = self.read()
            rec = self._clean(record)
            if not rec.get('ID') or any(r.get('ID') == rec['ID'] for r in rows):
                rec['ID'] = str(uuid.uuid4())
            rows.append(rec)
            self.write(header, rows)
            return rec

    def update(self, rid, record):
        with self.lock:
            header, rows = self.read()
            for r in rows:
                if r.get('ID') == rid:
                    changes = self._clean(record)
                    changes.pop('ID', None)
                    r.update(changes)
                    self.write(header, rows)
                    return r
            return None

    def delete(self, rid):
        with self.lock:
            header, rows = self.read()
            kept = [r for r in rows if r.get('ID') != rid]
            if len(kept) == len(rows):
                return False
            self.write(header, kept)
            return True

    def ensure_ids(self):
        """Give an ID to rows that have none (e.g. rows typed directly in Excel)."""
        with self.lock:
            header, rows = self.read()
            missing = [r for r in rows if not r.get('ID')]
            if not missing:
                return 0
            for r in missing:
                r['ID'] = str(uuid.uuid4())
            if 'ID' not in header:
                header.insert(0, 'ID')
            self.write(header, rows)
            return len(missing)


TABLES = {
    'vendas': CsvTable('vendas.csv', VENDAS_COLUMNS),
    'objetivos': CsvTable('objetivos.csv', OBJETIVOS_COLUMNS),
}


def conflict_files():
    """Copies created by Google Drive / Excel when two people edit at once."""
    try:
        names = os.listdir(data_dir())
    except OSError:
        return []
    pattern = re.compile(r"^(vendas|objetivos).*(\(\d+\)|conflict|conflito).*\.csv$", re.I)
    return sorted(n for n in names if pattern.match(n))


# ---------------------------------------------------------------- web app

app = Flask(__name__, static_folder=None)
WEB_DIR = resource_path('web')


@app.errorhandler(Exception)
def handle_exception(e):
    if isinstance(e, HTTPException):
        return jsonify({'success': False, 'error': e.description}), e.code
    if isinstance(e, NoFolder):
        return jsonify({'success': False, 'error': str(e), 'no_folder': True}), 409
    if isinstance(e, FileBusy):
        log('ERROR', str(e))
        return jsonify({'success': False, 'error': str(e)}), 423
    import traceback
    traceback.print_exc()
    return jsonify({'success': False, 'error': str(e)}), 500


@app.get('/api/status')
def status():
    folder = data_dir()
    return jsonify({
        'success': True,
        'data_dir': folder,
        'data_dir_exists': bool(folder) and os.path.isdir(folder),
        'files': {name: {'exists': bool(folder) and os.path.exists(t.path), 'version': t.version()}
                  for name, t in TABLES.items()},
        'conflicts': conflict_files(),
    })


@app.get('/api/config')
def get_config():
    return jsonify({'success': True, 'data_dir': data_dir(), 'env_override': bool(os.environ.get('VENDAS_DATA_DIR'))})


@app.post('/api/config')
def set_config():
    folder = (request.get_json(silent=True) or {}).get('data_dir', '').strip()
    if not folder or not os.path.isdir(folder):
        return jsonify({'success': False, 'error': 'A pasta não existe.'}), 400
    cfg = load_config()
    cfg['data_dir'] = os.path.abspath(folder)
    save_config(cfg)
    log('INFO', f"Pasta de dados: {cfg['data_dir']}")
    return status()


@app.post('/api/config/browse')
def browse_folder():
    """Open a native folder picker on this computer."""
    picked = ''
    if WINDOW is not None:  # running inside the app window
        import webview
        result = WINDOW.create_file_dialog(webview.FOLDER_DIALOG, directory=data_dir() or os.path.expanduser('~'))
        picked = result[0] if result else ''
    else:
        import tkinter
        from tkinter import filedialog
        root = tkinter.Tk()
        root.withdraw()
        root.attributes('-topmost', True)
        picked = filedialog.askdirectory(initialdir=data_dir() or os.path.expanduser('~'), title='Pasta dos ficheiros de vendas')
        root.destroy()
    return jsonify({'success': True, 'data_dir': os.path.abspath(picked) if picked else ''})


def _table(name):
    table = TABLES.get(name)
    if table is None:
        from flask import abort
        abort(404, 'Tabela desconhecida')
    return table


@app.post('/api/backup')
def daily_backup():
    """Daily copy of the data files (the app calls this when it opens)."""
    if not data_dir():
        return jsonify({'success': True})
    try:
        for table in TABLES.values():
            with table.lock:
                table._backup()
    except OSError as e:
        log('ERROR', f"Cópia de segurança falhou: {e}")
        return jsonify({'success': False, 'error': f"Cópia de segurança falhou: {e}"}), 500
    return jsonify({'success': True})


@app.get('/api/<name>')
def list_records(name):
    table = _table(name)
    if name == 'vendas':
        added = table.ensure_ids()
        if added:
            log('INFO', f"IDs atribuídos a {added} linhas sem ID")
    header, rows = table.read()
    return jsonify({'success': True, 'columns': header, 'data': rows, 'version': table.version()})


@app.post('/api/<name>')
def create_record(name):
    table = _table(name)
    rec = table.create(request.get_json(silent=True) or {})
    log('INFO', f"{name}: criado {rec['ID']}")
    return jsonify({'success': True, 'record': rec, 'version': table.version()})


@app.put('/api/<name>/<rid>')
def update_record(name, rid):
    table = _table(name)
    rec = table.update(rid, request.get_json(silent=True) or {})
    if rec is None:
        return jsonify({'success': False, 'error': 'Registo não encontrado (pode ter sido apagado por outra pessoa).'}), 404
    log('INFO', f"{name}: atualizado {rid}")
    return jsonify({'success': True, 'record': rec, 'version': table.version()})


@app.delete('/api/<name>/<rid>')
def delete_record(name, rid):
    table = _table(name)
    if not table.delete(rid):
        return jsonify({'success': False, 'error': 'Registo não encontrado.'}), 404
    log('INFO', f"{name}: apagado {rid}")
    return jsonify({'success': True, 'version': table.version()})


@app.get('/')
def index():
    return send_from_directory(WEB_DIR, 'index.html')


@app.get('/env.js')
def env_js():
    """Tells the UI it runs in the PC app (files through this server, not Google Drive)."""
    return app.response_class("window.VENDAS_MODE = 'local';\n", mimetype='text/javascript',
                              headers={'Cache-Control': 'no-store'})


@app.get('/<path:filename>')
def static_files(filename):
    return send_from_directory(WEB_DIR, filename)  # only files of the web/ folder


# ---------------------------------------------------------------- startup

WINDOW = None  # pywebview window, when available


def port_in_use():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        return s.connect_ex((HOST, PORT)) == 0


def run_server():
    app.run(host=HOST, port=PORT, debug=False, use_reloader=False, threaded=True)


def main():
    url = f"http://{HOST}:{PORT}"
    use_browser = '--browser' in sys.argv
    if port_in_use():  # already running: just show it
        webbrowser.open(url)
        return
    log('INFO', f"Pasta de dados: {data_dir() or '(por escolher)'}")
    threading.Thread(target=run_server, daemon=True).start()
    if not use_browser:
        global WINDOW
        try:
            import webview  # native app window (pip install pywebview)
            webview.settings['ALLOW_DOWNLOADS'] = True  # Exportar Excel (off by default in pywebview)
            WINDOW = webview.create_window('Mapa de Vendas', url, width=1360, height=900, min_size=(900, 600),
                                           maximized=True, text_select=True)  # text can be selected and copied
            webview.start()  # returns when the window is closed; the server thread dies with the process
            return
        except Exception as e:  # missing package or WebView2 runtime -> use the browser
            WINDOW = None
            log('ERROR', f"Janela da aplicação indisponível ({type(e).__name__}: {e}); a usar o browser")
    log('INFO', f"A abrir {url} no browser")
    webbrowser.open(url)
    while True:  # keep the server running (Ctrl+C in a console; Task Manager for the windowed .exe)
        time.sleep(3600)


if __name__ == '__main__':
    main()
