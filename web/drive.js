'use strict';
/* Google Drive file backend for the phone / browser version (see storage.js).
 *
 * - Sign-in: Google Identity Services token client, scope drive.file
 *   (the app only sees the files the user picks, nothing else in the Drive).
 * - The user picks vendas.csv and objetivos.csv once with the Google Picker; their
 *   Drive IDs are remembered on the device. Access granted on one device works on the
 *   others too: after signing in, the files are found automatically.
 * - Files are overwritten in place (same file, same sharing), so the PC copy synced by
 *   Google Drive for desktop stays the same file.
 * - Backups: Drive keeps the previous versions of each file; the first save of each day
 *   is marked "keep forever" (Drive > file > Manage versions).
 *
 * Needs web/config.js: window.VENDAS_GOOGLE = { clientId, apiKey, appId }.
 */
(function () {
    const SCOPE = 'https://www.googleapis.com/auth/drive.file';
    const API = 'https://www.googleapis.com/drive/v3';
    const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
    const LS_KEY = 'mapaVendas.drive';
    const FILES = ['vendas.csv', 'objetivos.csv'];

    function loadScript(src) {
        return new Promise((resolve, reject) => {
            if (document.querySelector(`script[src="${src}"]`)) return resolve();
            const s = document.createElement('script');
            s.src = src; s.async = true;
            s.onload = resolve;
            s.onerror = () => reject(new Error('Sem ligação à internet (não foi possível contactar a Google).'));
            document.head.appendChild(s);
        });
    }
    const waitFor = (test, ms = 10000) => new Promise((resolve, reject) => {
        const t0 = Date.now();
        (function poll() {
            if (test()) return resolve();
            if (Date.now() - t0 > ms) return reject(new Error('A Google não respondeu. Tente de novo.'));
            setTimeout(poll, 50);
        })();
    });

    /** Thrown when the user has to do something (sign in, pick files). app.js shows the gate. */
    class NeedsSetup extends Error {
        constructor(step, message) { super(message); this.step = step; }
    }

    class DriveBackend {
        constructor(cfg = window.VENDAS_GOOGLE || {}) {
            this.cfg = cfg;
            this.folderPicker = 'drive';
            this.saved = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
            this.saved.files = this.saved.files || {};
            this._keepNext = {};
            this._pending = null;
            this._updateName();
        }

        _updateName() {
            this.name = 'Google Drive' + (this.saved.folderName ? ' › ' + this.saved.folderName : '');
        }
        _save() {
            localStorage.setItem(LS_KEY, JSON.stringify(this.saved));
            this._updateName();
        }
        _token() {
            return this.saved.token && this.saved.expires > Date.now() + 60000 ? this.saved.token : null;
        }

        // ------------------------------------------------------------ setup (sign in, pick files)
        /** null when ready, else { step, message } describing what the user must do */
        async setupState() {
            const c = this.cfg;
            if (!c.clientId || !c.apiKey || !c.appId) {
                return { step: 'config', message: 'Falta a configuração Google (ID de cliente, chave de API e número do projeto em config.js). Ver instructions.txt, secção 4.' };
            }
            if (!this._token()) {
                return { step: 'login', message: 'Inicie sessão com a conta Google onde está a pasta Vendas.' };
            }
            if (!this.saved.files['vendas.csv']) {
                await this._findGrantedFiles();
                if (!this.saved.files['vendas.csv']) {
                    return { step: 'pick', message: 'Escolha os ficheiros vendas.csv e objetivos.csv na pasta Vendas do seu Google Drive (toque nos dois e depois em "Selecionar").' };
                }
            }
            return null;
        }

        /** Runs the action for a step. Must be called from a tap/click (opens Google windows). */
        async setupAction(step) {
            if (step === 'login') return this.signIn();
            if (step === 'pick') return this.pickFiles();
        }

        async _initAuth() {
            if (this.tokenClient) return;
            await loadScript('https://accounts.google.com/gsi/client');
            await waitFor(() => window.google && google.accounts && google.accounts.oauth2);
            this.tokenClient = google.accounts.oauth2.initTokenClient({
                client_id: this.cfg.clientId,
                scope: SCOPE,
                callback: r => {
                    const p = this._pending; this._pending = null;
                    if (!p) return;
                    if (r.error) return p.reject(new Error('Início de sessão recusado: ' + r.error));
                    this.saved.token = r.access_token;
                    this.saved.expires = Date.now() + (Number(r.expires_in) || 3600) * 1000;
                    this.saved.consented = true;
                    this._save();
                    p.resolve();
                },
                error_callback: e => {
                    const p = this._pending; this._pending = null;
                    if (p) p.reject(new Error(e && e.type === 'popup_closed' ? 'Início de sessão cancelado.' : 'Não foi possível iniciar sessão (' + ((e && e.type) || 'erro') + ').'));
                },
            });
        }

        async prepare() {                 // load Google scripts early, so the tap opens the popup at once
            if (this.cfg.clientId) await this._initAuth().catch(() => {});
        }

        signIn() {
            if (!this.tokenClient) return this._initAuth().then(() => this.signIn());
            return new Promise((resolve, reject) => {
                this._pending = { resolve, reject };
                this.tokenClient.requestAccessToken({ prompt: this.saved.consented ? '' : 'consent' });
            });
        }

        signOut() {
            const token = this.saved.token;
            if (token && window.google && google.accounts) google.accounts.oauth2.revoke(token, () => {});
            localStorage.removeItem(LS_KEY);
            this.saved = { files: {} };
            this._updateName();
        }

        /** Files already granted to this app (e.g. picked on another device) */
        async _findGrantedFiles() {
            const q = encodeURIComponent(`trashed=false and (${FILES.map(n => `name='${n}'`).join(' or ')})`);
            const r = await this._fetch(`${API}/files?q=${q}&fields=files(id,name,parents,modifiedTime)&orderBy=modifiedTime desc&pageSize=20&includeItemsFromAllDrives=true&supportsAllDrives=true`);
            const { files = [] } = await r.json();
            const vendas = files.find(f => f.name === 'vendas.csv');
            if (!vendas) return;
            const folderId = (vendas.parents || [])[0];
            const obj = files.find(f => f.name === 'objetivos.csv' && (f.parents || [])[0] === folderId);
            this.saved.files = { 'vendas.csv': { id: vendas.id } };
            if (obj) this.saved.files['objetivos.csv'] = { id: obj.id };
            this.saved.folderId = folderId;
            this.saved.folderName = await this._folderName(folderId);
            this._save();
        }

        async _folderName(id) {
            if (!id) return '';
            try {
                const r = await this._fetch(`${API}/files/${id}?fields=name&supportsAllDrives=true`);
                return r.ok ? (await r.json()).name : '';
            } catch { return ''; }
        }

        async pickFiles() {
            const token = this._token();
            if (!token) throw new NeedsSetup('login', 'Inicie sessão primeiro.');
            await loadScript('https://apis.google.com/js/api.js');
            await waitFor(() => window.gapi);
            await new Promise((resolve, reject) => gapi.load('picker', { callback: resolve, onerror: () => reject(new Error('Não foi possível abrir o Google Drive.')) }));
            const P = google.picker;
            return new Promise((resolve, reject) => {
                // Three tabs, browsable from the top: My Drive, Shared with me, Shared drives.
                const csvView = label => {
                    const v = new P.DocsView(P.ViewId.DOCS)
                        .setIncludeFolders(true)
                        .setSelectFolderEnabled(false)
                        .setMode(P.DocsViewMode.LIST)
                        .setMimeTypes('text/csv,application/vnd.ms-excel,text/plain');
                    if (v.setLabel) v.setLabel(label);
                    return v;
                };
                const picker = new P.PickerBuilder()
                    .addView(csvView('O meu disco').setParent('root'))
                    .addView(csvView('Partilhados comigo').setOwnedByMe(false))
                    .addView(csvView('Drives partilhados').setEnableDrives(true))
                    .enableFeature(P.Feature.MULTISELECT_ENABLED)
                    .enableFeature(P.Feature.SUPPORT_DRIVES)
                    .setOAuthToken(token)
                    .setDeveloperKey(this.cfg.apiKey)
                    .setAppId(this.cfg.appId)
                    .setLocale('pt-PT')
                    .setTitle('Escolha vendas.csv e objetivos.csv')
                    .setCallback(async data => {
                        const action = data[P.Response.ACTION];
                        if (action === P.Action.CANCEL) return reject(new Error('Nenhum ficheiro escolhido.'));
                        if (action !== P.Action.PICKED) return;
                        const docs = data[P.Response.DOCUMENTS] || [];
                        const byName = n => docs.find(d => String(d[P.Document.NAME]).toLowerCase() === n);
                        const vendas = byName('vendas.csv') || docs.find(d => /venda/i.test(d[P.Document.NAME]));
                        if (!vendas) return reject(new Error('Escolha pelo menos o ficheiro vendas.csv.'));
                        const obj = byName('objetivos.csv');
                        this.saved.files = { 'vendas.csv': { id: vendas[P.Document.ID] } };
                        if (obj) this.saved.files['objetivos.csv'] = { id: obj[P.Document.ID] };
                        this.saved.folderId = vendas[P.Document.PARENT_ID] || this.saved.folderId;
                        this.saved.folderName = await this._folderName(this.saved.folderId);
                        this._save();
                        resolve({ data_dir: this.name });
                    })
                    .build();
                picker.setVisible(true);
            });
        }

        // ------------------------------------------------------------ file backend (used by FileStore)
        async _fetch(url, options = {}) {
            const token = this._token();
            if (!token) throw new NeedsSetup('login', 'A sessão Google terminou. Inicie sessão de novo.');
            let r;
            try {
                r = await fetch(url, { ...options, headers: { Authorization: 'Bearer ' + token, ...(options.headers || {}) } });
            } catch {
                throw new Error('Sem ligação à internet.');
            }
            if (r.status === 401) {
                this.saved.token = null; this._save();
                throw new NeedsSetup('login', 'A sessão Google terminou. Inicie sessão de novo.');
            }
            return r;
        }
        async _check(r, what) {
            if (r.ok) return r;
            let msg = `${r.status}`;
            try { msg = (await r.json()).error.message; } catch { /* not JSON */ }
            throw new Error(`Google Drive (${what}): ${msg}`);
        }
        _id(file) { return (this.saved.files[file] || {}).id; }

        async readText(file) {
            const id = this._id(file);
            if (!id) return null;
            const r = await this._fetch(`${API}/files/${id}?alt=media&supportsAllDrives=true`);
            if (r.status === 404) return null;
            await this._check(r, 'ler ' + file);
            const buf = await r.arrayBuffer();
            try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { return new TextDecoder('windows-1252').decode(buf); }
        }

        async version(file) {
            const id = this._id(file);
            if (!id) return null;
            const r = await this._fetch(`${API}/files/${id}?fields=version,trashed&supportsAllDrives=true`);
            if (r.status === 404) return null;
            await this._check(r, 'ver ' + file);
            const meta = await r.json();
            return meta.trashed ? null : String(meta.version);
        }

        async writeText(file, text) {
            const blob = new Blob([text], { type: 'text/csv' });
            const id = this._id(file);
            if (id) {   // overwrite in place
                const keep = this._keepNext[file] ? 'true' : 'false';
                const r = await this._fetch(`${UPLOAD}/files/${id}?uploadType=media&keepRevisionForever=${keep}&supportsAllDrives=true`, { method: 'PATCH', body: blob });
                await this._check(r, 'gravar ' + file);
                this._keepNext[file] = false;
                return;
            }
            // new file (e.g. objetivos.csv the first time) next to vendas.csv
            const meta = { name: file, mimeType: 'text/csv', parents: this.saved.folderId ? [this.saved.folderId] : undefined };
            const form = new FormData();
            form.append('metadata', new Blob([JSON.stringify(meta)], { type: 'application/json' }));
            form.append('file', blob);
            const r = await this._fetch(`${UPLOAD}/files?uploadType=multipart&fields=id&supportsAllDrives=true`, { method: 'POST', body: form });
            await this._check(r, 'criar ' + file);
            this.saved.files[file] = { id: (await r.json()).id };
            this._save();
        }

        /** Daily backup = keep the version Drive makes on the next save forever */
        async backup(file) {
            const day = new Date().toISOString().slice(0, 10);
            this.saved.keptDay = this.saved.keptDay || {};
            if (this.saved.keptDay[file] === day) return;   // once a day per file (Drive allows 200 kept versions)
            this._keepNext[file] = true;
            this.saved.keptDay[file] = day;
            this._save();
        }

        async available() { return navigator.onLine !== false; }
        async conflicts() { return []; }   // the PC app checks the folder for conflict copies
    }

    window.DriveBackend = DriveBackend;
    window.NeedsSetup = NeedsSetup;
})();
