'use strict';
/* Mapa de Vendas — front end.
 * All business logic (parsing, totals, targets) lives here, in the browser, so the
 * same code can later run in a mobile app that reads the CSVs from Google Drive.
 * The server only stores records (see api.py). */

// ============================================================ constants
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const MESES_CURTO = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const CATS = ['VP', 'VCL', 'VO'];   // one category per sale card (the old VU counts as VCL)
const PROPULSOES = ['Gasolina', 'Diesel', 'Híbrido', 'Híbrido Plug-in', 'Elétrico'];
const PROP_NONE = 'Sem indicação';
const TIPOS_CLIENTE = ['Particular', 'Empresa', 'ENI'];
// Chart colour per propulsion: fixed per entity (a filter never repaints the others).
// Slots 1-5 of the validated categorical order for dark surfaces; grey for "not filled in".
const PROP_COLORS = {
    'Gasolina': '#338ced', 'Diesel': '#e76624', 'Híbrido': '#00a888',
    'Híbrido Plug-in': '#d28e05', 'Elétrico': '#e24d8b', [PROP_NONE]: '#6e7681',
};
const METRICS = {
    unidades: { label: 'Unidades', money: false },
    faturacao: { label: 'Faturação', money: true },
    comissao: { label: 'Comissões', money: true },
};
const POLL_MS = 15000;
const APP_VERSION = '2.13';   // the one version number: shown in Pasta de dados, used for the .exe name (vendas.spec). +0.01 per release
const NOW = new Date();
const THIS_YEAR = NOW.getFullYear();
const THIS_MONTH = NOW.getMonth() + 1;

// ============================================================ state
const state = {
    vendas: [],
    objetivos: [],
    versions: { vendas: null, objetivos: null },
    tab: 'vendas',
    year: THIS_YEAR,
    metric: 'unidades',
    cat: 'Total',
    tipo: 'Total',      // client-type filter (Vendas tab only): 'Total', one of TIPOS_CLIENTE or PROP_NONE
    prop: 'Total',      // propulsion filter (Vendas tab only): 'Total', one of PROPULSOES or PROP_NONE
    view: 'mensal',
    month: null,        // selected month (1-12) in the chart
    openOnly: false,
    search: '',
    card: null,         // { id, editing, isNew, record }
    editingTargetId: null,
};
let chart = null;

// ============================================================ helpers
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function norm(s) {
    return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
/** "24275.5", "24.275,50 €", "1.0" -> number, or NaN */
function num(v) {
    if (v === null || v === undefined) return NaN;
    let s = String(v).replace(/[€\s %]/g, '');
    if (!s) return NaN;
    if (s.includes(',') && s.includes('.')) s = s.replace(/\./g, '').replace(',', '.');
    else if (s.includes(',')) s = s.replace(',', '.');
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : NaN;
}
/** Like num(), for what a person types: "24.275" means 24 275 (Portuguese thousands). */
function numInput(v) {
    const s = String(v ?? '').replace(/[€\s %]/g, '');
    if (/^-?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) return num(s.replace(/\./g, ''));
    return num(s);
}
const n0 = v => { const n = num(v); return Number.isFinite(n) ? n : 0; };
function fmtNum(n, dec = 0) {
    return Number.isFinite(n) ? n.toLocaleString('pt-PT', { minimumFractionDigits: dec, maximumFractionDigits: dec }) : '';
}
function fmtEuro(n, dec = 0) { return Number.isFinite(n) ? fmtNum(n, dec) + ' €' : ''; }
function fmtMetric(n, metric) { return METRICS[metric].money ? fmtEuro(n) : fmtNum(n, n % 1 ? 1 : 0); }
/** Taxa is stored as a fraction (0.069); old rows may hold 6.9 */
function taxaPct(v) { const n = num(v); return Number.isFinite(n) ? (n > 1 ? n : n * 100) : NaN; }

/** "Abril 2026" -> {y: 2026, m: 4}, or null */
function parseMes(s) {
    const match = /^\s*(\S+)\s+(\d{4})\s*$/.exec(String(s || ''));
    if (!match) return null;
    const m = MESES.findIndex(x => norm(x) === norm(match[1])) + 1;
    return m ? { y: +match[2], m } : null;
}
const mesLabel = (y, m) => `${MESES[m - 1]} ${y}`;

/** "dd/mm/yyyy" or "yyyy-mm-dd" -> "yyyy-mm-dd" (for <input type=date>) */
function toIsoDate(v) {
    const s = String(v || '').trim();
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return '';
}
/** -> "dd/mm/yyyy" (the format used in the CSV) */
function fromIsoDate(iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
    return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Category of a sale card: 'VP', 'VCL', 'VO' or '' (the old VU column counts as VCL) */
function catOf(row) {
    for (const c of CATS) if (n0(row[c]) > 0) return c;
    return n0(row.VU) > 0 ? 'VCL' : '';
}
/** Propulsion of a sale card, as one of PROPULSOES, or '' */
function propOf(row) {
    const key = v => norm(v).replace(/[\s-]/g, '');
    const v = key(row.Propulsao);
    return v ? (PROPULSOES.find(p => key(p) === v) || '') : '';
}
/** Client type as one of TIPOS_CLIENTE (any case, common typos), or '' */
function tipoOf(row) {
    const v = norm(row.Tipo_Cliente).replace(/[^a-z]/g, '');
    if (!v) return '';
    if (v === 'eni') return 'ENI';
    if (/^par?t?i?cular$/.test(v) || v === 'paricular') return 'Particular';
    if (/^empr?e?s?a$/.test(v) || v === 'emprea') return 'Empresa';
    return '';
}
/** One sale card = one unit, in total and per category */
function units(row, cat = 'Total') { return hasCat(row, cat) ? 1 : 0; }
function hasCat(row, cat) { return cat === 'Total' || catOf(row) === cat; }
/** Propulsion and client-type filters of the Vendas tab (the Objetivos tab always counts every sale) */
function propMatch(row) {
    if (state.tab !== 'vendas') return true;
    if (state.prop !== 'Total' && propOf(row) !== (state.prop === PROP_NONE ? '' : state.prop)) return false;
    if (state.tipo !== 'Total' && tipoOf(row) !== (state.tipo === PROP_NONE ? '' : state.tipo)) return false;
    return true;
}
const propFiltered = () => (state.prop !== 'Total' || state.tipo !== 'Total') && state.tab === 'vendas';
/** " · Diesel · Empresa" for titles */
const extraFilterTxt = () => (state.prop === 'Total' ? '' : ` · ${state.prop}`) + (state.tipo === 'Total' ? '' : ` · ${state.tipo}`);
function metricValue(row, metric, cat) {
    if (!propMatch(row)) return 0;
    if (metric === 'unidades') return units(row, cat);
    if (!hasCat(row, cat)) return 0;
    return n0(metric === 'faturacao' ? row.Valor_Venda : row.Comissao);
}
const isOpen = row => !parseMes(row.Mes);

function toast(msg, kind = '') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = msg;
    $('#toasts').appendChild(el);
    setTimeout(() => el.remove(), kind === 'err' ? 8000 : 3500);
}

// ============================================================ storage (see storage.js)
const store = window.Storage_.createStore();

async function loadAll() {
    const v = await store.list('vendas');
    const o = await store.list('objetivos');
    state.vendas = v.data;
    state.objetivos = o.data;
    state.versions = { vendas: v.version, objetivos: o.version };
    fillDatalists();
    renderAll();
}

// ============================================================ aggregation
/** prop: only sales with that propulsion ('' = not filled in); undefined = all */
function monthTotals(year, metric, cat, prop) {
    const arr = new Array(12).fill(0);
    for (const r of state.vendas) {
        if (prop !== undefined && propOf(r) !== prop) continue;
        const p = parseMes(r.Mes);
        if (p && p.y === year) arr[p.m - 1] += metricValue(r, metric, cat);
    }
    if (prizeApplies(metric, cat, prop)) monthPrizes(year).forEach((v, i) => { arr[i] += v; });
    return arr;
}
function yearTotals(metric, cat, prop) {
    const map = new Map();
    for (const r of state.vendas) {
        if (prop !== undefined && propOf(r) !== prop) continue;
        const p = parseMes(r.Mes);
        if (p) map.set(p.y, (map.get(p.y) || 0) + metricValue(r, metric, cat));
    }
    if (prizeApplies(metric, cat, prop)) {
        for (const y of new Set([...map.keys(), ...prizeYears()])) {
            const t = monthPrizes(y).reduce((a, b) => a + b, 0);
            if (t) map.set(y, (map.get(y) || 0) + t);
        }
    }
    return map;
}

// ============================================================ volume prize (prémio de volume)
// Per year, tiers in objetivos.csv (Tipo "Premio", Minimo = from how many units, Valor = € per unit).
// Units of a month = its sale cards (all categories); prize = units × the € per unit of the tier
// reached (e.g. 8 units, tier 7-9 at 80 € = 640 €). Added to that month's commissions.
const isPrize = o => o.Tipo === 'Premio';
function prizeTiers(y) {
    return state.objetivos.filter(o => isPrize(o) && +o.Ano === y)
        .map(o => ({ id: o.ID, min: Math.round(num(o.Minimo)), value: n0(o.Valor) }))
        .filter(t => t.min > 0).sort((a, b) => a.min - b.min);
}
const prizeYears = () => [...new Set(state.objetivos.filter(isPrize).map(o => +o.Ano))];
/** Sale cards in a month, whatever the filters */
/** Categories that count for the volume prize (VO does not) */
const PRIZE_CATS = ['VP', 'VCL'];
const countsForPrize = r => PRIZE_CATS.includes(catOf(r));
function monthSales(y, m) {
    return state.vendas.filter(r => { const p = parseMes(r.Mes); return p && p.y === y && p.m === m; });
}
/** Units of a month that count for the volume prize: VP and VCL cards only */
function monthCards(y, m) { return monthSales(y, m).filter(countsForPrize).length; }
/** Cards of a month with no category yet (they do not count for the prize until one is set) */
function monthNoCat(y, m) { return monthSales(y, m).filter(r => !catOf(r)).length; }
/** Prize for n units: { unit: € per unit of the tier reached, value: n × unit, next: next tier or null } */
function prizeFor(y, n) {
    const tiers = prizeTiers(y);
    let unit = 0, next = null;
    for (const t of tiers) { if (n >= t.min) unit = t.value; else { next = t; break; } }
    return { unit, value: n * unit, next };
}
/** Volume prize of one sale: the € per unit of the tier its month reached ('' for an open sale).
 *  Summed over a month's sales it gives that month's prize. */
function salePrize(r) {
    const p = parseMes(r.Mes);
    if (!p) return '';
    return countsForPrize(r) ? prizeFor(p.y, monthCards(p.y, p.m)).unit : 0;
}
function monthPrizes(y) { return MESES.map((_, i) => prizeFor(y, monthCards(y, i + 1)).value); }
/** The prize belongs to total commissions only: not per category, propulsion or client type */
function prizeApplies(metric, cat, prop) {
    return metric === 'comissao' && cat === 'Total' && prop === undefined && !propFiltered();
}
function yearsAvailable() {
    const ys = new Set([THIS_YEAR]);
    state.vendas.forEach(r => { const p = parseMes(r.Mes); if (p) ys.add(p.y); });
    state.objetivos.forEach(o => { const y = +o.Ano; if (y) ys.add(y); });
    return [...ys].sort((a, b) => a - b);
}

// ============================================================ targets
const objCat = o => (o.Categoria === 'VU' ? 'VCL' : (o.Categoria || 'Total'));
function monthTarget(y, m, metric, cat) {
    if (propFiltered()) return null;
    const list = state.objetivos.filter(o => o.Tipo === 'Mensal' && +o.Ano === y && o.Metrica === metric && objCat(o) === cat);
    const specific = list.find(o => +o.Mes === m);
    const general = list.find(o => !o.Mes);
    const t = specific || general;
    return t ? num(t.Valor) : null;
}
function yearTarget(y, metric, cat) {
    if (propFiltered()) return null;
    const annual = state.objetivos.find(o => o.Tipo === 'Anual' && +o.Ano === y && o.Metrica === metric && objCat(o) === cat);
    if (annual) return { value: num(annual.Valor), source: 'anual' };
    const months = MESES.map((_, i) => monthTarget(y, i + 1, metric, cat));
    if (months.some(v => v !== null)) return { value: months.reduce((s, v) => s + (v || 0), 0), source: 'mensal' };
    return null;
}
/** Fraction of the year elapsed (for "pace"): 1 for past years, 0 for future */
function yearElapsed(y) {
    if (y < THIS_YEAR) return 1;
    if (y > THIS_YEAR) return 0;
    const start = new Date(y, 0, 1), end = new Date(y + 1, 0, 1);
    return (NOW - start) / (end - start);
}

// ============================================================ rendering: shell
function renderAll() {
    renderYearSelects();
    renderSyncChip();
    renderBdayChip();
    if (state.tab === 'vendas') {
        renderKpis();
        renderChart();
        renderTable();
    } else {
        renderTargets();
    }
}

function renderYearSelects() {
    const years = yearsAvailable();
    if (!years.includes(state.year)) years.push(state.year), years.sort((a, b) => a - b);
    $$('.yearSelect').forEach(sel => {
        sel.innerHTML = years.slice().reverse().map(y => `<option value="${y}"${y === state.year ? ' selected' : ''}>${y}</option>`).join('');
    });
}

function setYear(y) {
    state.year = y;
    state.month = null;
    renderAll();
}

// ============================================================ rendering: KPIs
function progressBar(value, target, pace = null) {
    if (!target) return '';
    const pct = Math.max(0, Math.min(100, value / target * 100));
    const paceMark = pace !== null ? `<i class="pace" style="left:${Math.min(100, pace * 100)}%" title="Ritmo esperado"></i>` : '';
    return `<div class="progress"><span class="${value >= target ? 'good' : ''}" style="width:${pct}%"></span>${paceMark}</div>`;
}

function renderKpis() {
    const { year: y, metric, cat } = state;
    const M = METRICS[metric];
    const catTxt = (cat === 'Total' ? '' : ` · ${cat}`) + extraFilterTxt();
    const months = monthTotals(y, metric, cat);

    // Tile 1: month in focus
    const fm = state.month || (y === THIS_YEAR ? THIS_MONTH : 12);
    const mVal = months[fm - 1];
    const mTgt = monthTarget(y, fm, metric, cat);
    let mSub = '<span class="tile-sub">Sem objetivo definido</span>';
    if (mTgt) {
        const left = mTgt - mVal;
        mSub = `<span class="tile-sub">Objetivo ${fmtMetric(mTgt, metric)} · ${Math.round(mVal / mTgt * 100)}%</span>
            ${progressBar(mVal, mTgt)}
            ${left > 0 ? `<span class="status warn">● Faltam ${fmtMetric(left, metric)}</span>` : `<span class="status good">✓ Objetivo atingido</span>`}`;
    }
    // monthly prize: commissions say how much of it is prize; units say how far the next tier is
    if (prizeTiers(y).length && cat === 'Total' && !propFiltered() && metric !== 'faturacao') {
        const n = monthCards(y, fm), pz = prizeFor(y, n);
        mSub += metric === 'comissao'
            ? (pz.value ? `<span class="tile-sub">Inclui prémio de volume de ${fmtEuro(pz.value)} (${n} × ${fmtEuro(pz.unit)})</span>` : '')
            : `<span class="tile-sub">Prémio de volume: <b>${fmtEuro(pz.value)}</b>${pz.value ? ` (${n} × ${fmtEuro(pz.unit)})` : ''}${pz.next ? ` · faltam ${pz.next.min - n} para ${fmtEuro(pz.next.value)}/unidade` : ''}</span>`;
    }
    const t1 = `<div class="tile">
        <div class="tile-label">${MESES[fm - 1]} ${y} · ${M.label}${catTxt}</div>
        <div class="tile-value num">${fmtMetric(mVal, metric)}${mTgt ? ` <small>/ ${fmtMetric(mTgt, metric)}</small>` : ''}</div>
        ${mSub}</div>`;

    // Tile 2: year to date vs annual target, with pace
    const yVal = months.reduce((a, b) => a + b, 0);
    const yT = yearTarget(y, metric, cat);
    let ySub = '<span class="tile-sub">Sem objetivo anual — defina em Objetivos</span>';
    if (yT && yT.value) {
        const elapsed = yearElapsed(y);
        const expected = yT.value * elapsed;
        const diff = metric === 'unidades' ? Math.round(yVal - expected) : yVal - expected;
        const paceTxt = elapsed > 0 && elapsed < 1
            ? (diff >= 0
                ? `<span class="status good">▲ Acima do ritmo (+${fmtMetric(diff, metric)})</span>`
                : `<span class="status warn">▼ Abaixo do ritmo (${fmtMetric(diff, metric)})</span>`)
            : (yVal >= yT.value ? `<span class="status good">✓ Objetivo atingido</span>` : '');
        ySub = `<span class="tile-sub">Objetivo ${fmtMetric(yT.value, metric)}${yT.source === 'mensal' ? ' (soma mensal)' : ''} · ${Math.round(yVal / yT.value * 100)}%</span>
            ${progressBar(yVal, yT.value, elapsed > 0 && elapsed < 1 ? elapsed : null)}${paceTxt}`;
    }
    const t2 = `<div class="tile">
        <div class="tile-label">Ano ${y} · ${M.label}${catTxt}</div>
        <div class="tile-value num">${fmtMetric(yVal, metric)}${yT && yT.value ? ` <small>/ ${fmtMetric(yT.value, metric)}</small>` : ''}</div>
        ${ySub}</div>`;

    // Tile 3: the year in all three metrics
    const sum = k => monthTotals(y, k, cat).reduce((a, b) => a + b, 0);
    const count = state.vendas.filter(r => { const p = parseMes(r.Mes); return p && p.y === y && hasCat(r, cat) && propMatch(r); }).length;
    const t3 = `<div class="tile">
        <div class="tile-label">Resumo ${y}${catTxt}</div>
        <div class="summary-row"><span class="dim">Unidades (vendas)</span><b class="num">${fmtNum(count)}</b></div>
        <div class="summary-row"><span class="dim">Faturação</span><b class="num">${fmtEuro(sum('faturacao'))}</b></div>
        <div class="summary-row"><span class="dim">Comissões</span><b class="num">${fmtEuro(sum('comissao'))}</b></div>
        </div>`;

    // Tile 4: open sales
    const open = state.vendas.filter(r => isOpen(r) && propMatch(r));
    const t4 = `<div class="tile clickable ${state.openOnly ? 'active' : ''}" id="openTile">
        <div class="tile-label">Vendas em aberto</div>
        <div class="tile-value num">${open.length}</div>
        <span class="tile-sub">Sem mês de venda atribuído (por entregar / faturar).<br>${fmtEuro(open.reduce((s, r) => s + n0(r.Valor_Venda), 0))} em carteira</span>
        </div>`;

    $('#kpis').innerHTML = t1 + t2 + t3 + t4;
    $('#openTile').onclick = () => { state.openOnly = !state.openOnly; state.month = null; renderKpis(); renderChart(); renderTable(); };
}

// ============================================================ rendering: chart
function renderChart() {
    const { year: y, metric, cat, view } = state;
    const M = METRICS[metric];
    let labels, values, targets, title;
    if (view === 'anual') {
        const totals = yearTotals(metric, cat);
        const years = yearsAvailable();
        labels = years.map(String);
        values = years.map(yy => totals.get(yy) || 0);
        targets = years.map(yy => { const t = yearTarget(yy, metric, cat); return t ? t.value : null; });
        title = `${M.label} por ano`;
    } else {
        labels = MESES_CURTO;
        values = monthTotals(y, metric, cat);
        targets = MESES.map((_, i) => monthTarget(y, i + 1, metric, cat));
        title = `${M.label} por mês · ${y}`;
    }
    if (cat !== 'Total') title += ` · ${cat}`;
    title += extraFilterTxt();
    const hasTargets = targets.some(t => t !== null);
    const selIdx = view === 'anual' ? labels.indexOf(String(y)) : (state.month ? state.month - 1 : -1);
    const css = getComputedStyle(document.documentElement);
    const C = k => css.getPropertyValue(k).trim();

    // Bars stacked by propulsion, once any sale has it filled in; before that, one plain series.
    const propData = prop => (view === 'anual'
        ? (t => labels.map(l => t.get(+l) || 0))(yearTotals(metric, cat, prop))
        : monthTotals(y, metric, cat, prop));
    let series = state.vendas.some(r => propOf(r))
        ? [...PROPULSOES, ''].map(p => ({ label: p || PROP_NONE, color: PROP_COLORS[p || PROP_NONE], data: propData(p) }))
            .filter(s => s.data.some(v => v))
        : [];
    const single = !series.length;
    const prizes = prizeApplies(metric, cat, undefined)
        ? (view === 'anual' ? labels.map(l => monthPrizes(+l).reduce((a, b) => a + b, 0)) : monthPrizes(y)) : null;
    const hasPrize = !!prizes && prizes.some(v => v);
    if (single) series = [{ label: hasPrize ? 'Comissões das vendas' : 'Realizado', color: C('--primary'), base: true,
        data: hasPrize ? values.map((v, i) => v - prizes[i]) : values }];
    if (hasPrize) series.push({ label: 'Prémio de volume', color: '#9887ef', data: prizes });

    $('#chartTitle').textContent = title;
    $('#chartLegend').innerHTML = series.map(s => `<span><i class="sw-bar" style="background:${s.color}"></i>${esc(s.label)}</span>`).join('')
        + (hasTargets ? '<span><i class="sw-target"></i>Objetivo</span>' : '');
    $('#chartHint').textContent = view === 'anual'
        ? 'Clique num ano para ver o detalhe mensal.'
        : 'Clique num mês para filtrar a tabela; clique de novo para limpar.';

    // topmost non-empty segment of each bar: it alone gets the rounded top
    const topOf = i => { for (let k = series.length - 1; k >= 0; k--) if (series[k].data[i]) return k; return -1; };
    const datasets = series.map((s, k) => ({
        type: 'bar',
        label: s.label,
        data: s.data,
        stack: 'realizado',
        backgroundColor: s.data.map((_, i) => (single && s.base
            ? (i === selIdx ? C('--primary-soft') : C('--primary'))
            : (selIdx >= 0 && i !== selIdx ? s.color + '59' : s.color))),   // a selected month dims the others
        borderRadius: ctx => (topOf(ctx.dataIndex) === k ? { topLeft: 4, topRight: 4 } : 0),
        borderSkipped: 'start',
        borderColor: C('--surface'),
        borderWidth: ctx => (topOf(ctx.dataIndex) === k ? 0 : { top: 2 }),   // 2px gap between segments
        maxBarThickness: 46,
        order: 2,
    }));
    if (hasTargets) {
        // target tick as wide as ~70% of a bar slot, whatever the screen width
        const tick = ctx => {
            const area = ctx.chart.chartArea;
            return area ? Math.max(5, Math.min(view === 'anual' ? 26 : 20, area.width / labels.length * 0.35)) : 12;
        };
        datasets.push({
            type: 'line',
            label: 'Objetivo',
            stack: 'objetivo',
            data: targets,
            showLine: false,
            pointStyle: 'line',
            pointRadius: tick,
            pointHoverRadius: tick,
            pointBorderWidth: 3,
            pointHoverBorderWidth: 3,
            borderColor: C('--text'),
            backgroundColor: C('--text'),
            order: 1,
        });
    }
    const fmt = v => fmtMetric(v, metric);
    // short value printed above each bar ("12", "45,2 k€")
    const barLabel = v => (M.money
        ? (Math.abs(v) >= 1000 ? fmtNum(v / 1000, v >= 100000 ? 0 : 1) + ' k€' : fmtNum(v) + ' €')
        : fmtNum(v, v % 1 ? 1 : 0));
    const barLabels = {
        id: 'barLabels',
        afterDatasetsDraw(c) {
            const meta = c.getDatasetMeta(0);
            const yScale = c.scales.y;
            const { ctx } = c;
            ctx.save();
            ctx.font = `600 ${c.width < 600 ? 10 : 12}px 'Segoe UI', system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';
            meta.data.forEach((bar, i) => {
                const v = values[i];
                if (!v) return;
                ctx.fillStyle = i === selIdx ? C('--primary-soft') : C('--text');
                ctx.fillText(barLabel(v), bar.x, yScale.getPixelForValue(v) - 4);   // above the whole stack
            });
            ctx.restore();
        },
    };
    const config = {
        data: { labels, datasets },
        plugins: [barLabels],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 250 },
            interaction: { mode: 'index', intersect: false },
            scales: {
                x: { stacked: true, grid: { display: false }, ticks: { color: C('--text-dim') }, border: { color: C('--border') } },
                y: {
                    stacked: true,
                    beginAtZero: true,
                    grace: '8%',   // room for the labels above the tallest bar
                    grid: { color: 'rgba(48,54,61,.6)' },
                    border: { display: false },
                    ticks: { color: C('--text-dim'), callback: v => (M.money ? fmtNum(v / 1000) + ' k€' : fmtNum(v)), maxTicksLimit: 6 },
                },
            },
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: C('--surface-3'), borderColor: C('--border'), borderWidth: 1,
                    titleColor: C('--text'), bodyColor: C('--text'), footerColor: C('--text-dim'), padding: 10,
                    filter: item => item.raw !== null && (single || item.dataset.type === 'line' || item.raw !== 0),
                    callbacks: {
                        title: items => (view === 'anual' ? items[0].label : `${MESES[items[0].dataIndex]} ${y}`),
                        label: item => ` ${item.dataset.label}: ${fmt(item.raw)}`,
                        footer: items => {
                            if (!items.length) return '';
                            const i = items[0].dataIndex;
                            const lines = series.length > 1 ? [`Total: ${fmt(values[i])}`] : [];
                            if (targets[i]) lines.push(`${Math.round(values[i] / targets[i] * 100)}% do objetivo`);
                            return lines;
                        },
                    },
                },
            },
            onClick: (evt, elements) => {
                const els = chart.getElementsAtEventForMode(evt, 'index', { intersect: false }, false);
                if (!els.length) return;
                const i = els[0].index;
                if (view === 'anual') {
                    state.year = +labels[i];
                    state.view = 'mensal';
                    state.month = null;
                    syncSegments();
                    renderAll();
                } else {
                    state.month = state.month === i + 1 ? null : i + 1;
                    state.openOnly = false;
                    renderKpis(); renderChart(); renderTable();
                }
            },
            onHover: (evt, els) => { evt.native.target.style.cursor = els.length ? 'pointer' : 'default'; },
        },
    };
    if (chart) chart.destroy();
    chart = new Chart($('#chart'), config);
}

// ============================================================ rendering: table
const SEARCH_FIELDS = ['Cliente_Nome', 'Email', 'Telemovel_1', 'Telemovel_2', 'Nif', 'Modelo', 'Matricula', 'Chassi',
    'Car', 'Financeira', 'Pagamento', 'Retoma_Matricula', 'Retoma_Marca_Modelo', 'Obs', 'Mes', 'Propulsao'];

function tableRows() {
    const term = norm(state.search.trim());
    let rows = state.vendas;
    let caption;
    if (!term) {       // category / propulsion filters first, so the counts below match the table
        if (state.cat !== 'Total') rows = rows.filter(r => hasCat(r, state.cat) || isOpen(r));
        if (propFiltered()) rows = rows.filter(propMatch);
    }
    if (term) {
        rows = rows.filter(r => SEARCH_FIELDS.some(f => norm(r[f]).includes(term)));
        caption = `${rows.length} resultado(s) em todos os anos`;
    } else if (state.openOnly) {
        rows = rows.filter(isOpen);
        caption = `${rows.length} venda(s) em aberto`;
    } else if (state.month) {
        rows = rows.filter(r => { const p = parseMes(r.Mes); return p && p.y === state.year && p.m === state.month; });
        caption = `${rows.length} venda(s) em ${mesLabel(state.year, state.month)}`;
    } else {
        rows = rows.filter(r => { const p = parseMes(r.Mes); return !p || p.y === state.year; });
        const open = rows.filter(isOpen).length;
        caption = `${rows.length - open} venda(s) em ${state.year}` + (open ? ` + ${open} em aberto` : '');
    }
    if (!term) caption += (state.cat !== 'Total' ? ` · ${state.cat}` : '') + extraFilterTxt();
    const key = r => { const p = parseMes(r.Mes); return p ? p.y * 100 + p.m : 999999; }; // open first
    rows = rows.slice().sort((a, b) => key(b) - key(a) || norm(a.Cliente_Nome).localeCompare(norm(b.Cliente_Nome)));
    return { rows, caption };
}

function renderTable() {
    const { rows, caption } = tableRows();
    state.visibleRows = rows;
    $('#tableCaption').textContent = caption;
    $('#openCount').textContent = state.vendas.filter(isOpen).length;
    $('#openChip').classList.toggle('active', state.openOnly);
    $('#monthChipSlot').innerHTML = state.month && !state.openOnly
        ? `<button class="chip active" id="monthChip">${esc(mesLabel(state.year, state.month))} <span class="x">×</span></button>` : '';
    const mc = $('#monthChip');
    if (mc) mc.onclick = () => { state.month = null; renderKpis(); renderChart(); renderTable(); };

    if (!rows.length) {
        $('#tbody').innerHTML = `<tr><td colspan="9" class="empty">Sem vendas para mostrar.</td></tr>`;
        return;
    }
    $('#tbody').innerHTML = rows.map(r => {
        const cat = catOf(r);
        const prop = propOf(r) || r.Propulsao;
        return `<tr data-id="${esc(r.ID)}">
            <td>${isOpen(r) ? '<span class="badge open">Em aberto</span>' : esc(r.Mes)}</td>
            <td><div class="client">${esc(r.Cliente_Nome)}</div>${r.Email ? `<div class="sub">${esc(r.Email)}</div>` : ''}</td>
            <td class="num">${esc(r.Telemovel_1)}</td>
            <td>${esc(r.Modelo)}${prop ? `<div class="sub">${esc(prop)}</div>` : ''}</td>
            <td class="plate">${esc(r.Matricula)}${r.Chassi ? `<div class="chassi-sub">${esc(r.Chassi)}</div>` : ''}</td>
            <td class="plate chassi">${esc(r.Chassi)}</td>
            <td>${cat ? `<span class="badge">${cat}</span>` : ''}</td>
            <td class="right num">${fmtEuro(num(r.Valor_Venda))}</td>
            <td class="right num">${fmtEuro(num(r.Comissao))}</td>
        </tr>`;
    }).join('');
}

// ============================================================ sale card
const SECTIONS = [
    { title: 'Cliente', fields: [
        ['Cliente_Nome', 'Nome', 'text', 'wide'], ['Nif', 'NIF'], ['Tipo_Cliente', 'Tipo de cliente', 'tipo'],
        ['Telemovel_1', 'Telemóvel 1', 'tel'], ['Telemovel_2', 'Telemóvel 2', 'tel'],
        ['Email', 'Email', 'email', 'wide'], ['Atividade', 'Atividade'], ['Aniversario', 'Aniversário', 'date'],
    ] },
    { title: 'Venda', fields: [
        ['Mes', 'Mês da venda', 'mes'], ['_cat', 'Categoria', 'cat'],
        ['Valor_Venda', 'Valor da venda', 'money'], ['Comissao', 'Comissão', 'money'],
        ['Data_Encomenda', 'Data encomenda', 'date'], ['Data_Entrega', 'Data entrega', 'date'],
        ['Contrato_Servicos', 'Contrato de serviços', 'text', 'wide'], ['Obs', 'Observações', 'textarea', 'wide'],
    ] },
    { title: 'Viatura', fields: [
        ['Modelo', 'Modelo', 'text', 'wide'], ['Propulsao', 'Propulsão', 'prop'], ['Car', 'Car nº'], ['Matricula', 'Matrícula'],
        ['Chassi', 'Chassi'], ['Data_de_Matricula', 'Data de matrícula', 'date'],
    ] },
    { title: 'Pagamento', fields: [
        ['Pagamento', 'Pagamento', 'list'], ['Financeira', 'Financeira', 'list'],
        ['Valor_Financiado', 'Valor financiado', 'money'], ['Periodo', 'Prazo (meses)', 'int'],
        ['Mensalidade', 'Mensalidade', 'money'], ['Taxa', 'Taxa (%)', 'percent'],
    ] },
    { title: 'Retoma', fields: [
        ['Retoma_Marca_Modelo', 'Marca / modelo', 'text', 'wide'], ['Retoma_Matricula', 'Matrícula'],
        ['Retoma_Valor', 'Valor', 'money'], ['Retoma_Data_Avaliacao', 'Data avaliação', 'date'],
    ] },
];

function fillDatalists() {
    for (const key of ['Pagamento', 'Financeira']) {
        const counts = new Map();
        state.vendas.forEach(r => { const v = String(r[key] || '').trim(); if (v) counts.set(v.toUpperCase(), (counts.get(v.toUpperCase()) || 0) + 1); });
        const top = [...counts.entries()].filter(([, c]) => c > 1).sort((a, b) => b[1] - a[1]).map(([v]) => v);
        $(`#dl-${key}`).innerHTML = top.map(v => `<option value="${esc(v)}">`).join('');
    }
}

function viewValue(rec, key, type) {
    const v = rec[key];
    switch (type) {
        case 'money': return esc(fmtEuro(num(v), 2));
        case 'percent': { const p = taxaPct(v); return Number.isFinite(p) ? fmtNum(p, 2) + '%' : ''; }
        case 'int': return esc(Number.isFinite(num(v)) ? fmtNum(num(v)) : v);
        case 'date': { const iso = toIsoDate(v); return esc(iso ? fromIsoDate(iso) : v); }
        case 'email': return v ? `<a href="mailto:${esc(v)}">${esc(v)}</a>` : '';
        case 'tel': return v ? `<a href="tel:${esc(String(v).replace(/\s/g, ''))}">${esc(v)}</a>` : '';
        case 'mes': return isOpen(rec) ? '<span class="badge open">Em aberto</span>' : esc(v);
        case 'cat': { const c = catOf(rec); return c ? `<span class="badge">${c}</span>` : ''; }
        case 'prop': return esc(propOf(rec) || v);
        case 'tipo': return esc(tipoOf(rec) || v);
        default: return esc(v);
    }
}

function editInput(rec, key, type) {
    const v = rec[key] ?? '';
    const attr = `class="input" data-key="${key}"`;
    switch (type) {
        case 'money': case 'int': {
            const n = num(v);
            return `<input ${attr} inputmode="decimal" value="${esc(Number.isFinite(n) ? String(n).replace('.', ',') : v)}">`;
        }
        case 'percent': {
            const p = taxaPct(v);
            return `<input ${attr} inputmode="decimal" value="${Number.isFinite(p) ? String(+p.toFixed(4)).replace('.', ',') : ''}">`;
        }
        case 'date': return `<input ${attr} type="date" value="${toIsoDate(v)}">`;
        case 'textarea': return `<textarea ${attr} rows="3">${esc(v)}</textarea>`;
        case 'list': return `<input ${attr} list="dl-${key}" value="${esc(v)}">`;
        case 'email': return `<input ${attr} type="email" value="${esc(v)}">`;
        case 'tel': return `<input ${attr} type="tel" value="${esc(v)}">`;
        case 'mes': {
            const p = parseMes(v);
            const opts = MESES.map((m, i) => `<option value="${i + 1}"${p && p.m === i + 1 ? ' selected' : ''}>${m}</option>`).join('');
            return `<div class="mes-pair"><select class="input" data-key="Mes_m"><option value="">Em aberto</option>${opts}</select>
                <input class="input" data-key="Mes_y" type="number" min="2000" max="2100" value="${p ? p.y : THIS_YEAR}"></div>`;
        }
        case 'cat': {
            const cur = catOf(rec);
            return `<select ${attr}><option value=""></option>${CATS.map(c => `<option${c === cur ? ' selected' : ''}>${c}</option>`).join('')}</select>`;
        }
        case 'prop': case 'tipo': {
            const list = type === 'prop' ? PROPULSOES : TIPOS_CLIENTE;
            const cur = (type === 'prop' ? propOf(rec) : tipoOf(rec)) || String(v).trim();   // an unknown old value is kept as an option
            const opts = list.includes(cur) || !cur ? list : [...list, cur];
            return `<select ${attr}><option value=""></option>${opts.map(p => `<option${p === cur ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select>`;
        }
        default: return `<input ${attr} value="${esc(v)}">`;
    }
}

function renderCard() {
    const c = state.card;
    const rec = c.record;
    $('#saleTitle').textContent = c.isNew ? 'Nova venda' : (rec.Cliente_Nome || 'Venda');
    $('#saleEdit').classList.toggle('hidden', c.editing);
    $('#saleDelete').classList.toggle('hidden', c.editing || c.isNew);
    $('#salePdf').classList.toggle('hidden', c.editing || c.isNew);
    $('#saleRi').classList.toggle('hidden', c.editing || c.isNew);
    $('#saleSave').classList.toggle('hidden', !c.editing);
    $('#saleCancel').classList.toggle('hidden', !c.editing);
    $('#saleForm').innerHTML = SECTIONS.map(s => `<div class="section"><h3>${s.title}</h3><div class="fields">${
        s.fields.map(([key, label, type = 'text', size]) => {
            const body = c.editing ? editInput(rec, key, type) : viewValue(rec, key, type);
            const empty = !c.editing && !body;
            return `<div class="f ${size === 'wide' ? 'wide' : ''}" data-field="${key}">
                <label>${label}</label>${c.editing ? body : `<div class="v ${empty ? 'empty-v' : ''}">${empty ? '—' : body}</div>`}</div>`;
        }).join('')}</div></div>`).join('');

    if (c.editing) {
        // Delivery date set and no month yet -> suggest the month from it
        const entrega = $('#saleForm [data-key="Data_Entrega"]');
        entrega.addEventListener('change', () => {
            const mSel = $('#saleForm [data-key="Mes_m"]');
            const iso = entrega.value;
            if (iso && !mSel.value) {
                mSel.value = String(+iso.slice(5, 7));
                $('#saleForm [data-key="Mes_y"]').value = iso.slice(0, 4);
                toast('Mês da venda preenchido a partir da data de entrega.');
            }
        });
        $$('#saleForm input[type=date]').forEach(i => i.addEventListener('focus', () => i.showPicker && i.showPicker()));
        const first = $('#saleForm [data-key="Cliente_Nome"]');
        if (c.isNew && first) first.focus();
    }
}

function readCardForm() {
    const out = {};
    const types = {};
    SECTIONS.forEach(s => s.fields.forEach(([key, , type = 'text']) => { types[key] = type; }));
    $$('#saleForm [data-key]').forEach(el => {
        const key = el.dataset.key;
        const raw = el.value.trim();
        if (key === 'Mes_m' || key === 'Mes_y') return;
        if (key === '_cat') {          // the category is kept in the VP / VCL / VO columns (1 = this one)
            CATS.forEach(c => { out[c] = raw === c ? '1' : ''; });
            if (state.card && 'VU' in state.card.record) out.VU = '';
            return;
        }
        switch (types[key]) {
            case 'money': case 'int': { const n = numInput(raw); out[key] = raw === '' ? '' : (Number.isFinite(n) ? String(n) : raw); break; }
            case 'percent': { const n = num(raw); out[key] = Number.isFinite(n) ? String(+(n / 100).toFixed(6)) : ''; break; }
            case 'date': out[key] = fromIsoDate(raw); break;
            default: out[key] = raw;
        }
    });
    const m = $('#saleForm [data-key="Mes_m"]').value;
    const y = $('#saleForm [data-key="Mes_y"]').value;
    out.Mes = m && y ? mesLabel(+y, +m) : '';
    return out;
}

function openCard(id, isNew = false) {
    const record = isNew ? {} : { ...state.vendas.find(r => r.ID === id) };
    state.card = { id, isNew, editing: isNew, record };
    renderCard();
    $('#saleModal').classList.remove('hidden');
    if (id) history.replaceState(null, '', '#venda/' + encodeURIComponent(id));
}
function closeCard(force = false) {
    if (!force && state.card && state.card.editing && !confirm('Sair sem guardar as alterações?')) return;
    state.card = null;
    $('#saleModal').classList.add('hidden');
    if (location.hash.startsWith('#venda/')) history.replaceState(null, '', location.pathname);
}

async function saveCard() {
    const c = state.card;
    const values = readCardForm();
    if (!values.Cliente_Nome) {
        $('#saleForm [data-field="Cliente_Nome"]').classList.add('invalid');
        toast('Indique o nome do cliente.', 'err');
        return;
    }
    $('#saleSave').disabled = true;
    try {
        if (c.isNew) {
            const res = await store.create('vendas', values);
            state.vendas.push(res.record);
            state.versions.vendas = res.version;
            c.record = res.record; c.id = res.record.ID; c.isNew = false;
        } else {
            // send only the fields that changed, so edits made by someone else to other fields are kept
            const original = state.vendas.find(r => r.ID === c.id) || {};
            const changes = {};
            for (const [k, v] of Object.entries(values)) if ((original[k] ?? '') !== v) changes[k] = v;
            if (Object.keys(changes).length) {
                const res = await store.update('vendas', c.id, changes);
                Object.assign(original, res.record);
                state.versions.vendas = res.version;
                c.record = { ...res.record };
            }
        }
        c.editing = false;
        renderCard();
        renderAll();
        toast('Venda guardada.', 'good');
    } catch (e) {
        fail(e);
    } finally {
        $('#saleSave').disabled = false;
    }
}

async function deleteCard() {
    const c = state.card;
    if (!confirm(`Apagar a venda de "${c.record.Cliente_Nome || ''}"? Esta ação não pode ser anulada.`)) return;
    try {
        const res = await store.remove('vendas', c.id);
        state.vendas = state.vendas.filter(r => r.ID !== c.id);
        state.versions.vendas = res.version;
        closeCard(true);
        renderAll();
        toast('Venda apagada.', 'good');
    } catch (e) { fail(e); }
}

// ============================================================ objetivos
function targetActual(o) {
    const y = +o.Ano, metric = o.Metrica, cat = objCat(o);
    const months = monthTotals(y, metric, cat);
    if (o.Tipo === 'Anual') return { value: months.reduce((a, b) => a + b, 0), label: '' };
    if (o.Mes) return { value: months[+o.Mes - 1], label: '' };
    // "every month": compare the average of the months already closed (or all, for past years)
    const n = y < THIS_YEAR ? 12 : (y === THIS_YEAR ? THIS_MONTH : 0);
    if (!n) return { value: 0, label: 'média/mês' };
    return { value: months.slice(0, n).reduce((a, b) => a + b, 0) / n, label: 'média/mês' };
}

function renderTargets() {
    const y = state.year;
    $('#objListTitle').textContent = `Objetivos de ${y}`;
    renderPrizes();
    const list = state.objetivos.filter(o => +o.Ano === y && !isPrize(o)).sort((a, b) =>
        (a.Tipo === 'Anual' ? 0 : 1) - (b.Tipo === 'Anual' ? 0 : 1) || (+a.Mes || 0) - (+b.Mes || 0) || a.Metrica.localeCompare(b.Metrica));
    if (!list.length) {
        $('#objBody').innerHTML = `<tr><td colspan="7" class="empty">Ainda não há objetivos para ${y}. Crie o primeiro no formulário ao lado.</td></tr>`;
    } else {
        $('#objBody').innerHTML = list.map(o => {
            const target = num(o.Valor);
            const act = targetActual(o);
            const pct = target ? act.value / target * 100 : 0;
            const period = o.Tipo === 'Anual' ? `Ano ${y}` : (o.Mes ? MESES[+o.Mes - 1] : 'Todos os meses');
            return `<tr>
                <td><b>${esc(period)}</b><div class="sub">${esc(o.Tipo)}${o.Obs ? ' · ' + esc(o.Obs) : ''}</div></td>
                <td>${esc(METRICS[o.Metrica]?.label || o.Metrica)}</td>
                <td>${esc(objCat(o) === 'Total' ? 'Todas' : objCat(o))}</td>
                <td class="right num">${esc(fmtMetric(target, o.Metrica))}</td>
                <td class="right num">${esc(fmtMetric(act.value, o.Metrica))}${act.label ? `<div class="sub">${act.label}</div>` : ''}</td>
                <td class="prog-cell">${progressBar(act.value, target)}<span class="sub num">${Math.round(pct)}%</span></td>
                <td style="white-space:nowrap;text-align:right">
                    <button class="btn ghost" data-edit-target="${esc(o.ID)}">Editar</button>
                    <button class="btn ghost danger" data-del-target="${esc(o.ID)}">Apagar</button></td>
            </tr>`;
        }).join('');
    }
    if (!state.editingTargetId) $('#objForm [name=Ano]').value = y;
}

function resetTargetForm() {
    state.editingTargetId = null;
    const f = $('#objForm');
    f.reset();
    f.Ano.value = state.year;
    $('#objFormTitle').textContent = 'Novo objetivo';
    $('#objCancel').classList.add('hidden');
    toggleMesField();
}
function toggleMesField() { $('#objMesField').classList.toggle('hidden', $('#objForm').Tipo.value === 'Anual'); }

function editTarget(id) {
    const o = state.objetivos.find(x => x.ID === id);
    if (!o) return;
    const f = $('#objForm');
    state.editingTargetId = id;
    f.Tipo.value = o.Tipo; f.Ano.value = o.Ano; f.Mes.value = o.Mes || '';
    f.Metrica.value = o.Metrica; f.Categoria.value = objCat(o);
    f.Valor.value = String(num(o.Valor)).replace('.', ','); f.Obs.value = o.Obs || '';
    $('#objFormTitle').textContent = 'Editar objetivo';
    $('#objCancel').classList.remove('hidden');
    toggleMesField();
    f.Valor.focus();
}

async function submitTarget(e) {
    e.preventDefault();
    const f = e.target;
    const value = numInput(f.Valor.value);
    if (!Number.isFinite(value) || value <= 0) { toast('Indique um objetivo maior que zero.', 'err'); return; }
    const rec = {
        Tipo: f.Tipo.value, Ano: String(+f.Ano.value), Mes: f.Tipo.value === 'Anual' ? '' : f.Mes.value,
        Metrica: f.Metrica.value, Categoria: f.Categoria.value, Valor: String(value), Obs: f.Obs.value.trim(),
    };
    // one target per (type, year, month, metric, category): saving again replaces it
    const same = state.objetivos.find(o => o.ID !== state.editingTargetId && o.Tipo === rec.Tipo && o.Ano === rec.Ano &&
        (o.Mes || '') === rec.Mes && o.Metrica === rec.Metrica && objCat(o) === rec.Categoria);
    const id = state.editingTargetId || (same && same.ID);
    if (same && state.editingTargetId) {
        toast('Já existe um objetivo igual para esse período. Edite esse em vez deste.', 'err');
        return;
    }
    try {
        const res = id
            ? await store.update('objetivos', id, rec)
            : await store.create('objetivos', rec);
        state.objetivos = state.objetivos.filter(o => o.ID !== res.record.ID).concat(res.record);
        state.versions.objetivos = res.version;
        state.year = +rec.Ano;
        resetTargetForm();
        renderAll();
        toast(id ? 'Objetivo atualizado.' : 'Objetivo criado.', 'good');
    } catch (err) { fail(err); }
}

async function deleteTarget(id) {
    if (!confirm('Apagar este objetivo?')) return;
    try {
        const res = await store.remove('objetivos', id);
        state.objetivos = state.objetivos.filter(o => o.ID !== id);
        state.versions.objetivos = res.version;
        if (state.editingTargetId === id) resetTargetForm();
        renderAll();
    } catch (e) { fail(e); }
}

async function copyTargetsFromPreviousYear() {
    const y = state.year, prev = state.objetivos.filter(o => +o.Ano === y - 1);
    if (!prev.length) { toast(`Não há objetivos em ${y - 1} para copiar.`, 'err'); return; }
    const exists = o => state.objetivos.some(x => +x.Ano === y && x.Tipo === o.Tipo && (x.Mes || '') === (o.Mes || '') && x.Metrica === o.Metrica && objCat(x) === objCat(o)
        && (!isPrize(o) || Math.round(num(x.Minimo)) === Math.round(num(o.Minimo))));
    const todo = prev.filter(o => !exists(o));
    if (!todo.length) { toast(`Os objetivos de ${y - 1} já existem em ${y}.`); return; }
    if (!confirm(`Copiar ${todo.length} objetivo(s) de ${y - 1} para ${y}?`)) return;
    try {
        for (const o of todo) {
            const { ID, ...rest } = o;
            const res = await store.create('objetivos', { ...rest, Ano: String(y) });
            state.objetivos.push(res.record);
            state.versions.objetivos = res.version;
        }
        renderAll();
        toast(`${todo.length} objetivo(s) copiados.`, 'good');
    } catch (e) { fail(e); }
}

// ---- prize tiers editor (Objetivos tab)
function renderPrizes() {
    const y = state.year;
    const tiers = prizeTiers(y);
    const range = (t, i) => {
        const next = tiers[i + 1];
        if (!next) return `${t.min} ou mais`;
        return next.min - 1 > t.min ? `De ${t.min} a ${next.min - 1}` : `${t.min}`;
    };
    const rows = tiers.map((t, i) => `<tr>
            <td><b>${range(t, i)}</b></td><td class="right num">${fmtEuro(t.value)}</td>
            <td style="text-align:right"><button class="btn ghost danger" data-del-prize="${esc(t.id)}">Apagar</button></td></tr>`).join('');
    const first = tiers.length && tiers[0].min > 1
        ? `<tr class="dim-row"><td>Até ${tiers[0].min - 1}</td><td class="right num">${fmtEuro(0)}</td><td></td></tr>` : '';
    const months = MESES.map((m, i) => {
        const n = monthCards(y, i + 1), pz = prizeFor(y, n), sem = monthNoCat(y, i + 1);
        return `<tr><td>${m}</td><td class="right num">${n}${sem ? ` <span class="prize-nocat" title="Fichas sem categoria: não contam até terem VP ou VCL">+${sem} sem cat.</span>` : ''}</td><td class="right num">${pz.unit ? fmtEuro(pz.unit) : '—'}</td>
            <td class="right num">${pz.value ? fmtEuro(pz.value) : '—'}</td></tr>`;
    }).join('');
    const total = monthPrizes(y).reduce((a, b) => a + b, 0);
    $('#prizeCard').innerHTML = `
        <h2>Prémio de volume · ${y}</h2>
        <p class="help" style="margin:4px 0 12px">Por cada unidade vendida no mês (fichas com mês de venda, só categorias VP e VCL; VO e fichas sem categoria não contam) recebe o
            valor unitário do escalão atingido: ex. 8 unidades × 80 € = 640 €. Soma-se às comissões das vendas desse mês.
            Os escalões são definidos para cada ano.</p>
        <div class="prize-layout">
            <div class="table-wrap">
                <table class="prize-table">
                    <thead><tr><th>Unidades</th><th class="right">Valor unitário</th><th></th></tr></thead>
                    <tbody>${tiers.length ? first + rows : `<tr><td colspan="3" class="empty">Sem prémio definido para ${y}.</td></tr>`}</tbody>
                </table>
                <form class="prize-form" id="prizeForm" autocomplete="off">
                    <label>A partir de <input class="input" name="Minimo" type="number" min="1" step="1" required placeholder="5"> unidades</label>
                    <label>valor unitário <input class="input" name="Valor" inputmode="decimal" required placeholder="40"> €</label>
                    <button class="btn primary" type="submit">Adicionar</button>
                </form>
                <p class="help" style="margin:6px 0 0">Um escalão com as mesmas unidades substitui o anterior.</p>
            </div>
            <div class="table-wrap">
                <table class="prize-table">
                    <thead><tr><th>Mês</th><th class="right">Unidades</th><th class="right">Valor unitário</th><th class="right">Prémio</th></tr></thead>
                    <tbody>${months}</tbody>
                    <tfoot><tr><td><b>Total ${y}</b></td><td></td><td></td><td class="right num"><b>${fmtEuro(total)}</b></td></tr></tfoot>
                </table>
            </div>
        </div>`;
    $('#prizeForm').onsubmit = submitPrize;
    $$('#prizeCard [data-del-prize]').forEach(b => b.onclick = () => deletePrize(b.dataset.delPrize));
}

async function submitPrize(e) {
    e.preventDefault();
    const f = e.target, y = state.year;
    const min = Math.round(num(f.Minimo.value)), value = numInput(f.Valor.value);
    if (!(min >= 1)) { toast('Indique a partir de quantas unidades (1 ou mais).', 'err'); return; }
    if (!Number.isFinite(value) || value < 0) { toast('Indique o valor por unidade.', 'err'); return; }
    const rec = { Tipo: 'Premio', Ano: String(y), Mes: '', Metrica: 'comissao', Categoria: 'Total', Minimo: String(min), Valor: String(value), Obs: '' };
    const same = state.objetivos.find(o => isPrize(o) && +o.Ano === y && Math.round(num(o.Minimo)) === min);
    try {
        const res = same ? await store.update('objetivos', same.ID, rec) : await store.create('objetivos', rec);
        state.objetivos = state.objetivos.filter(o => o.ID !== res.record.ID).concat(res.record);
        state.versions.objetivos = res.version;
        renderAll();
        toast(same ? 'Escalão atualizado.' : 'Escalão adicionado.', 'good');
    } catch (err) { fail(err); }
}

async function deletePrize(id) {
    if (!confirm('Apagar este escalão do prémio de volume?')) return;
    try {
        const res = await store.remove('objetivos', id);
        state.objetivos = state.objetivos.filter(o => o.ID !== id);
        state.versions.objetivos = res.version;
        renderAll();
    } catch (e) { fail(e); }
}

// ============================================================ export
/** PC: a normal download. Phone: a choice of Abrir / Partilhar / Guardar (the tap on the choice
 *  also lets the phone open the share sheet, even when making the file took a while). */
async function saveFile(blob, name) {
    if (!matchMedia('(pointer: coarse)').matches) return downloadFile(blob, name);
    const file = new File([blob], name, { type: blob.type });
    const canShare = !!(navigator.canShare && navigator.canShare({ files: [file] }));
    $('#fileName').textContent = name;
    $('#fileShare').classList.toggle('hidden', !canShare);
    $('#fileModal').classList.remove('hidden');
    const close = () => $('#fileModal').classList.add('hidden');
    $('#fileCancel').onclick = $('#fileClose').onclick = close;
    $('#fileSave').onclick = () => { close(); downloadFile(blob, name); };
    $('#fileOpen').onclick = () => { close(); openFile(blob, name); };
    $('#fileShare').onclick = async () => {
        close();
        try { await navigator.share({ files: [file], title: name }); }
        catch (e) { if (e.name !== 'AbortError') downloadFile(blob, name); }
    };
}
function downloadFile(blob, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 60000);
    toast(`Ficheiro guardado: ${name}`, 'good');
}
/** Opens the file in the phone's viewer (PDF) or app (Excel). Where the browser can't show it
 *  itself (Android), it is downloaded and the phone offers to open it. */
function openFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) { URL.revokeObjectURL(url); return downloadFile(blob, name); }
    setTimeout(() => URL.revokeObjectURL(url), 5 * 60000);
}

// ============================================================ sale card as PDF
const PDF_LIB = 'https://cdn.jsdelivr.net/npm/jspdf@2.5.2/dist/jspdf.umd.min.js';
const PDF_C = { red: '#b3262d', redLight: '#fbe9e9', rule: '#f0c8c8', text: '#2b2b2b', dim: '#7d6b6b', mark: '#c8102e' };

function loadLib(src, ready) {
    if (ready()) return Promise.resolve();
    return new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = () => (ready() ? resolve() : reject(new Error('Biblioteca não carregou.')));
        s.onerror = () => reject(new Error('Sem ligação à internet para gerar o ficheiro.'));
        document.body.appendChild(s);
    });
}
/** The standard PDF fonts only have Latin-1 (+ €): replace what they can't draw */
function pdfText(v) {
    return String(v ?? '').replace(/[\u00A0\u202F\u2007]/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
        .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/[^\n\x20-\xFF€]/g, '').trim();
}
/** Plain-text value of a card field, as shown in the card */
function pdfValue(rec, key, type) {
    const v = rec[key];
    switch (type) {
        case 'money': return pdfText(Number.isFinite(num(v)) ? fmtEuro(num(v), 2) : v);
        case 'percent': { const p = taxaPct(v); return Number.isFinite(p) ? pdfText(fmtNum(p, 2) + '%') : ''; }
        case 'int': return pdfText(Number.isFinite(num(v)) ? fmtNum(num(v)) : v);
        case 'date': { const iso = toIsoDate(v); return iso ? fromIsoDate(iso) : pdfText(v); }
        case 'mes': return isOpen(rec) ? 'Em aberto' : pdfText(v);
        case 'cat': return catOf(rec);
        case 'prop': return propOf(rec) || pdfText(v);
        case 'tipo': return tipoOf(rec) || pdfText(v);
        default: return pdfText(v);
    }
}
/** The double chevron, as a filled shape: (cx, top) = apex of the upper one, w = width */
function pdfChevrons(doc, cx, top, w) {
    const s = w * 0.27, t = w * 0.155, gap = w * 0.075;   // slope height, arm thickness, gap
    const one = y0 => {
        const pts = [[cx, y0], [cx + w / 2, y0 + s], [cx + w / 2, y0 + s + t], [cx, y0 + t], [cx - w / 2, y0 + s + t], [cx - w / 2, y0 + s]];
        const deltas = pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]);
        doc.lines(deltas, pts[0][0], pts[0][1], [1, 1], 'F', true);
    };
    one(top);
    one(top + t + gap);
}
function pdfWatermark(doc) {
    doc.saveGraphicsState();
    doc.setGState(new doc.GState({ opacity: 0.05 }));
    doc.setFillColor(PDF_C.mark);
    pdfChevrons(doc, 105, 118, 150);
    doc.restoreGraphicsState();
}

/** Header used by every PDF: light red band, small chevrons, kicker / title / subtitle, salesperson */
function pdfHeader(doc, kicker, title, sub) {
    const W = 210, M = 16;
    pdfWatermark(doc);
    doc.setFillColor(PDF_C.redLight); doc.rect(0, 0, W, 40, 'F');
    doc.setFillColor(PDF_C.red); doc.rect(0, 40, W, 1.2, 'F');
    doc.setFillColor(PDF_C.red); pdfChevrons(doc, M + 8, 12, 16);
    doc.setTextColor(PDF_C.red); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
    doc.text(kicker, M + 21, 14);
    doc.setTextColor(PDF_C.text); doc.setFontSize(17);
    doc.text(doc.splitTextToSize(pdfText(title), 110)[0] || '', M + 21, 23);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(PDF_C.dim);
    doc.text(doc.splitTextToSize(pdfText(sub), 120)[0] || '', M + 21, 30);
    doc.setTextColor(PDF_C.text); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text('Luís Alves', W - M, 15, { align: 'right' });
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(PDF_C.red);
    doc.text('Auto Benfica', W - M, 21, { align: 'right' });
    doc.setTextColor(PDF_C.dim); doc.setFontSize(8);
    doc.text(`Emitido em ${fromIsoDate(isoDay(new Date()))}`, W - M, 30, { align: 'right' });
}
function pdfFooters(doc) {
    const W = 210, H = 297, M = 16, pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
        doc.setPage(p);
        doc.setDrawColor(PDF_C.rule); doc.setLineWidth(0.3); doc.line(M, H - 14, W - M, H - 14);
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(PDF_C.dim);
        doc.text('Luís Alves  ·  Auto Benfica', M, H - 9);
        doc.text(`Página ${p} de ${pages}`, W - M, H - 9, { align: 'right' });
    }
}
const pdfFileName = s => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() + '.pdf';

async function exportCardPdf() {
    const rec = state.card && state.card.record;
    if (!rec) return;
    try { await loadLib(PDF_LIB, () => window.jspdf && window.jspdf.jsPDF); }
    catch (e) { toast(e.message, 'err'); return; }
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    const W = 210, H = 297, M = 16, colW = (W - 2 * M - 8) / 2;
    const name = pdfText(rec.Cliente_Nome) || 'Cliente';
    pdfHeader(doc, 'FICHA DE VENDA', name, [pdfValue(rec, 'Mes', 'mes'), pdfText(rec.Modelo)].filter(Boolean).join('  ·  '));

    let y = 49;
    const newPage = () => { doc.addPage(); pdfWatermark(doc); y = 20; };
    const fits = h => { if (y + h > H - 17) newPage(); };

    for (const sec of SECTIONS) {
        const fields = sec.fields.map(([key, label, type = 'text', size]) => ({ label, value: pdfValue(rec, key, type), wide: size === 'wide' || type === 'textarea' }))
            .filter(f => f.value);
        if (!fields.length) continue;
        fits(20);
        doc.setFillColor(PDF_C.redLight); doc.roundedRect(M, y - 5.5, W - 2 * M, 8, 1.5, 1.5, 'F');
        doc.setFillColor(PDF_C.red); doc.rect(M, y - 5.5, 1.4, 8, 'F');
        doc.setTextColor(PDF_C.red); doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
        doc.text(sec.title.toUpperCase(), M + 5, y);
        y += 7.5;
        // two columns; a wide field takes the whole row
        for (let i = 0; i < fields.length;) {
            const row = fields[i].wide || !fields[i + 1] || fields[i + 1].wide ? [fields[i]] : [fields[i], fields[i + 1]];
            const width = row.length === 1 && row[0].wide ? W - 2 * M : colW;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
            const lines = row.map(f => doc.splitTextToSize(f.value, width));
            const h = 4.4 + Math.max(...lines.map(l => l.length)) * 4.2;
            fits(h + 2);
            row.forEach((f, k) => {
                const x = M + k * (colW + 8);
                doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(PDF_C.dim);
                doc.text(f.label.toUpperCase(), x, y);
                doc.setFontSize(10); doc.setTextColor(PDF_C.text);
                doc.text(lines[k], x, y + 4.4);
            });
            y += h;
            doc.setDrawColor(PDF_C.rule); doc.setLineWidth(0.2); doc.line(M, y - 2, W - M, y - 2);
            y += 1.6;
            i += row.length;
        }
        y += 3;
    }

    pdfFooters(doc);
    await saveFile(doc.output('blob'), pdfFileName(`Ficha ${name} ${pdfValue(rec, 'Mes', 'mes')}`));
}

// ============================================================ RI de preparação VN
/** Opens the form of the workshop request, filled in from the sale card; the rest is typed there */
function openRi() {
    const rec = state.card && state.card.record;
    if (!rec) return;
    const f = $('#riForm');
    f.reset();
    f.modelo.value = rec.Modelo || '';
    f.chassis.value = (rec.Chassi || '').toUpperCase();
    f.matricula.value = (rec.Matricula || '').toUpperCase();
    f.cliente.value = rec.Cliente_Nome || '';
    f.querySelector('[name=oficina][value="Auto Benfica"]').checked = true;
    f.entrega.value = toIsoDate(rec.Data_Entrega);
    f.por.value = 'Luís Alves';
    f.data.value = isoDay(new Date());
    $('#riModal').classList.remove('hidden');
    f.modelo.focus();
}
const closeRi = () => $('#riModal').classList.add('hidden');

/** The workshop's own form, drawn box by box as the original (REQ ... .pdf): its layout and words, not the theme of the reports */
const RI_LOGO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEAAAAAAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCABwAKMDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD9U6KKKACim7hTqACiiigAooooAKKhZtqlixCgdiOB6kmvJviR+1l8IvhJeNZ+LPiHoWj30YxJYmczXCn3jjy4/wC+aAPX6K+fvC/7enwC8Z6iljpvxR0QXD9PtrPZr+cwQV7tYajb6nbJc2lxHdW8n3JYHWRD9GFAFuiiigAooooAKKKKACiiigAooooAKKKKAEwPQUtFFABRRRQAVR1HVLXSrO4vLyeO2tII2kmnmk2JGi9WLdqvV8I/8FEviBrnj/xH4H/Zq8C3TQa744mWXXJomJNppytzuwej7ZGYHqsRB+9QBxniz40/FL/goL491TwJ8FdTuPBHwm0q5EGr+NwrJJebRkxxsCCAc5WNTubhnKKdte3/AAn/AOCZ/wACfhrp0f2rwqvjTU3UmbU/Ecn2lpD6iL/Uj/vmvefg/wDCPw98D/h3o3gzwvaLaaRpcSoh2gPK+cvI+OrMeSx5Peqfxo+OHg34CeC7rxN411iPStORdicK09y+D+7ij6u/6UAee+M/2APgD4305rO6+GWi6eD92fSYzZSj6NFg18r+KvhZ8XP+Cb963jL4a65f/ET4MQkyav4S1SYm40+3z88iYBCqP+eqAbc/PGwya+o/2Wf23Ph9+1TYzR6HNNoviS1O648P6oyJcqnHzxkHEic9ufXFfQ9xaw3du8E8Mc0Ei7XjkUMrD0IPBFAHn3wV+NPhv9oD4b6X4z8JXzXOmXkZ3RZAltpRjdFIOcOnQjofcV6NX5xeG7D/AIYC/bisfDNsfsvwd+LBC2Nu5xFp+oK5ACdhiR0Xt8lwg/5Z8fo7QAUUUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFfn9+xvbD41fty/H/AOLN4iz2miXQ8M6M5G5UVGMRdP7p8u3HI7TP/eOfvueTbDIQcHbmvwc+Ff7eOtfs8/Bbxj4R8GWTWnjLxJr9zqNx4iuVEgtrd4o0Uxr/ABTBlc7m+QbvunNAH6g/tg/t3+DP2V9FksTNH4j8d3EBe00C3mGUz0e4Yf6tD6dWx8oHWvygt9J+Nv8AwUd+MpZxNrN6OJbiUNDpmjW7fdHHyxLwdqcyP6uea7f9kn9gDx/+1x4hPjbxne3ujeDbqX7Tca5qBaS91N25P2ffkvnj96/y+gfpX2T8ev2wfhT+wD4H/wCFYfB/RbHUPFdqpj+xwZe2tJehkvZgd0s3HMeS3TJTigD4c/aN/Yo+J37E+u6V4z0bUrnVdBtJVlt/FWiBreWwnHaYDmE/3SSQ2eeTsr7N/Yn/AOCplj8Rf7N8G/Fq5t9G8TyEQWviFgI7TUH4wJQBiF/9riP2FcP+yX/wVNtvELSeB/j79lurK+Bgi8SmzT7M0cg5ivIcYCnJG9RsxwVx89Zn7Yv/AASzjS0uvH/wMhTVdKmU3MnheBvMxHjIezcE+YO+w9um+gD6f/4KjfDpfHX7KOp6/aAjWPCN1b67Z3ERHmKAwWUqw6rtk3HHGYwewr6H+AvxEPxZ+CvgbxfvVpta0a2vJdp4WZol8xfwcOPwr8WfhZ+3j4u8E/Brxn8H/iBbXviTwxqWlXmk2j3bgXukStGYwgL8uiuRmNvmUfdI6V+of/BM27a//Ym+G5kyWihu4gT1wt7cAflQB9S0UUUAFFFFABRRRQAUUUUAFFFFABRRRQAUUUUANKKwIIBBGMEV+On7EP7IXw98XfF74uav8TnWW3+HmtNBJo986pakGST97cM33lTy2G08Nnv3/Y2vxS/4KX/BzxT4J/aivofDLXa6J8VPslzHZW8xjiu71GWJomAIViHYP8/TzyaAO5/bK/4KkyahbXPgH4ITHS9GjH2W58TxR+TJMuMFLROsSH++3zemK5P9jD/gmHr3xols/G/xV+16D4QlIng05iVvdXB7knmKM/3vvOPuYBD19M/sV/8ABLrQ/hDHa+L/AInQW/iLxltElvpoKyWOndOcH/Wy9eT8g9O9foMFA6ACgD82/wBsf/glNoXimxk8T/Beyg8Pa7boDL4cD7LW9Az/AKlm4ik46fd+lfJf7LP7c/xH/Yw8TTeCPF9hfan4VtpjBeeHtQDJeaa3rAWOEP8AsH5T7da/djAHavmr9rj9iPwR+1XopkvoI9E8ZQR4svEVrGDIp5wky4HmRduTkZ4oA+Wf23/hh8Dv2kv2ctd/aD8E6jDb67psMLTXWnQ/NdM7JGLe7iJ4lzIB5h546kV9af8ABPzwpN4O/Y8+GFhOjRTyaZ9tZW4P+kSNOP0kFfjpdfssfFHwN8f7D4DX80tlL4mu4ElisLotZ3tp5ob7SQOsaCIuN43AxngZr9/dA0Wz8K6Dp2kafAIdPsYIrS3iXokaqFUY7AAAD0xQBrUU3cKNwoAdRTdwo3CgB1FN3CjcKAHUUUUAFFFFABRTdwp1ABRRRQAV8+ftkfsz2X7UXwev9AhlSy8T2U51DQ9RPHk3aYXaT2Vh8h/Bu1fQdN2LnO0Zznp7YoA+Mf2JP2x5vH0M3wr+KbP4b+MPh4vZ3cGony21PyxzIhPDSqBlwOD99cqcD7Qr5p/ak/Yj8EftNww6tctdeGvHNgE+w+KdLAW5jCHKLIBjeqnoCd47EV4XZp+3R+z6TplougfHHQoTtguryQC8Mfq7GSKXd7sZaAP0KrxL9pX9qLwh+y54Gudc8S3sc+ozI/8AZuhxyBbq/mydqopyQufvSEbVxwOcV80XPxV/bx+IwXS9K+GXhf4d+ZwdYvbiKTb7hWuJT+Ub11PwS/4J2W2m+M4/iR8afFU3xW+IrbHja/LPYWzL9wKrZ8xlPTOEGeI6AKf7BXwN8TeIfFGt/tF/Fa3b/hPvFwJ0qzkyDp2nuAVO0/cZ0woXqsar3kYV9yiNRnCgZGOnal2j0FLQAmB6CjA9BS0UAJgegowPQUtFACYHoKMD0FLRQAUUUUAFFFFACYHoKWiigAorkPid43Hw0+G3irxfNbS38eh6Zdam9rD96VYY3kCr7kDFfPPw38OftBfGf4f6D43l+OWneER4htItTh0bQ/ClteW9pFLiSONZpnLOwQ4Oe9AH1rRXy98aPFXxG+B3w6+FtvceN38S6/qPj3SdG1TWZNJhthcWk8jiSMxJ8qLgAb154rhv2vE+OXwf8IeI/iD4e+OV4li2qW8dl4bPhmxdbeKe6SHylmKlnMayZy33sUAfbVIQGGCMj0NfKPxDsvjD+z38B/il4v1b4yXHju/sNCa40xbrw7Z2QsZ05Mn7tf3o/wBlq8i8UfGfxn4CvtA0bxR+07q+n+JNZsIdQs9PsfhlHdi8Ekfm/uJIw6yrn5cKQe1AH6F7QQRgYPWjAznHPrXxVf8A7Q3xkb4IfBPS7y1tfB/xW+I+rtpU2o6nZnbp0SGRjci0PHmNEqERMcbmrU+LXhj46fAL4b638RLb46yeME8NWn9o3Wha/wCH7O2tb6GMZljMkKiVGZBhdp+99aAPrK81O1sHQXV3Fbb32J5z+XuP+zk/N94UQ6taXNzJbwXkEtxEcSwo4d1+bbyoPHNfnx+1J8TJviT8UPhVZmR9N8Pax4Lj8S2kaeBI/E91BPI/yYhKmSMBGUHBHzKPavQv2Q/Dl2vxN1/XoPEl9cyvZtJqNvqPwvi8MtemQ7opPtO0O208lSTzzigD7Vor4k/Zysv2gvj58GfDnj6X4+/2HJq3nP8A2bF4PsZY4PLneMgyFst/qz+dew/snfFbxX8SfDHi/S/G72Vz4p8HeI7rw7e6hpi7IL4xbHWdU/hBEg+X2oA96ooooAKKKKACiiigAooooAKKKKAIL2wttStJ7S7t4rq1nRopYJkDpIjAhlZTwQQSCD1Br5utf2HfCfh0T2/hbxz8SPB2kbt8eiaD4qmis7b/AGIkKuyD2Br6YpMD0oA8cvf2bdC1fwP4U8N61rniLxBF4Y1y38Q2V9qt+ZruS5hlaSMSSsuWTLlcenHauh+M/wAItA+N/gO48JeIzdx6Rc3FvdSm0kWKTdDMkyDLA8ZjA6dBXoBiQnJRSfUj/PoPypQiqSQACepA/wA+poA5D4nfDnTPiz8Ote8H6y1yuk61ataXLWjeVIqHqQWzisnxv8CfCXxE8Caf4T16xa8stPRFsb1ZDHeWUqjCywTD5o3AAwykEV6NtGc4GcYzigjNAHj/AI8/Zv8ADXxP+GumeDPFV/reuRabLHdWmvXF5s1W3uIuEmW4jQfvP9rrya4C9/Ya0PxAtvZeLviZ8TfHWgB/Nfw9r3iEPZ3JzkLKixxs4zzhjX0+VDEEgEjoSOlCqEGFAA9hQB4h8TP2WtA+I/jXS/GEXiHxT4O13TdK/sa3n8J6oLD/AETzfM8o7UbIyBx04HFXfh5+zynw/wDEUesD4jfEHxRtgkgNj4j19722PmfxmPbt3L2PavYdig52jOc9O9KVDAggEHjBoA4T4N/CjRfgn8ONJ8EeHpLttF0vzhbrfSq8uJJWmO5lAz80hH0pnw3+FGi/DG/8X3OkyXfneKtZm1+/NxMsgW5lChgmeigRgAdsV3xUN1APfkUmxf7o656UAOooooAKKKKACiiigD//2Q==';

async function exportRiPdf() {
    const f = $('#riForm');
    const v = name => pdfText(f[name].value);
    const radio = name => (f.querySelector(`[name=${name}]:checked`) || {}).value || '';
    const d = name => fromIsoDate(f[name].value);
    try { await loadLib(PDF_LIB, () => window.jspdf && window.jspdf.jsPDF); }
    catch (e) { toast(e.message, 'err'); return; }
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    const LW = 0.45;   // the form's lines
    doc.setDrawColor('#000000'); doc.setTextColor('#000000'); doc.setLineCap('butt'); doc.setLineJoin('miter');

    // the labels share one size: the longest line fills the width it has on the form
    doc.setFont('helvetica', 'bold');
    const LS = 130.3 / doc.getStringUnitWidth('CAPTURA DE ÉCRAN DA VERIFICAÇÃO DE CAMPANHA A REALIZAR (<48H ANTES DA DATA ENTRGA)') * 72 / 25.4;
    const label = (text, x, y, opt = {}) => {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(opt.size || LS);
        const w = doc.getTextWidth(text), x0 = opt.center ? x - w / 2 : x;
        doc.text(text, x0, y);
        if (opt.underline) { doc.setLineWidth(0.3); doc.line(x0, y + 0.6, x0 + w, y + 0.6); }
    };
    const rect = (x, y, w, h, fill) => {
        doc.setLineWidth(LW);
        if (fill) doc.setFillColor(fill);
        doc.rect(x, y, w, h, fill ? 'FD' : 'S');
    };
    /** A value centred in its box, made smaller when it does not fit */
    const value = (text, x, y, w, h, bold) => {
        if (!text) return;
        let size = bold ? LS : 11;
        doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size);
        while (size > 6 && doc.getTextWidth(text) > w - 3) doc.setFontSize(size -= 0.5);
        doc.text(text, x + w / 2, y + h / 2 + size * 0.3528 * 0.36, { align: 'center' });
    };
    const mid = (y, h) => y + h / 2 + LS * 0.3528 * 0.36;   // baseline of a label beside a box
    const tick = (x, y, w, h) => {   // ✓ in the middle of a box
        const cx = x + w / 2, cy = y + h / 2;
        doc.setLineWidth(0.55); doc.setLineJoin('round'); doc.setLineCap('round');
        doc.lines([[1.4, 2.1], [2.4, -5.1]], cx - 2.1, cy + 0.4, [1, 1], 'S');
        doc.setLineJoin('miter'); doc.setLineCap('butt');
    };
    const checkBox = (x, y, w, h, on) => {   // double border, as on the form
        rect(x, y, w, h);
        doc.setLineWidth(0.2); doc.rect(x + 0.45, y + 0.45, w - 0.9, h - 0.9, 'S');
        if (on) tick(x, y, w, h);
    };

    // frame, logo and title
    rect(8.2, 19.2, 197.6, 247.6);
    doc.addImage(RI_LOGO, 'JPEG', 20.8, 21.5, 38.2, 25.8);
    doc.setFont('helvetica', 'bold');
    const TS = 94.8 / doc.getStringUnitWidth('REQUISIÇÃO INTERNA DE PREPARAÇÃO VN') * 72 / 25.4;
    label('REQUISIÇÃO INTERNA DE PREPARAÇÃO VN', 112.1, 27.6, { center: true, size: TS, underline: true });

    // modelo, chassis, matrícula, cliente: a grey heading over the value
    const GREY = '#d9d9d9';
    [['MODELO', 18.1, 67.1, v('modelo')], ['CHASSIS', 98.4, 41.3, v('chassis')], ['MATRICULA', 152.9, 39.7, v('matricula')],
     ['CLIENTE', 18.1, 174.5, v('cliente')]].forEach(([head, x, w, val], i) => {
        const y = i < 3 ? 50.2 : 71.1;
        rect(x, y, w, 8.4, GREY);
        label(head, x + w / 2, mid(y, 8.4), { center: true });
        rect(x, y + 8.4, w, 8.2);
        value(val, x, y + 8.4, w, 8.2);
    });

    // workshop
    const of = radio('oficina');
    label('REQUISITA-SE À OFICINA DE:', 18.7, 100.5, { underline: true });
    label('AUTO BENFICA', 72.6, 101.0);
    checkBox(98.4, 95.8, 14.8, 8.2, of === 'Auto Benfica');
    label('AUTO M. ALMADA', 140.3, 101.0);
    checkBox(177.1, 95.5, 15.6, 8.4, of === 'Auto M. Almada');

    // work to be done
    label('DESCRIÇÃO DOS TRABALHOS:', 18.7, 115.6, { underline: true });
    label('PREPARAÇÃO DE VEICULO NOVO PARA ENTREGA A CLIENTE FINAL EM', 18.9, mid(121.2, 8.2));
    rect(126.4, 121.2, 66.2, 8.2); value(d('entrega'), 126.4, 121.2, 66.2, 8.2);
    label('PREPARAÇAO DE VEICULO PARA EXPOSIÇÃO EM:', 18.9, mid(133.7, 8.2));
    rect(126.4, 133.7, 66.2, 8.2); value(d('exposicao'), 126.4, 133.7, 66.2, 8.2);

    const pecas = radio('pecas');
    label('REQUISIÇÃO DE PEÇAS  / ACESSÓRIOS:', 18.9, mid(150.4, 8.1));
    [[85.2, 13.2, 'SIM'], [98.4, 14.7], [113.1, 13.3, 'Nº OR'], [126.4, 26.6], [164.1, 13.0, 'NÃO'], [177.1, 15.5]].forEach(([x, w, t]) => {
        rect(x, 150.4, w, 8.1);
        if (t) label(t, x + w / 2, mid(150.4, 8.1), { center: true });
    });
    if (pecas === 'SIM') tick(98.4, 150.4, 14.7, 8.1);
    if (pecas === 'NAO') tick(177.1, 150.4, 15.5, 8.1);
    value(v('nor'), 126.4, 150.4, 26.6, 8.1);

    label('MONTAGEM DE:', 18.9, mid(162.9, 8.1));
    rect(55.5, 162.9, 137.1, 8.1); value(v('montagem'), 55.5, 162.9, 137.1, 8.1);

    [['midtronics', 'TICKET MIDTRONICS EM CASO DE SUBSTITUIÇÃO BATERIA OU CARGA 1º TICKET', 175.3],
     ['campanha', 'CAPTURA DE ÉCRAN DA VERIFICAÇÃO DE CAMPANHA A REALIZAR (<48H ANTES DA DATA ENTRGA)', 187.8],
     ['manutencao', 'PLANO DE MANUTENÇÃO', 200.2]].forEach(([name, text, y]) => {
        label(text, 18.9, mid(y, 8.1));
        rect(177.0, y, 15.6, 8.1);
        if (f[name].checked) tick(177.0, y, 15.6, 8.1);
    });

    // notes: two lines of the box
    label('OBS:', 18.9, mid(216.9, 8.0));
    rect(35.4, 216.9, 157.2, 16.1);
    doc.setLineWidth(LW); doc.line(35.4, 225.0, 192.6, 225.0);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10);
    doc.splitTextToSize(v('obs'), 157.2 - 4).slice(0, 2).forEach((line, i) => doc.text(line, 37.4, 216.9 + 8.0 * i + 5.4));

    // requested by
    label('REQUISITADO POR:', 24.4, mid(245.9, 8.1));
    rect(55.5, 245.9, 70.9, 8.1); value(v('por').toUpperCase(), 55.5, 245.9, 70.9, 8.1, true);
    label('DATA:', 143.1, mid(245.9, 8.1));
    rect(153.0, 245.9, 39.6, 8.1); value(d('data'), 153.0, 245.9, 39.6, 8.1);

    const id = (v('chassis').slice(-8) || v('matricula')) || 'Preparação';
    await saveFile(doc.output('blob'), pdfFileName(`RI ${id} ${v('cliente')}`));
}

/** The report of the sales in the table, for the metric chosen (Unidades / Faturação / Comissões).
 *  Both exports draw it: the PDF and the Excel have the same title, columns, month headings and totals.
 *  Unidades and Faturação carry no commission values. */
function reportSpec() {
    const key = r => { const p = parseMes(r.Mes); return p ? p.y * 100 + p.m : 999999; };   // oldest first, open last
    const rows = (state.visibleRows || []).slice().sort((a, b) => key(a) - key(b));
    const title = state.search.trim() ? `Pesquisa: ${state.search.trim()}`
        : state.openOnly ? 'Vendas em aberto'
        : state.month ? mesLabel(state.year, state.month) : `Ano ${state.year}`;
    const money = v => { const n = num(v); return Number.isFinite(n) ? n : ''; };
    const modelo = { label: 'Modelo', w: 0, get: r => pdfText(r.Modelo) || '-' };
    const matricula = { label: 'Matrícula', w: 22, get: r => pdfText(r.Matricula) };
    const dataMat = { label: 'Data matrícula', w: 23, date: true, get: r => toIsoDate(r.Data_de_Matricula) || '' };   // ISO date or ''
    const categoria = { label: 'Categoria', w: 17, get: r => catOf(r) || '-' };
    let kicker, cols, box, name;
    if (state.metric === 'comissao') {
        kicker = 'COMISSÕES E PRÉMIO DE VOLUME'; name = 'Comissões';
        cols = [modelo, matricula, dataMat, categoria,
            { label: 'Comissão', w: 22, euro: true, sum: true, get: r => money(r.Comissao) },
            { label: 'Prémio de volume', w: 28, euro: true, sum: true, get: r => salePrize(r) || '' }];      // '' = no prize: open sale, VO or tier not reached
        box = { label: 'Comissões + prémio', euro: true };
    } else if (state.metric === 'faturacao') {
        kicker = 'RELATÓRIO DE FATURAÇÃO'; name = 'Faturação';
        cols = [modelo, matricula, dataMat, categoria,
            { label: 'Valor da venda', w: 30, euro: true, sum: true, get: r => money(r.Valor_Venda) }];
        box = { label: 'Faturação total', euro: true };
    } else {
        kicker = 'RELATÓRIO DE UNIDADES'; name = 'Unidades';
        cols = [modelo, matricula, dataMat, categoria, { label: 'Propulsão', w: 28, get: r => propOf(r) || pdfText(r.Propulsao) || '-' }];
        const byCat = [...CATS.map(c => [c, rows.filter(r => catOf(r) === c).length]),
            ['sem categoria', rows.filter(r => !catOf(r)).length]].filter(([, n]) => n);
        box = { label: 'Unidades vendidas', value: () => rows.length,
            note: byCat.map(([c, n]) => `${c} ${n}`).join('  ·  ') };
    }
    const fixed = cols.reduce((a, c) => a + c.w, 0) + 2 * (cols.length - 1);
    cols[0].w = 178 - fixed;                                   // Modelo takes the rest of the A4 width
    const totals = cols.map(c => (c.sum ? rows.reduce((a, r) => { const v = c.get(r); return a + (typeof v === 'number' ? v : 0); }, 0) : null));
    if (!box.value) box.value = t => t.reduce((a, v) => a + (v ?? 0), 0);   // money reports: the box adds the summed columns
    return { rows, title, kicker, name, cols, totals, box, sub: $('#tableCaption').textContent,
        multiMonth: new Set(rows.map(r => r.Mes || '')).size > 1,
        mesLabel: r => (isOpen(r) ? 'Em aberto' : pdfText(r.Mes)) };
}
const exportFileName = (spec, ext) => pdfFileName(`${spec.name} ${spec.title}`).replace(/\.pdf$/, '.' + ext);

async function exportReportPdf() {
    const spec = reportSpec();
    if (!spec.rows.length) { toast('Nada para exportar.'); return; }
    try { await loadLib(PDF_LIB, () => window.jspdf && window.jspdf.jsPDF); }
    catch (e) { toast(e.message, 'err'); return; }
    const doc = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4' });
    const W = 210, H = 297, M = 16;
    pdfHeader(doc, spec.kicker, spec.title, spec.sub);

    // x = left edge of each column; number columns are right-aligned at x + w
    let x = M;
    const cols = spec.cols.map(c => { const o = { ...c, x }; x += c.w + 2; return o; });
    const at = c => (c.euro ? c.x + c.w : c.x);
    const opt = c => (c.euro ? { align: 'right' } : undefined);
    const euro = v => (v === '' || !Number.isFinite(v) ? '' : pdfText(fmtEuro(v, 2)));
    let y = 50;
    const head = () => {
        doc.setFillColor(PDF_C.redLight); doc.rect(M, y - 5, W - 2 * M, 8, 'F');
        doc.setFillColor(PDF_C.red); doc.rect(M, y - 5, 1.4, 8, 'F');
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(PDF_C.red);
        cols.forEach((c, i) => doc.text(pdfText(c.label.toUpperCase()), i ? at(c) : c.x + 4, y, opt(c)));
        y += 8;
    };
    const fits = h => { if (y + h > H - 20) { doc.addPage(); pdfWatermark(doc); y = 22; head(); } };
    head();

    let lastMes = null;
    for (const r of spec.rows) {
        if (spec.multiMonth && (r.Mes || '') !== lastMes) {          // month heading when there are several
            lastMes = r.Mes || '';
            fits(16);
            doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(PDF_C.dim);
            doc.text(spec.mesLabel(r).toUpperCase(), M + 4, y + 1);
            y += 6;
        }
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(PDF_C.text);
        // Modelo wraps onto a second line when long (more than two lines: cut with "...")
        let model = doc.splitTextToSize(String(cols[0].get(r)), cols[0].w - 6);
        if (model.length > 2) model = [model[0], doc.splitTextToSize(model.slice(1).join(' '), cols[0].w - 10)[0] + '...'];
        const extra = (model.length - 1) * 4;
        fits(8 + extra);
        doc.text(model, M + 4, y, { lineHeightFactor: 1.2 });
        cols.slice(1).forEach(c => {
            const v = c.get(r);
            const txt = c.euro ? (v === '' ? (isOpen(r) ? '' : '-') : euro(v)) : c.date ? (v ? fromIsoDate(v) : '-') : String(v);
            doc.text(doc.splitTextToSize(txt, c.w)[0] || '', at(c), y, opt(c));
        });
        doc.setDrawColor(PDF_C.rule); doc.setLineWidth(0.2); doc.line(M, y + 2.6 + extra, W - M, y + 2.6 + extra);
        y += 7 + extra;
    }

    // totals row, then the summary box
    fits(24);
    doc.setFillColor(PDF_C.red); doc.rect(M, y - 3.4, W - 2 * M, 0.6, 'F');
    y += 3;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(PDF_C.text);
    doc.text(`Total  ·  ${spec.rows.length} venda(s)`, M + 4, y);
    cols.forEach((c, i) => { if (spec.totals[i] != null) doc.text(euro(spec.totals[i]), at(c), y, { align: 'right' }); });
    y += 9;
    const bv = spec.box.value(spec.totals);
    doc.setFillColor(PDF_C.redLight); doc.roundedRect(W - M - 84, y - 5.5, 84, 9, 1.5, 1.5, 'F');
    doc.setFontSize(10.5); doc.setTextColor(PDF_C.red);
    doc.text(spec.box.label, W - M - 80, y);
    doc.text(spec.box.euro ? euro(bv) : fmtNum(bv), W - M - 4, y, { align: 'right' });
    if (spec.box.note) {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(PDF_C.dim);
        doc.text(spec.box.note, W - M - 4, y + 8, { align: 'right' });
    }

    pdfFooters(doc);
    await saveFile(doc.output('blob'), exportFileName(spec, 'pdf'));
}

/** The same report as an Excel sheet: header band, red table head, month headings, totals and the
 *  summary box, with the PDF's colours (cell styles need xlsx-js-style, a SheetJS build with styles). */
const XLSX_LIB = 'https://cdn.jsdelivr.net/npm/xlsx-js-style@1.2.0/dist/xlsx.bundle.js';
async function exportReportExcel() {
    const spec = reportSpec();
    if (!spec.rows.length) { toast('Nada para exportar.'); return; }
    try { await loadLib(XLSX_LIB, () => window.XLSX && window.XLSX.utils && window.XLSX.write); }
    catch (e) { toast(e.message, 'err'); return; }
    const rgb = c => c.replace('#', '').toUpperCase();
    const font = (o = {}) => ({ name: 'Calibri', sz: 10, color: { rgb: rgb(PDF_C.text) }, ...o });
    const fill = c => ({ patternType: 'solid', fgColor: { rgb: rgb(c) } });
    const line = (c, style = 'thin') => ({ style, color: { rgb: rgb(c) } });
    const EURO = '#,##0.00 "€"';
    const n = spec.cols.length, last = n - 1;
    const ws = {}, merges = [];
    let row = 0;
    const put = (r, c, v, s, z) => {
        const cell = typeof v === 'number' ? { t: 'n', v } : v && v.f ? { t: 'n', ...v } : { t: 's', v: v == null ? '' : String(v) };
        if (s) cell.s = s;
        if (z) cell.z = z;
        ws[XLSX.utils.encode_cell({ r, c })] = cell;
    };
    const band = (r, s = {}) => { for (let c = 0; c < n; c++) put(r, c, '', { fill: fill(PDF_C.redLight), ...s }); };

    // header band (rows 1-3), like the PDF's
    for (let r = 0; r < 3; r++) band(r, r === 2 ? { border: { bottom: line(PDF_C.red, 'thick') } } : {});
    const bandS = (f, al = 'left', r = 0) => ({ fill: fill(PDF_C.redLight), font: f, alignment: { horizontal: al, vertical: 'center' },
        ...(r === 2 ? { border: { bottom: line(PDF_C.red, 'thick') } } : {}) });
    put(0, 0, spec.kicker, bandS(font({ bold: true, sz: 9, color: { rgb: rgb(PDF_C.red) } })));
    put(1, 0, pdfText(spec.title), bandS(font({ bold: true, sz: 16 })));
    put(2, 0, pdfText(spec.sub), bandS(font({ sz: 9.5, color: { rgb: rgb(PDF_C.dim) } }), 'left', 2));
    put(0, last, 'Luís Alves', bandS(font({ bold: true, sz: 11 }), 'right'));
    put(1, last, 'Auto Benfica', bandS(font({ color: { rgb: rgb(PDF_C.red) } }), 'right'));
    put(2, last, `Emitido em ${fromIsoDate(isoDay(new Date()))}`, bandS(font({ sz: 8, color: { rgb: rgb(PDF_C.dim) } }), 'right', 2));
    row = 4;

    // table head
    const headRow = row;
    spec.cols.forEach((c, i) => put(row, i, c.label.toUpperCase(), {
        fill: fill(PDF_C.redLight), font: font({ bold: true, sz: 8.5, color: { rgb: rgb(PDF_C.red) } }),
        alignment: { horizontal: c.euro ? 'right' : 'left', vertical: 'center' },
        border: i === 0 ? { left: line(PDF_C.red, 'thick') } : undefined,
    }));
    row++;

    const first = row;
    let lastMes = null;
    const cellS = c => ({ font: font(), alignment: { horizontal: c.euro ? 'right' : 'left' }, border: { bottom: line(PDF_C.rule) } });
    for (const r of spec.rows) {
        if (spec.multiMonth && (r.Mes || '') !== lastMes) {
            lastMes = r.Mes || '';
            put(row, 0, spec.mesLabel(r).toUpperCase(), { font: font({ bold: true, sz: 8.5, color: { rgb: rgb(PDF_C.dim) } }) });
            row++;
        }
        spec.cols.forEach((c, i) => {
            const v = c.get(r);
            if (c.date) {                                  // a real Excel date, so it sorts and filters as one
                const [yy, mm, dd] = v ? v.split('-').map(Number) : [];
                return put(row, i, v ? (Date.UTC(yy, mm - 1, dd) - Date.UTC(1899, 11, 30)) / 864e5 : '-', cellS(c), v ? 'dd/mm/yyyy' : undefined);
            }
            put(row, i, c.euro && v === '' ? (isOpen(r) ? '' : '-') : v, cellS(c), c.euro ? EURO : undefined);
        });
        row++;
    }
    const lastData = row - 1;

    // totals row (formulas, so changes in the sheet add up) and the summary box
    const totS = (c, i) => ({ font: font({ bold: true }), alignment: { horizontal: c.euro ? 'right' : 'left' },
        border: { top: line(PDF_C.red, 'medium') } });
    spec.cols.forEach((c, i) => {
        const col = XLSX.utils.encode_col(i);
        const v = i === 0 ? `Total  ·  ${spec.rows.length} venda(s)`
            : spec.totals[i] != null ? { f: `SUM(${col}${first + 1}:${col}${lastData + 1})`, v: spec.totals[i] } : '';
        put(row, i, v, totS(c, i), spec.totals[i] != null ? EURO : undefined);
    });
    row += 2;
    const bv = spec.box.value(spec.totals);
    const boxS = al => ({ fill: fill(PDF_C.redLight), font: font({ bold: true, sz: 11, color: { rgb: rgb(PDF_C.red) } }), alignment: { horizontal: al } });
    const sums = spec.cols.map((c, i) => (spec.totals[i] != null ? `${XLSX.utils.encode_col(i)}${row - 1}` : null)).filter(Boolean);
    const boxV = spec.box.euro ? { f: sums.join('+'), v: bv } : bv;
    put(row, last - 2, spec.box.label, boxS('left'));             // label over the two columns before the value
    put(row, last - 1, '', boxS('left'));
    merges.push({ s: { r: row, c: last - 2 }, e: { r: row, c: last - 1 } });
    put(row, last, boxV, boxS('right'), spec.box.euro ? EURO : '0');
    if (spec.box.note) put(row + 1, last, spec.box.note, { font: font({ sz: 9, color: { rgb: rgb(PDF_C.dim) } }), alignment: { horizontal: 'right' } });
    const end = row + (spec.box.note ? 1 : 0);

    ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: end, c: last } });
    ws['!cols'] = spec.cols.map((c, i) => ({ wch: Math.max(i === last ? 20 : 8, Math.round(c.w / 1.9)) }));
    ws['!rows'] = [{ hpt: 18 }, { hpt: 26 }, { hpt: 18 }, { hpt: 8 }, { hpt: 20 }];
    ws['!merges'] = merges;
    ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: headRow, c: 0 }, e: { r: lastData, c: last } }) };
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, spec.name);
    const bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array', bookSST: true });
    await saveFile(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), exportFileName(spec, 'xlsx'));
}

// ============================================================ birthdays
// Every time the app opens: "N clients have a birthday today" -> OK / Adiar / Cancelar.
// OK shows the list; pick a client, send the ready-made message (SMS, WhatsApp, email) or call,
// then back to the list for the next one. Per device, per day: who was contacted, snooze, cancel.
const BDAY_KEY = 'mapaVendas.aniversarios';
const BDAY_SNOOZE_MIN = 60;
const BDAY_SUBJECT = 'Feliz Aniversário';
const bdayText = nome => `Olá ${nome},\nMuitos Parabéns! Votos de um excelente aniversário.\nLuís Alves, Citroën`;
const isoDay = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const clientKey = r => norm(r.Cliente_Nome).trim() + '|' + String(r.Nif || '').trim();
const firstName = n => { const w = String(n || '').trim().split(/\s+/)[0] || ''; return w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''; };
/** First phone number with at least 9 digits, as digits (and a leading +) */
function phoneOf(r) {
    return [r.Telemovel_1, r.Telemovel_2].map(t => String(t || '').replace(/[^\d+]/g, ''))
        .find(t => t.replace(/\D/g, '').length >= 9) || '';
}
/** WhatsApp wants the country code: 9 digits = Portugal (351) */
function waNumber(t) {
    const d = t.replace(/\D/g, '');
    if (t.startsWith('+')) return d;
    if (d.startsWith('00')) return d.slice(2);
    return d.length === 9 ? '351' + d : d;
}

/** Clients whose birthday is today (29 Feb counts on 28 Feb in other years), one entry per client */
function birthdaysToday(today = new Date()) {
    const m = today.getMonth() + 1, d = today.getDate();
    const leapFix = m === 2 && d === 28 && new Date(today.getFullYear(), 1, 29).getMonth() !== 1;
    const key = r => { const p = parseMes(r.Mes); return p ? p.y * 100 + p.m : 999999; };
    const seen = new Map();
    for (const r of state.vendas.slice().sort((a, b) => key(b) - key(a))) {   // latest sale first
        const iso = toIsoDate(r.Aniversario);
        if (!iso || +iso.slice(5, 7) !== m) continue;
        const bd = +iso.slice(8, 10);
        if (bd !== d && !(leapFix && bd === 29)) continue;
        if (!seen.has(clientKey(r))) seen.set(clientKey(r), r);
    }
    return [...seen.values()];
}

function bdayState() {
    const day = isoDay(new Date());
    let s = {};
    try { s = JSON.parse(localStorage.getItem(BDAY_KEY) || '{}'); } catch { /* reset */ }
    return s.day === day ? { contacted: [], ...s } : { day, contacted: [] };
}
const bdaySave = s => localStorage.setItem(BDAY_KEY, JSON.stringify(s));
let bdayList = [];

function renderBdayChip() {
    const n = birthdaysToday().length;
    $('#bdayChip').classList.toggle('hidden', !n);
    $('#bdayCount').textContent = n;
}

/** Asks only the first time the app opens each day, on each device (localStorage);
 *  afterSnooze: the "Adiar" reminder, which asks once more. The 🎂 chip opens the list any time. */
function checkBirthdays(afterSnooze = false) {
    if (!state.vendas.length || !$('#bdayModal').classList.contains('hidden')) return;
    const s = bdayState();
    if (s.dismissed || (s.asked && !afterSnooze)) return;
    bdayList = birthdaysToday();
    const pending = bdayList.filter(r => !s.contacted.includes(clientKey(r))).length;
    if (!pending) return;
    s.asked = true;
    bdaySave(s);
    bdayAsk(pending);
}

function bdayShow(title, html) {
    $('#bdayTitle').textContent = title;
    $('#bdayBody').innerHTML = html;
    $('#bdayModal').classList.remove('hidden');
}
const bdayClose = () => $('#bdayModal').classList.add('hidden');

function bdayAsk(n) {
    bdayShow('Aniversários hoje', `
        <p class="bday-ask">🎂 ${n === 1 ? 'Hoje faz anos <b>1 cliente</b>.' : `Hoje fazem anos <b>${n} clientes</b>.`} Quer enviar os parabéns?</p>
        <div class="bday-buttons">
            <button class="btn ghost" data-a="cancel">Cancelar</button>
            <button class="btn" data-a="snooze">Adiar</button>
            <button class="btn primary" data-a="ok">OK</button>
        </div>
        <p class="help">Adiar: lembra outra vez daqui a ${BDAY_SNOOZE_MIN} minutos, se a aplicação continuar aberta. Cancelar: hoje já não lembra (a lista continua no botão 🎂 no topo).</p>`);
    $$('#bdayBody [data-a]').forEach(b => b.onclick = () => {
        const s = bdayState();
        if (b.dataset.a === 'ok') return bdayShowList();
        if (b.dataset.a === 'snooze') s.snoozeUntil = Date.now() + BDAY_SNOOZE_MIN * 60000;
        if (b.dataset.a === 'cancel') s.dismissed = true;
        bdaySave(s);
        bdayClose();
    });
}

function bdayShowList() {
    bdayList = birthdaysToday();
    const s = bdayState();
    const year = new Date().getFullYear();
    const done = bdayList.filter(r => s.contacted.includes(clientKey(r))).length;
    const items = bdayList.map((r, i) => {
        const ok = s.contacted.includes(clientKey(r));
        const by = +toIsoDate(r.Aniversario).slice(0, 4);
        const age = by > 1900 && by < year ? ` · faz ${year - by} anos` : '';
        return `<button class="bday ${ok ? 'done' : ''}" data-i="${i}">
            <span class="bday-name">${ok ? '✓' : '🎂'} ${esc(r.Cliente_Nome || 'Cliente')}<span class="sub">${age}</span></span>
            <span class="sub">${esc([r.Modelo, isOpen(r) ? 'Em aberto' : r.Mes].filter(Boolean).join(' · '))}</span>
        </button>`;
    }).join('');
    bdayShow(`Aniversários hoje · ${done}/${bdayList.length}`, `
        <p class="help" style="margin-top:0">${done === bdayList.length ? 'Todos contactados. 🎉' : 'Escolha um cliente para enviar os parabéns.'}</p>
        <div class="bday-list">${items}</div>
        <div class="bday-buttons"><button class="btn" data-a="close">Fechar</button></div>`);
    $$('#bdayBody [data-i]').forEach(b => b.onclick = () => bdayShowMessage(+b.dataset.i));
    $('#bdayBody [data-a="close"]').onclick = bdayClose;
}

function bdayShowMessage(i) {
    const r = bdayList[i];
    const tel = phoneOf(r);
    const mobile = matchMedia('(pointer: coarse)').matches;   // SMS only from a phone
    const btn = (a, label, cls = '') => `<button class="btn ${cls}" data-a="${a}">${label}</button>`;
    const actions = [
        tel && mobile ? btn('sms', '💬 SMS', 'primary') : '',
        tel ? btn('wa', '🟢 WhatsApp', mobile ? '' : 'primary') : '',
        r.Email ? btn('mail', '✉ Email') : '',
        tel ? btn('tel', `📞 Telefonar`) : '',
    ].join('');
    bdayShow(`🎂 ${r.Cliente_Nome || 'Cliente'}`, `
        <label class="help" for="bdayText" style="margin:0">Mensagem (pode alterar antes de enviar)</label>
        <textarea class="input bday-text" id="bdayText" rows="4">${esc(bdayText(firstName(r.Cliente_Nome)))}</textarea>
        <div class="sub">${[tel && `Telemóvel ${esc(tel)}`, r.Email && esc(r.Email)].filter(Boolean).join(' · ') || 'Esta ficha não tem telemóvel nem email.'}</div>
        <div class="bday-actions">${actions}</div>
        <div class="bday-buttons">
            <button class="btn ghost" data-a="back">‹ Voltar à lista</button>
            <button class="btn ghost" data-a="card">Ver ficha</button>
        </div>`);
    $$('#bdayBody [data-a]').forEach(b => b.onclick = () => {
        const a = b.dataset.a;
        if (a === 'back') return bdayShowList();
        if (a === 'card') { bdayClose(); return openCard(r.ID); }
        const text = $('#bdayText').value.trim();
        const url = {
            sms: `sms:${tel}?&body=${encodeURIComponent(text)}`,   // "?&" works on Android and iPhone
            wa: `https://wa.me/${waNumber(tel)}?text=${encodeURIComponent(text)}`,
            mail: `mailto:${r.Email}?subject=${encodeURIComponent(BDAY_SUBJECT)}&body=${encodeURIComponent(text)}`,
            tel: `tel:${tel}`,
        }[a];
        const link = document.createElement('a');
        link.href = url;
        if (a === 'wa') { link.target = '_blank'; link.rel = 'noopener'; }
        document.body.appendChild(link);
        link.click();
        link.remove();
        const s = bdayState();
        if (!s.contacted.includes(clientKey(r))) s.contacted.push(clientKey(r));
        bdaySave(s);
        bdayShowList();                                        // back to the list for the next client
    });
}

// ============================================================ daily backup
/** Dated copy of vendas.csv / objetivos.csv, once a day (PC: backup/, phone: backup_telemovel/) */
function runDailyBackup() {
    if (!store.dailyBackup) return;
    store.dailyBackup().catch(e => toast('Cópia de segurança diária não foi feita: ' + e.message, 'err'));
}

// ============================================================ settings & sync
let lastStatus = null;
/** PC only: the version published for the phone, when newer than this exe (shown as a banner) */
let newerVersion = null;
async function checkNewerVersion() {
    if (window.VENDAS_MODE !== 'local') return;          // the phone version always loads the latest
    try {
        const r = await fetch('https://nneves2.github.io/vendas_luis/app.js', { cache: 'no-cache' });
        const m = /APP_VERSION = '([^']+)'/.exec(await r.text());
        if (m && parseFloat(m[1]) > parseFloat(APP_VERSION)) { newerVersion = m[1]; renderSyncChip(); }
    } catch { /* offline: no check */ }
}
function renderSyncChip() {
    const st = lastStatus;
    if (!st) return;
    const missing = !st.data_dir_exists;
    const conflicts = st.conflicts.length;
    $('#syncDot').className = 'dot' + (missing ? ' err' : conflicts ? ' warn' : '');
    $('#syncPath').textContent = st.data_dir;
    const banners = [];
    if (missing) banners.push(`<div class="banner err">A pasta de dados <b>${esc(st.data_dir)}</b> não está acessível (o Google Drive está ligado?). Escolha outra pasta no botão no topo.</div>`);
    else if (!st.files.vendas.exists) banners.push(`<div class="banner">Não existe <b>vendas.csv</b> nesta pasta. Escolha a pasta certa no topo, ou adicione uma venda para criar o ficheiro.</div>`);
    if (newerVersion) banners.push(`<div class="banner">Está a usar a versão <b>${esc(APP_VERSION)}</b> e já existe a <b>${esc(newerVersion)}</b>.
        Feche esta janela e abra o <b>MapaVendas ${esc(newerVersion)}.exe</b> (no Ambiente de Trabalho ou na pasta do Google Drive).</div>`);
    if (conflicts) banners.push(`<div class="banner">Foram encontradas cópias em conflito na pasta de dados (${conflicts}): ${st.conflicts.map(esc).join(', ')}. Isto acontece quando duas pessoas gravam ao mesmo tempo — confira se falta alguma venda e depois apague essas cópias.</div>`);
    $('#banners').innerHTML = banners.join('');
}

async function pollStatus() {
    try {
        const st = await store.status();
        const changed = lastStatus && (st.data_dir !== lastStatus.data_dir ||
            st.files.vendas.version !== state.versions.vendas || st.files.objetivos.version !== state.versions.objetivos);
        lastStatus = st;
        renderSyncChip();
        if (changed && !(state.card && state.card.editing)) {
            await loadAll();
            if (state.card) { const r = state.vendas.find(x => x.ID === state.card.id); if (r) { state.card.record = { ...r }; renderCard(); } }
            toast('Dados atualizados com alterações feitas noutro local.');
        }
    } catch (e) {
        if (gateRunning) return;
        $('#syncDot').className = 'dot err';
        $('#syncPath').textContent = e && e.step ? 'Sessão Google terminada — toque aqui'
            : (store.capabilities.folderPicker === 'drive' ? 'Sem ligação à internet' : 'Sem ligação ao servidor');
        if (e && e.step && !(state.card && state.card.editing)) ensureReady().then(loadAll).catch(() => {});
    }
}

async function openSettings() {
    const cfg = await store.getConfig();
    $('#dataDirInput').value = cfg.data_dir;
    $('#dataDirInput').readOnly = store.capabilities.folderPicker !== 'local';
    const st = await store.status();
    const sep = st.data_dir.includes('\\') ? '\\' : (st.data_dir.includes('/') ? '/' : ' › ');
    const line = (file, info) => `<div>${info.exists ? '✓' : '○'} <code>${esc(st.data_dir + sep + file)}</code> ${info.exists ? '' : '<span class="dim">(será criado ao gravar)</span>'}</div>`;
    $('#settingsStatus').innerHTML = `<div style="margin-bottom:4px">Ficheiros nesta pasta:</div>` +
        line('vendas.csv', st.files.vendas) + line('objetivos.csv', st.files.objetivos) +
        (cfg.env_override ? '<div style="margin-top:6px">A pasta está definida pela variável de ambiente VENDAS_DATA_DIR.</div>' : '');
    $('#signOutBtn').classList.toggle('hidden', !store.canSignOut);
    $('#settingsModal').classList.remove('hidden');
}
async function saveSettings() {
    try {
        lastStatus = await store.setConfig($('#dataDirInput').value);
        $('#settingsModal').classList.add('hidden');
        await loadAll();
        toast('Pasta de dados alterada.', 'good');
    } catch (e) { $('#settingsStatus').innerHTML = `<span style="color:#ff7b72">${esc(e.message)}</span>`; }
}

// ============================================================ wiring
function syncSegments() {
    $$('#metricSeg button').forEach(b => b.classList.toggle('active', b.dataset.metric === state.metric));
    $$('#viewSeg button').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
}

function wire() {
    $$('.tab').forEach(t => t.onclick = () => { location.hash = t.dataset.tab === 'vendas' ? '' : t.dataset.tab; showTab(t.dataset.tab); });
    window.addEventListener('hashchange', applyHash);
    $$('.yearSelect').forEach(s => s.onchange = () => setYear(+s.value));
    $$('[data-year-step]').forEach(b => b.onclick = () => setYear(state.year + +b.dataset.yearStep));
    $$('#metricSeg button').forEach(b => b.onclick = () => { state.metric = b.dataset.metric; syncSegments(); renderKpis(); renderChart(); });
    $$('#viewSeg button').forEach(b => b.onclick = () => { state.view = b.dataset.view; state.month = null; syncSegments(); renderAll(); });
    $('#catSelect').onchange = e => { state.cat = e.target.value; renderKpis(); renderChart(); renderTable(); };
    $('#propSelect').innerHTML = ['Total', ...PROPULSOES, PROP_NONE]
        .map(p => `<option value="${esc(p)}">${p === 'Total' ? 'Todas' : esc(p)}</option>`).join('');
    $('#propSelect').onchange = e => { state.prop = e.target.value; renderKpis(); renderChart(); renderTable(); };
    $('#tipoSelect').innerHTML = ['Total', ...TIPOS_CLIENTE, PROP_NONE]
        .map(p => `<option value="${esc(p)}">${p === 'Total' ? 'Todos' : esc(p)}</option>`).join('');
    $('#tipoSelect').onchange = e => { state.tipo = e.target.value; renderKpis(); renderChart(); renderTable(); };

    let searchTimer;
    $('#search').oninput = e => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { state.search = e.target.value; renderTable(); }, 120); };
    $('#openChip').onclick = () => { state.openOnly = !state.openOnly; state.month = null; renderKpis(); renderChart(); renderTable(); };
    $('#tbody').onclick = e => {
        if (String(window.getSelection())) return;      // dragging to select text (to copy it) does not open the card
        const tr = e.target.closest('tr[data-id]');
        if (tr && !e.target.closest('a')) openCard(tr.dataset.id);
    };
    $('#newBtn').onclick = () => openCard(null, true);
    $('#exportBtn').onclick = exportReportExcel;
    $('#exportPdfBtn').onclick = exportReportPdf;

    $('#saleEdit').onclick = () => { state.card.editing = true; renderCard(); };
    $('#saleCancel').onclick = () => {
        if (state.card.isNew) return closeCard(true);
        state.card.editing = false;
        state.card.record = { ...state.vendas.find(r => r.ID === state.card.id) };
        renderCard();
    };
    $('#saleSave').onclick = saveCard;
    $('#saleDelete').onclick = deleteCard;
    $('#salePdf').onclick = exportCardPdf;
    $('#saleRi').onclick = openRi;
    $('#riPdf').onclick = exportRiPdf;
    $('#riForm').onsubmit = e => e.preventDefault();
    $('#riClose').onclick = closeRi;
    $('#riModal').onclick = e => { if (e.target.id === 'riModal') closeRi(); };
    $('#saleClose').onclick = () => closeCard();
    $('#saleModal').onclick = e => { if (e.target.id === 'saleModal') closeCard(); };

    const f = $('#objForm');
    f.Mes.innerHTML = '<option value="">Todos os meses</option>' + MESES.map((m, i) => `<option value="${i + 1}">${m}</option>`).join('');
    f.Tipo.onchange = toggleMesField;
    f.onsubmit = submitTarget;
    $('#objCancel').onclick = resetTargetForm;
    $('#objBody').onclick = e => {
        const ed = e.target.closest('[data-edit-target]'); if (ed) editTarget(ed.dataset.editTarget);
        const del = e.target.closest('[data-del-target]'); if (del) deleteTarget(del.dataset.delTarget);
    };
    $('#copyTargetsBtn').onclick = copyTargetsFromPreviousYear;

    $('#syncChip').onclick = openSettings;
    $('#appVersion').textContent = `Versão da aplicação: ${APP_VERSION}`;
    $('#bdayClose').onclick = bdayClose;
    $('#bdayChip').onclick = bdayShowList;
    // the app may stay open: ask when a snooze ends, and on a new day (its first opening)
    let bdayDay = isoDay(new Date());
    setInterval(() => {
        const s = bdayState();
        const newDay = bdayDay !== isoDay(new Date());
        if (newDay) { bdayDay = isoDay(new Date()); renderBdayChip(); runDailyBackup(); }
        if (newDay) checkBirthdays();
        else if (s.snoozeUntil && Date.now() >= s.snoozeUntil) {
            s.snoozeUntil = 0;
            bdaySave(s);
            checkBirthdays(true);
        }
    }, 60000);
    $('#settingsClose').onclick = $('#settingsCancel').onclick = () => $('#settingsModal').classList.add('hidden');
    $('#settingsSave').onclick = saveSettings;
    $('#browseBtn').onclick = async () => {
        try { const r = await store.browse(); if (r.data_dir) $('#dataDirInput').value = r.data_dir; }
        catch (e) { fail(e); }
    };
    $('#signOutBtn').onclick = async () => {
        if (!confirm('Terminar a sessão Google neste aparelho?')) return;
        store.signOut();
        $('#settingsModal').classList.add('hidden');
        state.vendas = []; state.objetivos = [];
        renderAll();
        await ensureReady();
        await loadAll().catch(fail);
    };

    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            if (!$('#fileModal').classList.contains('hidden')) $('#fileModal').classList.add('hidden');
            else if (!$('#bdayModal').classList.contains('hidden')) $('#bdayModal').classList.add('hidden');
            else if (!$('#settingsModal').classList.contains('hidden')) $('#settingsModal').classList.add('hidden');
            else if (!$('#riModal').classList.contains('hidden')) closeRi();
            else if (state.card) closeCard();
        }
        if ((e.ctrlKey || e.metaKey) && e.key === 's' && state.card && state.card.editing) { e.preventDefault(); saveCard(); }
    });
}

function showTab(tab) {
    state.tab = tab;
    $$('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === tab));
    $('#tab-vendas').classList.toggle('hidden', tab !== 'vendas');
    $('#tab-objetivos').classList.toggle('hidden', tab !== 'objetivos');
    renderAll();
}
/** #objetivos opens the targets tab; #venda/<ID> opens a sale (shareable link) */
function applyHash() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (h === 'objetivos') return showTab('objetivos');
    if (state.tab !== 'vendas') showTab('vendas');
    if (h.startsWith('venda/') && state.vendas.some(r => r.ID === h.slice(6))) openCard(h.slice(6));
}

// ============================================================ setup gate (phone: Google sign-in and files; PC: data folder)
const GATE_BUTTON = { login: 'Iniciar sessão com Google', pick: 'Escolher ficheiros no Drive', folder: 'Escolher pasta', config: 'Tentar de novo' };
let gateRunning = null;

/** Shows the gate until the store needs nothing more from the user (sign-in, file choice). */
function ensureReady() {
    if (!store.setupState) return Promise.resolve();
    if (gateRunning) return gateRunning;
    gateRunning = (async () => {
        for (;;) {
            let s;
            try { s = await store.setupState(); } catch (e) { s = e.step ? { step: e.step, message: e.message } : { step: 'config', message: e.message }; }
            if (!s) break;
            $('#gateMsg').textContent = s.message;
            $('#gateBtn').textContent = GATE_BUTTON[s.step] || 'Continuar';
            $('#gateErr').textContent = '';
            $('#gate').classList.remove('hidden');
            await new Promise(resolve => {
                $('#gateBtn').onclick = async () => {        // a real tap: Google allows its pop-ups
                    $('#gateBtn').disabled = true;
                    try { if (s.step !== 'config') await store.setupAction(s.step); }
                    catch (e) { $('#gateErr').textContent = e.message; }
                    $('#gateBtn').disabled = false;
                    resolve();
                };
            });
        }
        $('#gate').classList.add('hidden');
    })().finally(() => { gateRunning = null; });
    return gateRunning;
}

/** Error handler for saves/loads: an expired Google session opens the gate (nothing is lost:
 *  the form stays open, tap Guardar again after signing in). */
function fail(e) {
    if (e && e.step) {
        toast(e.message, 'err');
        ensureReady().then(loadAll).catch(err => toast(err.message, 'err'));
        return;
    }
    toast(e.message, 'err');
}

async function init() {
    wire();
    resetTargetForm();
    if (store.prepare) store.prepare();
    try {
        await ensureReady();
        lastStatus = await store.status();
        await loadAll();
        applyHash();
        checkBirthdays();
        runDailyBackup();
        checkNewerVersion();
    } catch (e) {
        fail(e.step ? e : new Error('Erro ao carregar dados: ' + e.message));
    }
    setInterval(pollStatus, POLL_MS);
    // installable app + offline shell, only for the hosted (phone) version
    if (window.VENDAS_MODE !== 'local' && 'serviceWorker' in navigator && location.protocol !== 'file:') {
        navigator.serviceWorker.register('sw.js').catch(() => {});
    }
}
init();
