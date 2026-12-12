'use strict';
/* Storage layer.
 *
 * The app (app.js) only talks to a "store":
 *     status()                       -> { data_dir, data_dir_exists, files: {vendas, objetivos}, conflicts }
 *     list(table)                    -> { data, version }
 *     create(table, record)          -> { record, version }
 *     update(table, id, changes)     -> { record, version }
 *     remove(table, id)              -> { version }
 *     getConfig() / setConfig(dir) / browse()   (choosing the data folder)
 *     capabilities                   -> { folderPicker: 'local' | 'drive' }
 *
 * Two implementations:
 *   LocalServerStore  PC app: the Python server (api.py) reads/writes the CSVs.
 *   FileStore         works on any "file backend" with readText / writeText / version.
 *                     The phone app will use it with a Google Drive backend; MemoryBackend
 *                     is used for tests. It applies exactly the same rules as api.py.
 */

// ============================================================ CSV (same dialect as Python's csv module)
const Csv = {
    /** text -> { header, rows } ; rows are objects of strings */
    parse(text) {
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        const records = [];
        let row = [], field = '', i = 0, quoted = false;
        const n = text.length;
        while (i < n) {
            const ch = text[i];
            if (quoted) {
                if (ch === '"') {
                    if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
                    quoted = false; i++; continue;
                }
                field += ch; i++; continue;
            }
            if (ch === '"' && field === '') { quoted = true; i++; continue; }
            if (ch === ',') { row.push(field); field = ''; i++; continue; }
            if (ch === '\r' || ch === '\n') {
                row.push(field); field = '';
                records.push(row); row = [];
                i += (ch === '\r' && text[i + 1] === '\n') ? 2 : 1;
                continue;
            }
            field += ch; i++;
        }
        if (field !== '' || row.length) { row.push(field); records.push(row); }

        const nonEmpty = records.filter(r => !(r.length === 1 && r[0] === '')); // blank lines are skipped
        if (!nonEmpty.length) return { header: [], rows: [] };
        const rawHeader = nonEmpty[0];
        const header = rawHeader.filter(h => h);
        const rows = nonEmpty.slice(1).map(r => {
            const o = {};
            rawHeader.forEach((h, idx) => { if (h) o[h] = r[idx] ?? ''; });
            return o;
        });
        return { header, rows };
    },

    /** header + rows -> text with BOM and \r\n line ends (what api.py writes) */
    stringify(header, rows) {
        const cell = v => {
            const s = v === null || v === undefined ? '' : String(v);
            return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        };
        const lines = [header.map(cell).join(',')];
        for (const r of rows) lines.push(header.map(h => cell(r[h])).join(','));
        return '﻿' + lines.join('\r\n') + '\r\n';
    },
};

const TABLE_FILES = {
    vendas: {
        file: 'vendas.csv',
        columns: ['ID', 'Mes', 'VP', 'VCL', 'VO', 'Cliente_Nome', 'Telemovel_1', 'Telemovel_2', 'Email',
            'Modelo', 'Valor_Venda', 'Nif', 'Data_Encomenda', 'Car', 'Pagamento', 'Chassi', 'Matricula',
            'Data_de_Matricula', 'Data_Entrega', 'Comissao', 'Retoma_Marca_Modelo', 'Retoma_Matricula',
            'Retoma_Valor', 'Financeira', 'Valor_Financiado', 'Periodo', 'Mensalidade', 'Taxa',
            'Contrato_Servicos', 'Obs', 'Retoma_Data_Avaliacao', 'Tipo_Cliente', 'Atividade', 'Aniversario', 'Propulsao'],
    },
    objetivos: {
        file: 'objetivos.csv',
        columns: ['ID', 'Tipo', 'Ano', 'Mes', 'Metrica', 'Categoria', 'Valor', 'Obs', 'Minimo'],
    },
};

function newId() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
        const r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
}

// ============================================================ PC: Python server
class LocalServerStore {
    constructor(base = '/api/') {
        this.base = base;
        this.capabilities = { folderPicker: 'local' };
    }
    async _call(path, options = {}) {
        const res = await fetch(this.base + path, {
            headers: { 'Content-Type': 'application/json' },
            ...options,
            body: options.body ? JSON.stringify(options.body) : undefined,
        });
        let data = {};
        try { data = await res.json(); } catch { /* not JSON */ }
        if (!res.ok || data.success === false) throw new Error(data.error || `Erro ${res.status}`);
        return data;
    }
    status() { return this._call('status'); }
    list(table) { return this._call(table); }
    create(table, record) { return this._call(table, { method: 'POST', body: record }); }
    update(table, id, changes) { return this._call(`${table}/${encodeURIComponent(id)}`, { method: 'PUT', body: changes }); }
    remove(table, id) { return this._call(`${table}/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
    getConfig() { return this._call('config'); }
    setConfig(dir) { return this._call('config', { method: 'POST', body: { data_dir: dir } }); }
    browse() { return this._call('config/browse', { method: 'POST' }); }
    dailyBackup() { return this._call('backup', { method: 'POST' }); }

    /** No default folder: until one is chosen (or if it disappeared) the app asks for it. */
    async setupState() {
        const st = await this.status();
        if (!st.data_dir) return { step: 'folder', message: 'Escolha a pasta onde estão os ficheiros vendas.csv e objetivos.csv.' };
        if (!st.data_dir_exists) return { step: 'folder', message: `A pasta ${st.data_dir} não foi encontrada. Escolha a pasta dos ficheiros de vendas.` };
        return null;
    }
    async setupAction(step) {
        if (step !== 'folder') return;
        const r = await this.browse();
        if (r.data_dir) await this.setConfig(r.data_dir);
    }
}

// ============================================================ any file backend (Drive, memory, …)
/* A backend provides:
 *   name                          shown in the UI (e.g. "Google Drive › Vendas")
 *   async readText(file)          -> string, or null if the file doesn't exist
 *   async writeText(file, text)   create or overwrite (in place: keep the same file)
 *   async version(file)           -> string that changes whenever the file changes, or null
 *   async backup(file, name)      optional: copy file to backup/<name>
 *   async conflicts()             optional: names of conflict copies
 *   async available()             optional: false if the folder can't be reached
 */
class FileStore {
    constructor(backend) {
        this.backend = backend;
        this.capabilities = { folderPicker: backend.folderPicker || 'none' };
        this._queue = Promise.resolve();   // one operation at a time
        this._backedUp = new Set();
    }
    _serial(fn) {
        const run = this._queue.then(fn, fn);
        this._queue = run.catch(() => {});
        return run;
    }
    _spec(table) {
        const spec = TABLE_FILES[table];
        if (!spec) throw new Error('Tabela desconhecida');
        return spec;
    }
    _clean(record) {
        const out = {};
        for (const [k, v] of Object.entries(record || {})) {
            if (!k || k.startsWith('_')) continue;
            out[k] = v === null || v === undefined ? '' : String(v).trim();
        }
        return out;
    }
    async _read(table) {
        const spec = this._spec(table);
        const text = await this.backend.readText(spec.file);
        if (text === null) return { header: spec.columns.slice(), rows: [] };
        const parsed = Csv.parse(text);
        return { header: parsed.header.length ? parsed.header : spec.columns.slice(), rows: parsed.rows };
    }
    async _write(table, header, rows) {
        const spec = this._spec(table);
        for (const c of spec.columns) if (!header.includes(c)) header.push(c);
        for (const r of rows) for (const k of Object.keys(r)) if (!header.includes(k)) header.push(k);
        await this._backup(spec.file);
        await this.backend.writeText(spec.file, Csv.stringify(header, rows));
    }
    async _backup(file) {
        // one copy per file per day, before the first change of the day
        if (!this.backend.backup) return;
        const day = new Date().toISOString().slice(0, 10);
        const key = file + day;
        if (this._backedUp.has(key)) return;
        if ((await this.backend.version(file)) === null) return;
        await this.backend.backup(file, `${file.replace(/\.csv$/, '')}_${day}.csv`);
        this._backedUp.add(key);
    }
    async _version(table) { return this.backend.version(this._spec(table).file); }

    async status() {
        const files = {};
        for (const [table, spec] of Object.entries(TABLE_FILES)) {
            const version = await this.backend.version(spec.file);
            files[table] = { exists: version !== null, version };
        }
        return {
            data_dir: this.backend.name,
            data_dir_exists: this.backend.available ? await this.backend.available() : true,
            files,
            conflicts: this.backend.conflicts ? await this.backend.conflicts() : [],
        };
    }

    list(table) {
        return this._serial(async () => {
            const { header, rows } = await this._read(table);
            const missing = rows.filter(r => !r.ID);
            if (missing.length && table === 'vendas') {    // rows typed in Excel get an ID
                missing.forEach(r => { r.ID = newId(); });
                if (!header.includes('ID')) header.unshift('ID');
                await this._write(table, header, rows);
            }
            return { columns: header, data: rows, version: await this._version(table) };
        });
    }

    create(table, record) {
        return this._serial(async () => {
            const { header, rows } = await this._read(table);
            const rec = this._clean(record);
            if (!rec.ID || rows.some(r => r.ID === rec.ID)) rec.ID = newId();
            rows.push(rec);
            await this._write(table, header, rows);
            return { record: rec, version: await this._version(table) };
        });
    }

    update(table, id, changes) {
        return this._serial(async () => {
            const { header, rows } = await this._read(table);
            const row = rows.find(r => r.ID === id);
            if (!row) throw new Error('Registo não encontrado (pode ter sido apagado noutro dispositivo).');
            const clean = this._clean(changes);
            delete clean.ID;
            Object.assign(row, clean);
            await this._write(table, header, rows);
            return { record: row, version: await this._version(table) };
        });
    }

    remove(table, id) {
        return this._serial(async () => {
            const { header, rows } = await this._read(table);
            const kept = rows.filter(r => r.ID !== id);
            if (kept.length === rows.length) throw new Error('Registo não encontrado.');
            await this._write(table, header, kept);
            return { version: await this._version(table) };
        });
    }

    async getConfig() { return { data_dir: this.backend.name, env_override: false }; }
    async setConfig() { return this.status(); }   // the choice is made in browse()
    async browse() { return this.backend.pickFiles ? this.backend.pickFiles() : { data_dir: '' }; }
    /** Dated copy of the data files, once a day (when the backend can make one) */
    dailyBackup() { return this.backend.dailyBackup ? this._serial(() => this.backend.dailyBackup()) : Promise.resolve(); }

    // sign-in / file choice, when the backend needs it (Google Drive)
    async setupState() { return this.backend.setupState ? this.backend.setupState() : null; }
    async setupAction(step) { return this.backend.setupAction(step); }
    async prepare() { if (this.backend.prepare) await this.backend.prepare(); }
    get canSignOut() { return !!this.backend.signOut; }
    signOut() { this.backend.signOut(); }
}

/** In-memory backend: tests, demos. */
class MemoryBackend {
    constructor(files = {}) {
        this.name = 'Memória (teste)';
        this.files = { ...files };
        this.versions = {};
        this.backups = {};
        this._n = 0;
    }
    async readText(f) { return f in this.files ? this.files[f] : null; }
    async writeText(f, text) { this.files[f] = text; this.versions[f] = String(++this._n); }
    async version(f) { return f in this.files ? (this.versions[f] || '0') : null; }
    async backup(f, name) { this.backups[name] = this.files[f]; }
}

/** Pick the store for where the app is running. */
function createStore() {
    const params = new URLSearchParams(location.search);
    if (params.get('backend') === 'memory') return new FileStore(new MemoryBackend(window.__memoryFiles || {}));
    // PC app: api.py serves env.js with VENDAS_MODE = 'local'; the hosted copy says 'drive'
    if (window.VENDAS_MODE === 'local') return new LocalServerStore();
    return new FileStore(new window.DriveBackend());
}

window.Storage_ = { Csv, LocalServerStore, FileStore, MemoryBackend, createStore, TABLE_FILES };
