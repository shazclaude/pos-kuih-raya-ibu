/* POS offline Kuih Raya Ibu.
 * Semua data disimpan dalam peranti (IndexedDB, atau localStorage jika tiada). Tiada server, tiada internet diperlukan.
 * Wang disimpan dalam sen (integer) untuk elak ralat perpuluhan.
 */
'use strict';

/* ---------- 1. Konfigurasi asal ---------- */
const KRIM = ["Dahlia", "Semperit Susu", "Semperit Red Velvet", "Semperit Klasik", "Cornflakes Madu", "Senandung Coklat",
  "Nestum Coklat", "Badam Sari", "Aiskrim Strawberry", "Aiskrim Oren", "Gajus", "Mazola", "Peanut Butter"];
const MARUN = ["Tart Nenas", "Almond London", "Chocolate Chip Ori", "Chocolate Chip Coklat", "Red Velvet Cookies",
  "Red Pearl", "Biskut Balqis", "Kuaci Cookies", "3 in 1", "Biskut Arab", "Snow Almond",
  "Strawberry Butter Cookies", "Blueberry Butter Cookies"];
const PREMIUM = ["Biscoff Cookies", "Nutella Cookies", "Button Cookies", "Pistachio Kunafa",
  "Cranberry Oat", "Strawberry Matcha", "Suji Brunei", "Tart Bakul"];
const SERIES = { K: 'Siri Krim', M: 'Siri Marun', P: 'Siri Premium' };
const UNIT = { K: 'bekas', M: 'bekas', P: 'balang' };
const SOURCES = { H: 'Hospital', W: 'WhatsApp', K: 'Kedai', A: 'Agent', B: 'Borong', L: 'Lain-lain' };
const TIERS = { runcit: 'Runcit', agent: 'Agent', borong: 'Borong' };
const STATUS = { baru: 'Belum pek', dipek: 'Sedia hantar', selesai: 'Selesai', batal: 'Batal' };
const MOVE = { masuk: 'Stok masuk', jual: 'Jualan', 'batal-jual': 'Batal jualan', order: 'Order dipek',
  'batal-order': 'Batal order', rosak: 'Rosak', sampel: 'Sampel / rasa', laras: 'Laras kiraan' };
const DENOMS = [10000, 5000, 2000, 1000, 500, 100, 50, 20, 10, 5];
const STORES = ['kv', 'sales', 'orders', 'moves', 'closings', 'expenses', 'audit'];
const LS = 'kri-pos:';

function defaultSettings() {
  let id = 0;
  const mk = (names, series, price) => names.map(name => ({ id: ++id, name, series, price, active: true }));
  return {
    products: [...mk(KRIM, 'K', 2700), ...mk(MARUN, 'M', 3200), ...mk(PREMIUM, 'P', 3800)],
    combos: { c3: 9000, c4: 10000, c7: 20000, p2: 7000 },
    tiers: { agent: { K: 2000, M: 2500, P: 3000, min: 48, minP: 12 }, borong: { K: 1700, M: 2000, P: 3000, min: 96, minP: 12 } },
    staff: [], float: 10000, ownerWa: '', shopWa: '016-956 6768', pinHash: '', lowStock: 5,
    setupDone: false, lastBackup: 0, printMethod: 'sistem', printWidth: 58, autoPrint: false,
  };
}

/* ---------- 2. Storan ---------- */
const Store = {
  db: null, mode: 'idb',
  async open() {
    try {
      if (!('indexedDB' in window)) throw new Error('no idb');
      this.db = await new Promise((res, rej) => {
        const r = indexedDB.open('kri-pos', 1);
        r.onupgradeneeded = () => { for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }); };
        r.onsuccess = () => res(r.result);
        r.onerror = () => rej(r.error);
        r.onblocked = () => rej(new Error('blocked'));
      });
    } catch (e) { this.mode = 'ls'; }
    try { if (navigator.storage && navigator.storage.persist) await navigator.storage.persist(); } catch (e) { /* tidak penting */ }
  },
  tx(store, mode, fn) {
    return new Promise((res, rej) => {
      const t = this.db.transaction(store, mode); const r = fn(t.objectStore(store));
      t.oncomplete = () => res(r && r.result); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  async all(store) {
    if (this.mode === 'ls') { try { return JSON.parse(localStorage.getItem(LS + store) || '[]'); } catch (e) { return []; } }
    return this.tx(store, 'readonly', s => s.getAll());
  },
  async put(store, obj) {
    if (this.mode === 'ls') { localStorage.setItem(LS + store, JSON.stringify(store === 'kv' ? Object.values(S.kv) : S[store])); return; }
    return this.tx(store, 'readwrite', s => s.put(obj));
  },
  async replaceAll(store, arr) {
    if (this.mode === 'ls') { localStorage.setItem(LS + store, JSON.stringify(arr)); return; }
    return this.tx(store, 'readwrite', s => { s.clear(); for (const o of arr) s.put(o); });
  },
};

/* ---------- 3. Keadaan ---------- */
const S = { kv: {}, settings: null, counters: {}, sales: [], orders: [], moves: [], closings: [], expenses: [], audit: [] };
const ui = {
  tab: 'jual', series: 'all', q: '', cart: {}, useCombo: true, ofilter: 'aktif', oq: '',
  report: 'hari', stockQ: '', count: {}, denoms: {}, floatIn: null, doCount: false,
};

async function loadAll() {
  for (const s of STORES) {
    const rows = await Store.all(s);
    if (s === 'kv') rows.forEach(r => { S.kv[r.id] = r; });
    else S[s] = rows;
  }
  S.settings = Object.assign(defaultSettings(), S.kv.settings ? S.kv.settings.v : {});
  S.counters = S.kv.counters ? S.kv.counters.v : {};
  S.sales.sort(byTs); S.orders.sort(byTs); S.moves.sort(byTs); S.expenses.sort(byTs); S.audit.sort(byTs);
  try { ui.cart = JSON.parse(localStorage.getItem(LS + 'cart') || '{}'); } catch (e) { ui.cart = {}; }
}
function byTs(a, b) { return a.ts - b.ts; }
async function saveKv(id, v) { S.kv[id] = { id, v }; await Store.put('kv', S.kv[id]); }
const saveSettings = () => saveKv('settings', S.settings);
async function add(store, obj) {
  const arr = S[store]; const i = arr.findIndex(x => x.id === obj.id);
  if (i >= 0) arr[i] = obj; else arr.push(obj);
  await Store.put(store, obj);
}
async function nextNo(key) { S.counters[key] = (S.counters[key] || 0) + 1; await saveKv('counters', S.counters); return S.counters[key]; }
async function audit(act, detail) { await add('audit', { id: uid(), ts: Date.now(), staff: staff(), act, detail }); }

/* ---------- 4. Utiliti ---------- */
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = (n, w = 2) => String(n).padStart(w, '0');
function dkey(ts = Date.now()) { const d = new Date(ts); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
const today = () => dkey();
function fdate(day) { const [y, m, d] = day.split('-'); return `${d}/${m}/${y}`; }
function ftime(ts) { const d = new Date(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function fdt(ts) { return `${fdate(dkey(ts))} ${ftime(ts)}`; }
function rm(sen, plain) {
  const neg = sen < 0; const a = Math.abs(Math.round(sen));
  const s = a % 100 ? (a / 100).toFixed(2) : String(a / 100);
  return (neg ? '-' : '') + (plain ? '' : 'RM') + s;
}
function toSen(v) { const n = parseFloat(String(v).replace(',', '.')); return isFinite(n) ? Math.round(n * 100) : 0; }
const int = v => { const n = parseInt(v, 10); return isFinite(n) ? n : 0; };
const staff = () => localStorage.getItem(LS + 'staff') || (S.settings && S.settings.staff[0]) || 'Pekerja';
const prod = id => S.settings.products.find(p => p.id === +id);
const prods = () => S.settings.products;
const tierUnit = (p, tier) => (!tier || tier === 'runcit' ? p.price : S.settings.tiers[tier][p.series]);
/* Gambar kuih: gambar yang owner pilih, atau foto katalog untuk kod 1–26. Tiada gambar = petak berwarna dengan nama. */
const prodImg = p => p.img || (p.id <= 26 && !p.noImg ? `img/${p.id}.jpg` : '');
function initials(n) { const w = n.split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : n.slice(0, 2)).toUpperCase(); }
function thumb(p, cls = 'th') {
  const src = prodImg(p);
  return src ? `<img class="${cls}" src="${esc(src)}" alt="" loading="lazy">` : `<span class="${cls} ph ${p.series}">${esc(cls === 'th' ? initials(p.name) : p.name)}</span>`;
}
function normTel(t) { let d = String(t || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '6' + d; return d; }
const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
function waLink(tel, text) {
  const t = encodeURIComponent(text); const n = normTel(tel);
  return isMobile() ? `whatsapp://send?${n ? 'phone=' + n + '&' : ''}text=${t}` : `https://wa.me/${n}?text=${t}`;
}
function toast(msg, ms = 2200) {
  const el = $('#toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, ms);
}
function linesOf(cart) { return Object.entries(cart).filter(([, q]) => q > 0).map(([pid, qty]) => ({ pid: +pid, qty })).sort((a, b) => a.pid - b.pid); }
const qtyOf = lines => lines.reduce((s, l) => s + l.qty, 0);

/* modal */
let modalClose = null;
function openModal(html, opts = {}) {
  const m = $('#modal');
  m.innerHTML = `<div class="sheet${opts.wide ? ' wide' : ''}" role="dialog" aria-modal="true">${html}</div>`;
  m.hidden = false; modalClose = opts.onClose || null;
  m.onclick = e => { if (e.target === m && !opts.lock) closeModal(); };
  const f = m.querySelector('[autofocus]'); if (f) setTimeout(() => f.focus(), 30);
  return m.firstElementChild;
}
function closeModal() { const m = $('#modal'); m.hidden = true; m.innerHTML = ''; const c = modalClose; modalClose = null; if (c) c(); }
function mhead(title) { return `<div class="mh"><h3>${esc(title)}</h3><button class="x" data-a="close" aria-label="Tutup">&times;</button></div>`; }
function confirmBox(title, msg, okLabel = 'Ya', danger = false) {
  return new Promise(res => {
    openModal(`${mhead(title)}<p>${msg}</p><div class="mf"><button class="btn" data-a="close">Batal</button>
      <button class="btn ${danger ? 'bad' : 'pri'}" id="cfOk">${esc(okLabel)}</button></div>`, { onClose: () => res(false) });
    $('#cfOk').onclick = () => { modalClose = null; closeModal(); res(true); };
  });
}

/* PIN owner */
async function hashPin(pin) {
  const txt = 'kri-pos:' + pin;
  try {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(txt));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  } catch (e) { let h = 5381; for (const c of txt) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return 'x' + h.toString(16); }
}
function askPin(reason) {
  return new Promise(res => {
    openModal(`${mhead('PIN owner')}<p class="muted">${esc(reason)}</p>
      <div class="pin"><input class="i" id="pinIn" type="password" inputmode="numeric" autocomplete="off" maxlength="8" autofocus aria-label="PIN owner"></div>
      <p class="small bad-t" id="pinErr" hidden style="color:var(--bad);text-align:center">PIN salah</p>
      <div class="mf"><button class="btn" data-a="close">Batal</button><button class="btn pri" id="pinOk">Sahkan</button></div>`, { onClose: () => res(false) });
    const go = async () => {
      const ok = (await hashPin($('#pinIn').value.trim())) === S.settings.pinHash;
      if (!ok) { $('#pinErr').hidden = false; $('#pinIn').value = ''; $('#pinIn').focus(); return; }
      modalClose = null; closeModal(); res(true);
    };
    $('#pinOk').onclick = go; $('#pinIn').onkeydown = e => { if (e.key === 'Enter') go(); };
  });
}

/* ---------- 5. Harga & combo ---------- */
/* Combo: 3 Siri Marun RM90, 4 Siri Krim RM100, 7 campur (Krim + Marun) RM200, 2 Premium RM70.
 * Cari gabungan combo yang beri harga paling rendah untuk pelanggan. */
function priceLines(lines, useCombo = true) {
  const units = { K: [], M: [], P: [] }; const detail = []; let regular = 0;
  for (const l of lines) {
    const p = prod(l.pid); if (!p || l.qty <= 0) continue;
    const unit = l.unit != null ? l.unit : p.price;
    detail.push({ pid: p.id, qty: l.qty, unit, amount: unit * l.qty });
    regular += unit * l.qty;
    for (let i = 0; i < l.qty; i++) units[p.series].push(unit);
  }
  const res = { regular, total: regular, saving: 0, combos: { c7: 0, c3: 0, c4: 0, p2: 0 }, detail };
  if (!useCombo) return res;
  const C = S.settings.combos;
  Object.values(units).forEach(a => a.sort((x, y) => y - x));
  const sum = (a, f, t) => { let s = 0; for (let j = f; j < t; j++) s += a[j]; return s; };
  const greedy = (a, n, price) => {
    let c = 0, cost = 0, j = 0;
    for (; j + n <= a.length; j += n) { const s = sum(a, j, j + n); if (price < s) { cost += price; c++; } else break; }
    return [c, cost + sum(a, j, a.length)];
  };
  const [p2, pCost] = greedy(units.P, 2, C.p2);
  const K = units.K, M = units.M;
  let best = { cost: sum(K, 0, K.length) + sum(M, 0, M.length), c7: 0, c3: 0, c4: 0 };
  const maxC7 = Math.floor((K.length + M.length) / 7);
  for (let c7 = 0; c7 <= maxC7; c7++) {
    const n = 7 * c7;
    for (let m7 = Math.max(0, n - K.length); m7 <= Math.min(M.length, n); m7++) {
      const k7 = n - m7;
      if (c7 > 0 && C.c7 * c7 >= sum(M, 0, m7) + sum(K, 0, k7)) continue;
      const [c3, cM] = greedy(M.slice(m7), 3, C.c3);
      const [c4, cK] = greedy(K.slice(k7), 4, C.c4);
      const cost = C.c7 * c7 + cM + cK;
      if (cost < best.cost || (cost === best.cost && c7 + c3 + c4 < best.c7 + best.c3 + best.c4)) best = { cost, c7, c3, c4 };
    }
  }
  res.total = best.cost + pCost; res.saving = regular - res.total;
  res.combos = { c7: best.c7, c3: best.c3, c4: best.c4, p2 };
  return res;
}
function comboText(c) {
  const n = { c7: 'Combo 7', c3: 'Combo 3', c4: 'Combo 4', p2: 'Premium beli 2' };
  return Object.keys(n).filter(k => c && c[k]).map(k => `${n[k]} ×${c[k]}`).join(', ');
}

/* ---------- 6. Stok ---------- */
function stockMap() { const m = {}; for (const p of prods()) m[p.id] = 0; for (const mv of S.moves) m[mv.pid] = (m[mv.pid] || 0) + mv.qty; return m; }
async function move(pid, qty, type, ref = '', note = '') {
  if (!qty) return;
  await add('moves', { id: uid(), ts: Date.now(), pid: +pid, qty, type, ref, staff: staff(), note });
}

/* ---------- 7. Ringkasan harian ---------- */
function daySummary(day) {
  const sales = S.sales.filter(s => s.day === day);
  const ok = sales.filter(s => s.status === 'ok'), voided = sales.filter(s => s.status === 'batal');
  const pays = [];
  for (const o of S.orders) for (const p of o.payments || []) if (p.day === day) pays.push(Object.assign({ order: o.id }, p));
  const exp = S.expenses.filter(e => e.day === day && e.status === 'ok');
  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const r = {
    day, salesCount: ok.length, salesTotal: sum(ok, s => s.total),
    salesTunai: sum(ok.filter(s => s.method === 'tunai'), s => s.total), salesQr: sum(ok.filter(s => s.method === 'qr'), s => s.total),
    voidCount: voided.length, voidTotal: sum(voided, s => s.total),
    ordTunai: sum(pays.filter(p => p.method === 'tunai'), p => p.amount), ordQr: sum(pays.filter(p => p.method === 'qr'), p => p.amount),
    expTotal: sum(exp, e => e.amount), exp, pays,
    bekas: sum(ok, s => qtyOf(s.lines)),
    newOrders: S.orders.filter(o => o.day === day && o.status !== 'batal').length,
    packed: S.orders.filter(o => o.packedTs && dkey(o.packedTs) === day && o.status !== 'batal').length,
  };
  r.tunaiIn = r.salesTunai + r.ordTunai; r.qrIn = r.salesQr + r.ordQr;
  return r;
}
const closingOf = day => S.closings.find(c => c.id === day);
const openOrders = () => S.orders.filter(o => o.status === 'baru' || o.status === 'dipek');
const paidOf = o => (o.payments || []).reduce((s, p) => s + p.amount, 0);

/* ---------- 8. Resit & printer ---------- */
/* Dokumen cetak = senarai [teks, gaya]. Gaya: 'h' tajuk besar tengah, 'c' tengah, 'b' tebal, '' biasa.
 * Dokumen yang sama dipapar di skrin, dihantar ke WhatsApp, atau ditukar ke ESC/POS untuk printer thermal. */
const PW = () => (S.settings.printWidth === 80 ? 48 : 32);
function ascii(t) {
  return String(t).replace(/[·•]/g, '-').replace(/×/g, 'x').replace(/[−–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/…/g, '...').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E\n]/g, '?');
}
function lrW(l, r, W = PW()) { l = String(l); r = String(r); const sp = W - l.length - r.length; return sp >= 1 ? l + ' '.repeat(sp) + r : l + '\n' + ' '.repeat(Math.max(0, W - r.length)) + r; }
function docText(doc, center = true) {
  const W = PW();
  return doc.map(([t, st]) => { t = ascii(t); return center && (st === 'c' || st === 'h') ? t.split('\n').map(x => ' '.repeat(Math.max(0, Math.floor((W - x.length) / 2))) + x).join('\n') : t; }).join('\n');
}
function escpos(doc) {
  const o = [0x1B, 0x40, 0x1B, 0x74, 0x00]; const put = t => { for (const ch of ascii(t)) o.push(ch === '\n' ? 0x0A : ch.charCodeAt(0)); o.push(0x0A); };
  for (const [t, st] of doc) {
    if (st === 'h') { o.push(0x1B, 0x61, 1, 0x1D, 0x21, 0x11, 0x1B, 0x45, 1); put(t); o.push(0x1D, 0x21, 0, 0x1B, 0x45, 0, 0x1B, 0x61, 0); }
    else if (st === 'c') { o.push(0x1B, 0x61, 1); put(t); o.push(0x1B, 0x61, 0); }
    else if (st === 'b') { o.push(0x1B, 0x45, 1); put(t); o.push(0x1B, 0x45, 0); }
    else put(t);
  }
  o.push(0x0A, 0x0A, 0x0A, 0x1D, 0x56, 0x42, 0x00);
  return new Uint8Array(o);
}
function receiptDoc(sale) {
  const W = PW(), line = '-'.repeat(W);
  const d = [['KUIH RAYA IBU', 'h'], ['Homemade - Resepi Warisan', 'c'], [`Resit ${sale.id}`, 'c'], [`${fdt(sale.ts)} - ${sale.staff}`, 'c'], [line]];
  for (const x of sale.detail) { const p = prod(x.pid); d.push([`${x.pid} ${p ? p.name : '?'}`], [lrW(`   ${x.qty} x ${rm(x.unit, 1)}`, rm(x.amount, 1))]); }
  d.push([line]);
  if (sale.regular !== sale.total) d.push([lrW('Jumlah asal', rm(sale.regular))], [lrW(comboText(sale.combos), '-' + rm(sale.regular - sale.total))]);
  d.push([lrW('JUMLAH', rm(sale.total)), 'b']);
  if (sale.method === 'tunai') d.push([lrW('Tunai', rm(sale.cashIn))], [lrW('Baki', rm(sale.cashIn - sale.total))]);
  else d.push([lrW('QR / transfer', `ruj. ${sale.qrRef}`)]);
  if (sale.status === 'batal') d.push([line], [`*** BATAL: ${sale.voidReason} ***`, 'b']);
  d.push([line], ['Terima kasih!', 'c'], [`WhatsApp ${S.settings.shopWa}`, 'c']);
  return d;
}
const receiptText = sale => docText(receiptDoc(sale));

/* Bluetooth terus (Chrome di Android / laptop). Kebanyakan printer thermal BLE guna salah satu servis ini. */
const BT_SERVICES = [0x18f0, 0xff00, 0xffe0, 0xfee7, 0xae30, 0xaf30, 0xae00, 0xff12,
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '49535343-fe7d-4ae5-8fa9-9fafd205e455', '0000ff00-0000-1000-8000-00805f9b34fb'];
const bt = { dev: null, ch: null };
const btSupported = () => !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
async function btFindChar(dev) {
  const srv = await dev.gatt.connect();
  for (const s of await srv.getPrimaryServices()) {
    let chs = []; try { chs = await s.getCharacteristics(); } catch (e) { continue; }
    const c = chs.find(c => c.properties.write) || chs.find(c => c.properties.writeWithoutResponse);
    if (c) return c;
  }
  throw Object.assign(new Error('Printer tidak menyokong cetakan Bluetooth LE'), { name: 'NoChar' });
}
async function btConnect(pick) {
  if (!btSupported()) throw Object.assign(new Error('Pelayar ini tidak menyokong Bluetooth'), { name: 'NoBt' });
  if (!pick && bt.ch && bt.dev && bt.dev.gatt.connected) return bt.ch;
  if (!pick && !bt.dev && navigator.bluetooth.getDevices) {
    try { const saved = localStorage.getItem(LS + 'btId'); const ds = await navigator.bluetooth.getDevices(); bt.dev = ds.find(d => d.id === saved) || null; } catch (e) { /* tiada izin tersimpan */ }
  }
  if (pick || !bt.dev) {
    bt.dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BT_SERVICES });
    bt.dev.addEventListener('gattserverdisconnected', () => { bt.ch = null; });
  }
  bt.ch = await btFindChar(bt.dev);
  try { localStorage.setItem(LS + 'btId', bt.dev.id); localStorage.setItem(LS + 'btName', bt.dev.name || 'Printer'); } catch (e) { /* tidak penting */ }
  return bt.ch;
}
async function btWrite(bytes) {
  const c = await btConnect(false), withResp = c.properties.write;
  for (let i = 0; i < bytes.length; i += 20) {
    const part = bytes.slice(i, i + 20);
    if (withResp) await c.writeValue(part);
    else { await c.writeValueWithoutResponse(part); await new Promise(r => setTimeout(r, 12)); }
  }
}
function b64(bytes) { let s = ''; for (const x of bytes) s += String.fromCharCode(x); return btoa(s); }
async function printDoc(doc) {
  const m = S.settings.printMethod || 'sistem';
  if (m === 'bt') {
    try { toast('Mencetak…'); await btWrite(escpos(doc)); toast('Dicetak'); }
    catch (e) {
      if (e && e.name === 'NotFoundError') return toast('Tiada printer dipilih');
      bt.ch = null;
      toast(e && e.name === 'NoBt' ? 'Peranti ini tak boleh cetak Bluetooth terus. Tukar cara cetak dalam Tetapan.' : 'Gagal cetak: ' + (e && e.message ? e.message : e), 4500);
    }
    return;
  }
  if (m === 'rawbt') { location.href = 'rawbt:base64,' + b64(escpos(doc)); return; }
  const el = $('#print'); el.dataset.w = PW() === 48 ? '80' : '58'; el.textContent = docText(doc); window.print();
}

/* ---------- 9. Paparan: Jual ---------- */
const ICON_Q = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>';
function matchQ(p, q) { if (!q) return true; q = q.toLowerCase().trim(); return String(p.id) === q || p.name.toLowerCase().includes(q); }
function stkCls(n) { return n <= 0 ? 'out' : n <= S.settings.lowStock ? 'low' : ''; }

function viewJual() {
  $('#main').innerHTML = `<div class="pos"><section>
    <div class="search">${ICON_Q}<input class="i" id="q" type="search" placeholder="Cari kod atau nama kuih" value="${esc(ui.q)}" autocomplete="off" aria-label="Cari kuih"></div>
    <div class="chips" style="margin-top:10px">${[['all', 'Semua'], ['K', 'Krim'], ['M', 'Marun'], ['P', 'Premium']].map(([k, l]) =>
      `<button class="chip${ui.series === k ? ' on' : ''}" data-a="series" data-v="${k}">${l}</button>`).join('')}</div>
    <div id="prodsBox"></div>
    <div class="sec"><div class="row"><h3 class="grow">Jualan hari ini</h3><span class="muted small" id="todayTot"></span></div><div id="todayBox" class="list" style="margin-top:8px"></div></div>
  </section><aside class="card cart" id="cartBox"></aside></div>`;
  renderProds(); renderCart(); renderToday();
}
function renderProds() {
  const st = stockMap(); let html = '';
  for (const k of ['K', 'M', 'P']) {
    if (ui.series !== 'all' && ui.series !== k) continue;
    const list = prods().filter(p => p.active && p.series === k && matchQ(p, ui.q)); if (!list.length) continue;
    const price = list[0].price;
    html += `<div class="series-h"><span class="dot${k}"></span>${SERIES[k]} <i>${rm(price)} se${UNIT[k]}</i></div><div class="prods">` +
      list.map(p => `<button class="prod ${k}${ui.cart[p.id] ? ' sel' : ''}" data-a="add" data-id="${p.id}"><span class="pi">${thumb(p, 'img')}</span>
        <span class="code">${p.id}</span>${ui.cart[p.id] ? `<span class="q">${ui.cart[p.id]}</span>` : ''}
        <span class="bd"><span class="nm">${esc(p.name)}</span>
        <span class="pr"><b>${rm(p.price)}</b><span class="stk ${stkCls(st[p.id])}">Stok ${st[p.id]}</span></span></span></button>`).join('') + '</div>';
  }
  $('#prodsBox').innerHTML = html || '<p class="empty">Tiada kuih sepadan dengan carian.</p>';
}
function renderCart() {
  localStorage.setItem(LS + 'cart', JSON.stringify(ui.cart));
  const lines = linesOf(ui.cart), pr = priceLines(lines, ui.useCombo), n = qtyOf(lines);
  const box = $('#cartBox');
  if (box) box.innerHTML = `<div class="row"><h3 class="grow">Troli</h3>${n ? '<button class="btn ghost sm" data-a="cart-clear">Kosongkan</button>' : ''}</div>
    ${n ? `<div class="cart-l">${pr.detail.map(d => { const p = prod(d.pid); return `<div class="cl">${thumb(p)}<div class="n">${d.pid} · ${esc(p.name)}<small>${rm(d.unit)} × ${d.qty} = ${rm(d.amount)}</small></div>
      <div class="stepper"><button data-a="dec" data-id="${d.pid}" aria-label="Kurang">−</button><span>${d.qty}</span><button data-a="add" data-id="${d.pid}" aria-label="Tambah">+</button></div></div>`; }).join('')}</div>
    <label class="toggle"><input type="checkbox" data-in="useCombo" ${ui.useCombo ? 'checked' : ''}> Harga combo automatik</label>
    <div class="tot"><div class="r"><span>${n} bekas</span><span>${rm(pr.regular)}</span></div>
      ${pr.saving ? `<div class="r save"><span>${esc(comboText(pr.combos))}</span><span>-${rm(pr.saving)}</span></div>` : ''}
      <div class="r big"><span>Jumlah</span><span>${rm(pr.total)}</span></div></div>
    <button class="btn ok block" style="margin-top:12px;min-height:54px;font-size:18px" data-a="pay">Bayar ${rm(pr.total)}</button>`
    : '<p class="empty">Tekan kuih untuk tambah ke troli.</p>'}`;
  const pb = $('#paybar'); const show = ui.tab === 'jual' && n > 0;
  pb.hidden = !show; $('#main').classList.toggle('has-paybar', show);
  if (show) { $('#pbN').textContent = `${n} bekas${pr.saving ? ' · ' + comboText(pr.combos) : ''}`; $('#pbT').textContent = rm(pr.total); }
}
function renderToday() {
  const box = $('#todayBox'); if (!box) return;
  const list = S.sales.filter(s => s.day === today()).slice().reverse();
  const sm = daySummary(today());
  $('#todayTot').textContent = `${sm.salesCount} jualan · ${rm(sm.salesTotal)}`;
  box.innerHTML = list.length ? list.slice(0, 40).map(s => `<button class="item${s.status === 'batal' ? ' void' : ''}" style="text-align:left" data-a="sale-view" data-id="${s.id}">
    <div class="hd"><b>${s.id}</b><span class="muted small">${ftime(s.ts)} · ${esc(s.staff)}</span><span class="grow"></span>
    <span class="pill ${s.method === 'qr' ? 'mut' : 'ok'}">${s.method === 'qr' ? 'QR' : 'Tunai'}</span>${s.status === 'batal' ? '<span class="pill bad">Batal</span>' : ''}<span class="amt">${rm(s.total)}</span></div>
    <div class="small muted">${s.detail.map(d => `${d.pid}×${d.qty}`).join(', ')}${s.regular !== s.total ? ' · ' + esc(comboText(s.combos)) : ''}</div></button>`).join('')
    : '<p class="empty">Belum ada jualan hari ini.</p>';
}

function payModal() {
  const lines = linesOf(ui.cart); if (!lines.length) return;
  const pr = priceLines(lines, ui.useCombo); let method = 'tunai';
  const quick = [pr.total, ...[5000, 10000, 20000, 30000, 50000].filter(v => v > pr.total)].slice(0, 5);
  openModal(`${mhead('Bayaran')}
    <div class="tot" style="border:0;margin:0 0 12px"><div class="r big"><span>Jumlah</span><span>${rm(pr.total)}</span></div>
    ${pr.saving ? `<div class="r save"><span>${esc(comboText(pr.combos))}</span><span>-${rm(pr.saving)}</span></div>` : ''}</div>
    <div class="paymeth"><button class="on" data-m="tunai">Tunai</button><button data-m="qr">QR / transfer</button></div>
    <div id="pmT" class="stack" style="margin-top:12px">
      <label class="f">Duit diterima (RM)<input class="i" id="cashIn" inputmode="decimal" value="${rm(pr.total, 1)}"></label>
      <div class="quick">${quick.map(v => `<button class="btn sm" data-q="${v}">${v === pr.total ? 'Tepat' : rm(v)}</button>`).join('')}</div>
      <div class="note ok" id="chg"></div></div>
    <div id="pmQ" class="stack" style="margin-top:12px" hidden>
      <div class="note">Pastikan skrin pelanggan tunjuk <b>Berjaya</b> dan nama penerima betul, sebelum terima.</div>
      <label class="f">4 digit akhir no. rujukan<input class="i" id="qrRef" inputmode="numeric" maxlength="12" placeholder="cth. 4821"></label></div>
    <div class="mf"><button class="btn" data-a="close">Batal</button><button class="btn ok" id="payOk">Terima bayaran</button></div>`);
  const upd = () => {
    const c = toSen($('#cashIn').value), ch = c - pr.total, el = $('#chg');
    el.className = 'note ' + (ch >= 0 ? 'ok' : 'bad'); el.innerHTML = ch >= 0 ? `Baki untuk pelanggan: <b>${rm(ch)}</b>` : `Kurang ${rm(-ch)}`;
  };
  upd(); $('#cashIn').oninput = upd;
  document.querySelectorAll('[data-q]').forEach(b => { b.onclick = () => { $('#cashIn').value = rm(+b.dataset.q, 1); upd(); }; });
  document.querySelectorAll('[data-m]').forEach(b => {
    b.onclick = () => {
      method = b.dataset.m; document.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b));
      $('#pmT').hidden = method !== 'tunai'; $('#pmQ').hidden = method !== 'qr'; if (method === 'qr') $('#qrRef').focus();
    };
  });
  $('#payOk').onclick = async () => {
    const cashIn = toSen($('#cashIn').value), ref = $('#qrRef').value.trim();
    if (method === 'tunai' && cashIn < pr.total) return toast('Duit diterima kurang dari jumlah');
    if (method === 'qr' && ref.length < 4) return toast('Masukkan sekurang-kurangnya 4 digit no. rujukan');
    $('#payOk').disabled = true;
    const sale = await recordSale(lines, pr, method, cashIn, ref);
    ui.cart = {}; closeModal(); renderCart(); renderProds(); renderToday(); refreshBadges();
    saleView(sale.id, true);
    if (S.settings.autoPrint) printDoc(receiptDoc(sale));
  };
}
async function recordSale(lines, pr, method, cashIn, ref) {
  const ts = Date.now(), day = dkey(ts), d = day.replace(/-/g, '').slice(2);
  const no = await nextNo('R' + d);
  const sale = { id: `R-${d}-${pad(no, 3)}`, ts, day, staff: staff(), lines: pr.detail.map(x => ({ pid: x.pid, qty: x.qty, unit: x.unit })),
    detail: pr.detail, combos: pr.combos, regular: pr.regular, total: pr.total, method,
    cashIn: method === 'tunai' ? cashIn : 0, qrRef: method === 'qr' ? ref : '', status: 'ok' };
  await add('sales', sale);
  for (const l of sale.lines) await move(l.pid, -l.qty, 'jual', sale.id);
  return sale;
}
function saleView(id, fresh) {
  const s = S.sales.find(x => x.id === id); if (!s) return;
  const doc = receiptDoc(s), txt = docText(doc);
  openModal(`${mhead(fresh ? 'Jualan berjaya' : 'Resit ' + s.id)}
    ${fresh && s.method === 'tunai' ? `<div class="note ok" style="margin-bottom:10px;font-size:18px">Baki: <b>${rm(s.cashIn - s.total)}</b></div>` : ''}
    <div class="receipt">${esc(txt)}</div>
    <label class="f" style="margin-top:12px">Hantar resit ke WhatsApp pelanggan <span class="h">Pilihan. Kosongkan untuk pilih kenalan dalam WhatsApp.</span>
      <input class="i" id="rTel" inputmode="tel" placeholder="cth. 012-345 6789"></label>
    <div class="mf"><button class="btn" id="rWa">WhatsApp</button><button class="btn" id="rPr">Cetak</button>
    ${!fresh && s.status === 'ok' ? '<button class="btn bad" id="rVoid">Batal jualan</button>' : ''}
    <button class="btn pri" data-a="close">Selesai</button></div>`);
  $('#rWa').onclick = () => { window.open(waLink($('#rTel').value, docText(doc, false)), '_blank'); };
  $('#rPr').onclick = () => printDoc(doc);
  if ($('#rVoid')) $('#rVoid').onclick = () => voidSale(s.id);
}
function voidSale(id) {
  const s = S.sales.find(x => x.id === id);
  openModal(`${mhead('Batal jualan ' + s.id)}<p>Jualan <b>${rm(s.total)}</b> (${s.method === 'qr' ? 'QR' : 'tunai'}) akan dibatalkan dan stok dipulangkan. Pembatalan akan dilaporkan kepada owner.</p>
    ${s.method === 'tunai' ? '<div class="note">Pulangkan duit tunai kepada pelanggan dari laci.</div>' : '<div class="note">Bayaran QR perlu dipulangkan oleh owner melalui bank.</div>'}
    <label class="f" style="margin-top:10px">Sebab batal (wajib)<input class="i" id="vR" autofocus placeholder="cth. salah tekan kuih"></label>
    <div class="mf"><button class="btn" data-a="close">Tidak</button><button class="btn bad" id="vOk">Batal jualan</button></div>`);
  $('#vOk').onclick = async () => {
    const r = $('#vR').value.trim(); if (r.length < 3) return toast('Tulis sebab batal');
    Object.assign(s, { status: 'batal', voidTs: Date.now(), voidBy: staff(), voidReason: r });
    await add('sales', s);
    for (const l of s.lines) await move(l.pid, l.qty, 'batal-jual', s.id, r);
    await audit('batal-jual', `${s.id} ${rm(s.total)}: ${r}`);
    closeModal(); toast('Jualan dibatalkan'); render();
  };
}

/* ---------- 10. Paparan: Order ---------- */
function viewOrder() {
  const counts = { aktif: openOrders().length, baru: 0, dipek: 0, selesai: 0, hutang: 0, batal: 0 };
  for (const o of S.orders) { counts[o.status] = (counts[o.status] || 0) + 1; if (o.status === 'selesai' && paidOf(o) < o.total) counts.hutang++; }
  const F = [['aktif', 'Perlu tindakan'], ['baru', 'Belum pek'], ['dipek', 'Sedia hantar'], ['selesai', 'Selesai'], ['hutang', 'Belum bayar'], ['batal', 'Batal'], ['semua', 'Semua']];
  $('#main').innerHTML = `<div class="row"><h2 class="t grow">Order</h2><button class="btn pri" data-a="order-new">+ Order baru</button></div>
    <div class="search">${ICON_Q}<input class="i" id="oq" type="search" placeholder="Cari no. order, nama, telefon, wad" value="${esc(ui.oq)}" aria-label="Cari order"></div>
    <div class="chips" style="margin:10px 0">${F.map(([k, l]) => `<button class="chip${ui.ofilter === k ? ' on' : ''}" data-a="ofilter" data-v="${k}">${l}${counts[k] != null ? ` (${counts[k]})` : ''}</button>`).join('')}</div>
    <div class="list" id="olist"></div>`;
  renderOrders();
}
function renderOrders() {
  const q = ui.oq.toLowerCase().trim(); const f = ui.ofilter;
  let list = S.orders.filter(o => f === 'semua' ? true : f === 'aktif' ? (o.status === 'baru' || o.status === 'dipek')
    : f === 'hutang' ? (o.status === 'selesai' && paidOf(o) < o.total) : o.status === f);
  if (q) list = list.filter(o => [o.id, o.name, o.tel, o.place, o.note].join(' ').toLowerCase().includes(q));
  list = list.slice().sort((a, b) => f === 'aktif' || f === 'baru' || f === 'dipek' ? a.ts - b.ts : b.ts - a.ts);
  $('#olist').innerHTML = list.length ? list.map(orderCard).join('') : '<p class="empty">Tiada order.</p>';
}
function orderCard(o) {
  const paid = paidOf(o), bal = o.total - paid;
  const stCls = { baru: 'warn', dipek: 'ok', selesai: 'mut', batal: 'bad' }[o.status];
  const acts = [];
  if (o.status === 'baru') acts.push(`<button class="btn sm pri" data-a="order-pack" data-id="${o.id}">Siap pek</button>`, `<button class="btn sm" data-a="order-edit" data-id="${o.id}">Edit</button>`);
  if (o.status === 'dipek') acts.push(`<button class="btn sm ok" data-a="order-done" data-id="${o.id}">Hantar / diambil</button>`);
  if (bal > 0 && o.status !== 'batal') acts.push(`<button class="btn sm gold" data-a="order-pay" data-id="${o.id}">Terima bayaran</button>`);
  if (o.tel) acts.push(`<a class="btn sm" href="${esc(waLink(o.tel, `Salam ${o.name}, ini Kuih Raya Ibu berkenaan order ${o.id}.`))}" target="_blank" rel="noopener">WhatsApp</a>`);
  acts.push(`<button class="btn sm" data-a="order-slip" data-id="${o.id}">Slip</button>`);
  if (o.status === 'baru' || o.status === 'dipek') acts.push(`<button class="btn sm bad" data-a="order-cancel" data-id="${o.id}">Batal</button>`);
  return `<div class="item${o.status === 'batal' ? ' void' : ''}"><div class="hd"><b>${o.id}</b><span class="pill mut">${SOURCES[o.source]}</span>${o.tier && o.tier !== 'runcit' ? `<span class="pill gold">Harga ${TIERS[o.tier].toLowerCase()}</span>` : ''}
    <span class="pill ${stCls}">${STATUS[o.status]}</span><span class="grow"></span><span class="amt">${rm(o.total)}</span></div>
    <div><b>${esc(o.name)}</b>${o.tel ? ` · ${esc(o.tel)}` : ''}${o.place ? ` · ${esc(o.place)}` : ''}</div>
    <div class="small muted">${o.detail.map(d => `${d.pid} ${esc(prod(d.pid) ? prod(d.pid).name : '?')} ×${d.qty}`).join(' · ')}</div>
    <div class="small">${bal <= 0 ? `<span class="pill ok">Dah bayar ${rm(paid)}</span>` : paid ? `<span class="pill warn">Dah bayar ${rm(paid)}, baki ${rm(bal)}</span>` : `<span class="pill bad">Belum bayar ${rm(bal)}</span>`}
      ${o.note ? ` <span class="muted">· ${esc(o.note)}</span>` : ''} <span class="muted">· ${fdt(o.ts)}</span></div>
    <div class="acts">${acts.join('')}</div></div>`;
}
function orderForm(o) {
  const edit = !!o; o = o || { source: 'H', name: '', tel: '', place: '', note: '', lines: [], useCombo: true };
  const cart = {}; for (const l of o.lines) cart[l.pid] = l.qty;
  let useCombo = o.useCombo !== false, pq = '', tier = o.tier || 'runcit', warned = false;
  openModal(`${mhead(edit ? 'Edit ' + o.id : 'Order baru')}<div class="stack">
    <label class="f">Saluran<select class="i" id="oSrc" ${edit ? 'disabled' : ''}>${Object.entries(SOURCES).map(([k, v]) => `<option value="${k}"${o.source === k ? ' selected' : ''}>${v}</option>`).join('')}</select></label>
    <div class="grid2"><label class="f">Nama pelanggan / agent<input class="i" id="oName" value="${esc(o.name)}" autocomplete="off"></label>
    <label class="f">No. telefon<input class="i" id="oTel" inputmode="tel" value="${esc(o.tel)}"></label></div>
    <div class="grid2"><label class="f">No. wad / tempat COD<input class="i" id="oPlace" value="${esc(o.place)}"></label>
    <label class="f">Catatan<input class="i" id="oNote" value="${esc(o.note)}" placeholder="cth. no. slip, tarikh hantar"></label></div>
    <div class="f">Jenis harga<div class="paymeth t3" id="oTier">${Object.entries(TIERS).map(([k, v]) => `<button type="button" data-t="${k}">${v}</button>`).join('')}</div></div>
    <div class="note" id="oMin" hidden></div>
    <div class="search">${ICON_Q}<input class="i" id="pq" type="search" placeholder="Cari kuih" aria-label="Cari kuih"></div>
    <div class="pick" id="pick"></div>
    <label class="toggle" id="oComboW"><input type="checkbox" id="oCombo" ${useCombo ? 'checked' : ''}> Harga combo automatik</label>
    <div class="tot" id="oTot"></div>
    ${edit ? '' : `<label class="f">Bayaran sekarang<select class="i" id="oPay"><option value="">Belum bayar (bayar masa hantar / ambil)</option>
      <option value="qr">Dah bayar penuh: QR / transfer</option><option value="tunai">Dah bayar penuh: tunai</option></select></label>
      <label class="f" id="oRefW" hidden>4 digit akhir no. rujukan<input class="i" id="oRef" inputmode="numeric" maxlength="12"></label>`}
    </div><div class="mf"><button class="btn" data-a="close">Batal</button><button class="btn pri" id="oSave">${edit ? 'Simpan' : 'Simpan order'}</button></div>`, { wide: true, lock: true });
  const draw = () => {
    const st = stockMap();
    $('#pick').innerHTML = prods().filter(p => (p.active || cart[p.id]) && matchQ(p, pq)).map(p => `<div class="pr">${thumb(p)}
      <span><b>${p.id}</b> ${esc(p.name)} <span class="muted small">${rm(tierUnit(p, tier))} · stok ${st[p.id]}</span></span>
      <span class="stepper"><button data-od="${p.id}" aria-label="Kurang">−</button><input data-oq="${p.id}" inputmode="numeric" value="${cart[p.id] || 0}" aria-label="Bilangan ${esc(p.name)}"><button data-oi="${p.id}" aria-label="Tambah">+</button></span></div>`).join('');
    drawTot();
  };
  const drawTot = () => {
    document.querySelectorAll('#oTier [data-t]').forEach(b => b.classList.toggle('on', b.dataset.t === tier));
    $('#oComboW').hidden = tier !== 'runcit';
    const pr = priceOrder(), mn = $('#oMin');
    if (tier === 'runcit') mn.hidden = true;
    else {
      const t = S.settings.tiers[tier], ls = linesOf(cart);
      const km = ls.filter(l => prod(l.pid).series !== 'P').reduce((a, l) => a + l.qty, 0), pp = qtyOf(ls) - km;
      const okKM = km === 0 || km >= t.min, okP = pp === 0 || pp >= t.minP;
      mn.hidden = false; mn.className = 'note ' + (okKM && okP ? 'ok' : '');
      mn.innerHTML = `Harga ${TIERS[tier].toLowerCase()}: Krim ${rm(t.K)} · Marun ${rm(t.M)} · Premium ${rm(t.P)}. Tiada combo.<br>
        Minimum <b>${t.min} bekas</b> Krim + Marun (sekarang ${km})${pp ? ` · <b>${t.minP} balang</b> Premium (sekarang ${pp})` : ''}.`;
    }
    $('#oTot').innerHTML = `<div class="r"><span>${qtyOf(linesOf(cart))} bekas</span><span>${rm(pr.regular)}</span></div>
      ${pr.saving ? `<div class="r save"><span>${esc(comboText(pr.combos))}</span><span>-${rm(pr.saving)}</span></div>` : ''}<div class="r big"><span>Jumlah</span><span>${rm(pr.total)}</span></div>`;
  };
  const priceOrder = () => priceLines(linesOf(cart).map(l => ({ pid: l.pid, qty: l.qty, unit: tierUnit(prod(l.pid), tier) })), tier === 'runcit' && useCombo);
  const resetWarn = () => { if (warned) { warned = false; $('#oSave').textContent = edit ? 'Simpan' : 'Simpan order'; } };
  draw();
  $('#oTier').onclick = e => { const b = e.target.closest('[data-t]'); if (b) { tier = b.dataset.t; resetWarn(); draw(); } };
  if (!edit) $('#oSrc').onchange = e => { const t = { A: 'agent', B: 'borong' }[e.target.value]; if (t) { tier = t; draw(); } };
  $('#pick').onclick = e => {
    const i = e.target.closest('[data-oi]'), d = e.target.closest('[data-od]');
    if (i) cart[i.dataset.oi] = (cart[i.dataset.oi] || 0) + 1;
    if (d) cart[d.dataset.od] = Math.max(0, (cart[d.dataset.od] || 0) - 1);
    if (i || d) { resetWarn(); draw(); }
  };
  $('#pick').oninput = e => { const q = e.target.closest('[data-oq]'); if (q) { cart[q.dataset.oq] = Math.max(0, int(q.value)); resetWarn(); drawTot(); } };
  $('#pick').onfocusin = e => { if (e.target.matches('[data-oq]')) e.target.select(); };
  $('#pq').oninput = e => { pq = e.target.value; draw(); };
  $('#oCombo').onchange = e => { useCombo = e.target.checked; draw(); };
  if ($('#oPay')) $('#oPay').onchange = e => { $('#oRefW').hidden = e.target.value !== 'qr'; };
  $('#oSave').onclick = async () => {
    const lines = linesOf(cart), name = $('#oName').value.trim();
    if (!name) return toast('Masukkan nama pelanggan');
    if (!lines.length) return toast('Pilih sekurang-kurangnya satu kuih');
    const pay = $('#oPay') ? $('#oPay').value : '', ref = $('#oRef') ? $('#oRef').value.trim() : '';
    if (pay === 'qr' && ref.length < 4) return toast('Masukkan 4 digit no. rujukan');
    if (tier !== 'runcit' && !warned) {
      const t = S.settings.tiers[tier], km = lines.filter(l => prod(l.pid).series !== 'P').reduce((a, l) => a + l.qty, 0), pp = qtyOf(lines) - km;
      if ((km && km < t.min) || (pp && pp < t.minP)) {
        warned = true; $('#oSave').textContent = 'Simpan juga';
        $('#oMin').className = 'note bad'; $('#oMin').scrollIntoView({ behavior: 'smooth', block: 'center' });
        return toast(`Bawah minimum ${TIERS[tier].toLowerCase()}. Tekan "Simpan juga" jika owner dah setuju.`, 4000);
      }
    }
    const pr = priceOrder();
    const base = { name, tier, tel: $('#oTel').value.trim(), place: $('#oPlace').value.trim(), note: $('#oNote').value.trim(),
      lines: pr.detail.map(x => ({ pid: x.pid, qty: x.qty, unit: x.unit })), detail: pr.detail, combos: pr.combos,
      regular: pr.regular, total: pr.total, useCombo: tier === 'runcit' && useCombo };
    $('#oSave').disabled = true;
    if (warned) await audit('bawah-minimum', `${TIERS[tier]} ${qtyOf(lines)} bekas: ${name}`);
    if (edit) {
      if (paidOf(o) > pr.total) { $('#oSave').disabled = false; return toast('Jumlah baru kurang dari bayaran yang diterima'); }
      Object.assign(o, base); await add('orders', o); await audit('edit-order', `${o.id} ${rm(o.total)}`);
    } else {
      const src = $('#oSrc').value, no = await nextNo('O' + src), ts = Date.now();
      o = Object.assign({ id: `${src}-${pad(no, 3)}`, ts, day: dkey(ts), staff: staff(), source: src, status: 'baru', payments: [] }, base);
      if (pay) o.payments.push({ ts, day: dkey(ts), method: pay, amount: pr.total, ref: pay === 'qr' ? ref : '', staff: staff() });
      await add('orders', o);
    }
    closeModal(); toast(edit ? 'Order dikemas kini' : `Order ${o.id} disimpan. Tulis no. ini pada slip.`, 3500);
    if (!edit) { ui.ofilter = 'aktif'; ui.oq = ''; }
    render();
  };
}
async function packOrder(id) {
  const o = S.orders.find(x => x.id === id), st = stockMap();
  const short = o.lines.filter(l => st[l.pid] < l.qty).map(l => `${l.pid} ${prod(l.pid).name} (stok ${st[l.pid]}, perlu ${l.qty})`);
  const ok = await confirmBox(`Siap pek ${o.id}?`, `Stok akan ditolak: ${o.lines.map(l => `${l.pid}×${l.qty}`).join(', ')}.<br>Pastikan sticker dah ditampal dan isi bungkusan sama dengan slip.
    ${short.length ? `<div class="note bad" style="margin-top:10px">Stok sistem tak cukup: ${esc(short.join('; '))}. Semak stok atau rekod stok masuk dulu.</div>` : ''}`, 'Ya, dah dipek');
  if (!ok) return;
  o.status = 'dipek'; o.packedTs = Date.now(); o.packedBy = staff(); await add('orders', o);
  for (const l of o.lines) await move(l.pid, -l.qty, 'order', o.id);
  toast(`${o.id} sedia untuk dihantar`); render();
}
function payOrder(id, then) {
  const o = S.orders.find(x => x.id === id), bal = o.total - paidOf(o); let method = 'tunai';
  openModal(`${mhead('Terima bayaran ' + o.id)}<div class="tot" style="border:0;margin:0 0 12px"><div class="r big"><span>Baki</span><span>${rm(bal)}</span></div></div>
    <div class="paymeth"><button class="on" data-m="tunai">Tunai</button><button data-m="qr">QR / transfer</button></div>
    <label class="f" style="margin-top:12px">Jumlah diterima (RM)<input class="i" id="pAmt" inputmode="decimal" value="${rm(bal, 1)}"></label>
    <label class="f" id="pRefW" style="margin-top:10px" hidden>4 digit akhir no. rujukan<input class="i" id="pRef" inputmode="numeric" maxlength="12"></label>
    <div class="mf"><button class="btn" data-a="close">Batal</button><button class="btn ok" id="pOk">Simpan bayaran</button></div>`);
  document.querySelectorAll('[data-m]').forEach(b => { b.onclick = () => { method = b.dataset.m; document.querySelectorAll('[data-m]').forEach(x => x.classList.toggle('on', x === b)); $('#pRefW').hidden = method !== 'qr'; }; });
  $('#pOk').onclick = async () => {
    const amt = toSen($('#pAmt').value), ref = $('#pRef').value.trim();
    if (amt <= 0 || amt > bal) return toast(`Jumlah mesti antara RM0.01 dan ${rm(bal)}`);
    if (method === 'qr' && ref.length < 4) return toast('Masukkan 4 digit no. rujukan');
    const ts = Date.now(); o.payments.push({ ts, day: dkey(ts), method, amount: amt, ref: method === 'qr' ? ref : '', staff: staff() });
    await add('orders', o); closeModal(); toast(`Bayaran ${rm(amt)} direkod`); if (then) then(); else render();
  };
}
function doneOrder(id) {
  const o = S.orders.find(x => x.id === id), bal = o.total - paidOf(o);
  openModal(`${mhead('Selesai ' + o.id)}<p><b>${esc(o.name)}</b>${o.place ? ' · ' + esc(o.place) : ''}</p>
    <label class="f">Cara serahan<select class="i" id="dHow"><option value="hantar">Dihantar (COD / ke wad)</option><option value="ambil">Diambil di kedai</option></select></label>
    ${bal > 0 ? `<div class="note bad" style="margin-top:10px">Belum bayar <b>${rm(bal)}</b>. Kutip bayaran sekarang, atau tanda sebagai hutang.</div>` : '<div class="note ok" style="margin-top:10px">Dah bayar penuh.</div>'}
    <div class="mf"><button class="btn" data-a="close">Batal</button>
    ${bal > 0 ? `<button class="btn" id="dDebt">Selesai, belum bayar</button><button class="btn gold" id="dPay">Kutip bayaran</button>` : `<button class="btn ok" id="dOk">Selesai</button>`}</div>`);
  const fin = async how => {
    o.status = 'selesai'; o.doneTs = Date.now(); o.doneBy = staff(); o.doneHow = how; await add('orders', o);
    closeModal(); toast(`${o.id} selesai`); render();
  };
  if ($('#dOk')) $('#dOk').onclick = () => fin($('#dHow').value);
  if ($('#dDebt')) $('#dDebt').onclick = async () => { const how = $('#dHow').value; await audit('order-hutang', `${o.id} baki ${rm(bal)}`); fin(how); };
  if ($('#dPay')) $('#dPay').onclick = () => { const how = $('#dHow').value; payOrder(o.id, () => fin(how)); };
}
async function cancelOrder(id) {
  const o = S.orders.find(x => x.id === id), paid = paidOf(o);
  openModal(`${mhead('Batal ' + o.id)}<p>${o.status === 'dipek' ? 'Stok yang dipek akan dipulangkan. ' : ''}${paid ? `Bayaran <b>${rm(paid)}</b> akan direkod sebagai dipulangkan hari ini.` : ''}</p>
    <label class="f">Sebab batal (wajib)<input class="i" id="cR" autofocus></label>
    <div class="mf"><button class="btn" data-a="close">Tidak</button><button class="btn bad" id="cOk">Batal order</button></div>`);
  $('#cOk').onclick = async () => {
    const r = $('#cR').value.trim(); if (r.length < 3) return toast('Tulis sebab batal');
    if (o.status === 'dipek') for (const l of o.lines) await move(l.pid, l.qty, 'batal-order', o.id, r);
    const ts = Date.now();
    for (const p of (o.payments || []).slice()) if (p.amount > 0) o.payments.push({ ts, day: dkey(ts), method: p.method, amount: -p.amount, ref: 'pulang', staff: staff() });
    Object.assign(o, { status: 'batal', cancelTs: ts, cancelReason: r, cancelBy: staff() }); await add('orders', o);
    await audit('batal-order', `${o.id} ${rm(o.total)}: ${r}`); closeModal(); toast('Order dibatalkan'); render();
  };
}
function orderDoc(o) {
  const W = PW(), line = '-'.repeat(W), paid = paidOf(o);
  const d = [[`ORDER ${o.id}`, 'h'], [`${SOURCES[o.source]} - ${fdt(o.ts)}`, 'c'], [line], [o.name, 'b']];
  if (o.tier && o.tier !== 'runcit') d.push([`Harga ${TIERS[o.tier].toLowerCase()}`]);
  if (o.tel) d.push([`Tel: ${o.tel}`]); if (o.place) d.push([`Wad / COD: ${o.place}`]);
  d.push([line]);
  for (const x of o.detail) d.push([`${x.pid} ${prod(x.pid) ? prod(x.pid).name : '?'}`], [lrW(`   ${x.qty} x ${rm(x.unit, 1)}`, rm(x.amount, 1))]);
  d.push([line], [lrW('Bil. bekas', String(qtyOf(o.lines)))]);
  if (o.regular !== o.total) d.push([lrW(comboText(o.combos), '-' + rm(o.regular - o.total))]);
  d.push([lrW('JUMLAH', rm(o.total)), 'b'], [paid >= o.total ? `DAH BAYAR ${rm(paid)}` : `KUTIP ${rm(o.total - paid)}`, 'h']);
  if (o.note) d.push([`Nota: ${o.note}`]);
  return d;
}
function orderSlip(id) {
  const o = S.orders.find(x => x.id === id), doc = orderDoc(o);
  openModal(`${mhead('Slip ' + o.id)}<div class="receipt">${esc(docText(doc))}</div>
    <div class="mf"><button class="btn" id="sPr">Cetak</button><a class="btn" target="_blank" rel="noopener" href="${esc(waLink(o.tel, docText(doc, false)))}">WhatsApp</a><button class="btn pri" data-a="close">Tutup</button></div>`);
  $('#sPr').onclick = () => printDoc(doc);
}

/* ---------- 11. Paparan: Stok ---------- */
function viewStok() {
  const st = stockMap(), t = today(); const soldT = {}, ordT = {};
  for (const m of S.moves) if (dkey(m.ts) === t) { if (m.type === 'jual' || m.type === 'batal-jual') soldT[m.pid] = (soldT[m.pid] || 0) - m.qty; if (m.type === 'order' || m.type === 'batal-order') ordT[m.pid] = (ordT[m.pid] || 0) - m.qty; }
  const act = prods().filter(p => p.active), total = act.reduce((s, p) => s + Math.max(0, st[p.id]), 0);
  const low = act.filter(p => st[p.id] > 0 && st[p.id] <= S.settings.lowStock).length, out = act.filter(p => st[p.id] <= 0).length;
  const q = ui.stockQ;
  $('#main').innerHTML = `<h2 class="t">Stok</h2>
    <div class="kpis"><div class="kpi"><small>Jumlah dalam stok</small><b>${total}</b></div><div class="kpi"><small>Stok rendah (≤${S.settings.lowStock})</small><b>${low}</b></div><div class="kpi"><small>Habis</small><b>${out}</b></div></div>
    <div class="row" style="margin:12px 0"><button class="btn pri" data-a="stock-in">+ Stok masuk</button><button class="btn" data-a="stock-out">Rosak / sampel</button><button class="btn" data-a="stock-adj">Laras kiraan (PIN)</button></div>
    <div class="search">${ICON_Q}<input class="i" id="sq" type="search" placeholder="Cari kuih" value="${esc(q)}" aria-label="Cari kuih"></div>
    <div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>Kod</th><th>Kuih</th><th class="n">Stok</th><th class="n">Jual hari ini</th><th class="n">Order dipek</th></tr></thead><tbody>
    ${act.map(p => `<tr data-p="${p.id}"${matchQ(p, q) ? '' : ' hidden'}><td>${p.id}</td><td>${esc(p.name)}</td><td class="n"><span class="stk ${stkCls(st[p.id])}">${st[p.id]}</span></td><td class="n">${soldT[p.id] || ''}</td><td class="n">${ordT[p.id] || ''}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="sec"><h3>Pergerakan stok terkini</h3><div class="list" style="margin-top:8px">${S.moves.slice(-30).reverse().map(m => `<div class="item"><div class="hd">
      <b>${m.qty > 0 ? '+' : ''}${m.qty}</b><span>${m.pid} ${esc(prod(m.pid) ? prod(m.pid).name : '?')}</span><span class="grow"></span><span class="pill mut">${MOVE[m.type] || m.type}</span></div>
      <div class="small muted">${fdt(m.ts)} · ${esc(m.staff)}${m.ref ? ' · ' + esc(m.ref) : ''}${m.note ? ' · ' + esc(m.note) : ''}</div></div>`).join('') || '<p class="empty">Belum ada pergerakan stok.</p>'}</div></div>`;
}
function qtyListModal(title, hint, okLabel, onSave, opts = {}) {
  const st = stockMap();
  openModal(`${mhead(title)}<p class="muted small">${hint}</p>
    ${opts.type ? `<label class="f" style="margin-bottom:10px">Jenis<select class="i" id="mvType"><option value="rosak">Rosak / pecah</option><option value="sampel">Sampel / rasa</option></select></label>` : ''}
    <div class="pick">${prods().filter(p => p.active).map(p => `<div class="pr">${thumb(p)}<span><b>${p.id}</b> ${esc(p.name)} <span class="muted small">stok ${st[p.id]}</span></span>
      <input class="i" style="width:84px;min-height:38px;text-align:center" inputmode="numeric" data-qp="${p.id}" placeholder="${opts.placeholder || '0'}" aria-label="${esc(p.name)}"></div>`).join('')}</div>
    <label class="f" style="margin-top:10px">Catatan<input class="i" id="mvNote" placeholder="${opts.notePh || ''}"></label>
    <div class="mf"><button class="btn" data-a="close">Batal</button><button class="btn pri" id="mvOk">${okLabel}</button></div>`, { wide: true, lock: true });
  $('#mvOk').onclick = async () => {
    const vals = {}; document.querySelectorAll('[data-qp]').forEach(i => { if (i.value.trim() !== '') vals[i.dataset.qp] = int(i.value); });
    if (!Object.keys(vals).length) return toast('Tiada nilai dimasukkan');
    $('#mvOk').disabled = true;
    await onSave(vals, $('#mvNote').value.trim(), $('#mvType') ? $('#mvType').value : null);
    closeModal(); render();
  };
}

/* ---------- 12. Paparan: Tutup kedai ---------- */
function viewTutup() {
  const day = today(), sm = daySummary(day), cl = closingOf(day);
  if (ui.floatIn == null) ui.floatIn = cl ? cl.float : S.settings.float;
  const st = stockMap();
  const late = cl ? S.sales.filter(s => s.day === day && s.ts > cl.ts).length + (sm.pays.filter(p => p.ts > cl.ts).length) : 0;
  $('#main').innerHTML = `<h2 class="t">Tutup kedai · ${fdate(day)}</h2>
    ${cl ? `<div class="note ${cl.diff === 0 ? 'ok' : 'bad'}">Dah ditutup oleh <b>${esc(cl.staff)}</b> pukul ${ftime(cl.ts)}. Beza tunai: <b>${rm(cl.diff)}</b>.
      ${cl.ownerOk ? ` Disahkan owner pukul ${ftime(cl.ownerTs)}.` : ' Menunggu pengesahan owner.'}</div>
      ${late ? `<div class="note bad" style="margin-top:8px">Ada ${late} transaksi selepas tutup kedai. Buat tutup kedai semula.</div>` : ''}
      <div class="row" style="margin-top:10px"><button class="btn" data-a="close-wa">Hantar laporan WhatsApp</button><button class="btn" data-a="close-print">Cetak laporan</button>${cl.ownerOk ? '' : '<button class="btn gold" data-a="close-verify">Owner sahkan (PIN)</button>'}</div>` : ''}
    <div class="kpis" style="margin-top:12px">
      <div class="kpi"><small>Jualan kedai</small><b>${rm(sm.salesTotal)}</b><div class="small muted">${sm.salesCount} resit · ${sm.bekas} bekas</div></div>
      <div class="kpi"><small>Tunai masuk</small><b>${rm(sm.tunaiIn)}</b><div class="small muted">kedai ${rm(sm.salesTunai)} · order ${rm(sm.ordTunai)}</div></div>
      <div class="kpi"><small>QR masuk</small><b>${rm(sm.qrIn)}</b><div class="small muted">kedai ${rm(sm.salesQr)} · order ${rm(sm.ordQr)}</div></div>
      <div class="kpi"><small>Belanja kecil</small><b>${rm(sm.expTotal)}</b></div>
      <div class="kpi"><small>Batal</small><b>${sm.voidCount}</b><div class="small muted">${rm(sm.voidTotal)}</div></div>
      <div class="kpi"><small>Order hari ini</small><b>${sm.newOrders}</b><div class="small muted">${sm.packed} dipek</div></div></div>

    <div class="sec card"><div class="row"><h3 class="grow">Belanja kecil (dari laci)</h3></div>
      <div class="list" style="margin:8px 0">${sm.exp.map(e => `<div class="row small"><span class="grow">${esc(e.desc)} <span class="muted">· ${ftime(e.ts)} · ${esc(e.staff)}</span></span><b>${rm(e.amount)}</b><button class="btn sm ghost" data-a="exp-del" data-id="${e.id}" aria-label="Padam">&times;</button></div>`).join('') || '<span class="muted small">Tiada.</span>'}</div>
      <div class="row"><input class="i grow" id="eDesc" placeholder="Untuk apa (cth. beli selotep)"><input class="i" id="eAmt" style="width:110px" inputmode="decimal" placeholder="RM"><button class="btn" data-a="exp-add">Tambah</button></div>
      <p class="small muted" style="margin:6px 0 0">Simpan resit kedai dalam sampul hari ni.</p></div>

    <div class="sec card"><h3>A. Kira duit dalam laci</h3>
      <label class="f" style="margin:10px 0;max-width:260px">Duit pecah awal hari (float, RM)<input class="i" data-in="float" inputmode="decimal" value="${rm(ui.floatIn, 1)}"></label>
      <div class="denoms">${DENOMS.map(d => `<label class="denom"><b>${d >= 100 ? 'RM' + d / 100 : d + ' sen'}</b><input class="i" data-den="${d}" inputmode="numeric" value="${esc(ui.denoms[d] == null ? '' : ui.denoms[d])}" placeholder="0" aria-label="Bilangan ${d >= 100 ? 'RM' + d / 100 : d + ' sen'}"><span class="small muted" id="da${d}">${ui.denoms[d] ? rm(d * int(ui.denoms[d])) : ''}</span></label>`).join('')}</div>
      <div class="tot" style="margin-top:12px" id="cashTot">${cashTotHtml(sm)}</div></div>

    <div class="sec card"><h3>B. QR / transfer</h3><p>Jumlah QR ikut sistem hari ini: <b>${rm(sm.qrIn)}</b>.</p>
      <p class="small muted">Owner semak jumlah ni dengan app bank (akaun Maybank kedai).</p>
      ${sm.pays.length || sm.salesQr ? `<details><summary class="small">Senarai QR</summary><div class="small" style="margin-top:6px">${S.sales.filter(s => s.day === day && s.status === 'ok' && s.method === 'qr').map(s => `${s.id} · ${ftime(s.ts)} · ${rm(s.total)} · ruj. ${esc(s.qrRef)}`).concat(sm.pays.filter(p => p.method === 'qr').map(p => `${p.order} · ${ftime(p.ts)} · ${rm(p.amount)} · ruj. ${esc(p.ref)}`)).join('<br>')}</div></details>` : ''}</div>

    <div class="sec card"><label class="toggle"><input type="checkbox" data-in="doCount" ${ui.doCount ? 'checked' : ''}> C. Kira stok fizikal hari ini</label>
      <p class="small muted" style="margin:6px 0 0">Wajib sekurang-kurangnya seminggu sekali. Isi kiraan sebenar; kosongkan kuih yang tak dikira.</p>
      ${ui.doCount ? `<div class="tbl-wrap" style="margin-top:10px"><table class="t"><thead><tr><th>Kod</th><th>Kuih</th><th class="n">Sistem</th><th class="n">Kiraan</th><th class="n">Beza</th></tr></thead><tbody>
      ${prods().filter(p => p.active).map(p => { const v = ui.count[p.id], df = v === undefined || v === '' ? null : int(v) - st[p.id]; return `<tr><td>${p.id}</td><td>${esc(p.name)}</td><td class="n">${st[p.id]}</td>
        <td class="n"><input class="i" style="width:76px;min-height:34px;padding:4px;text-align:center" inputmode="numeric" data-cnt="${p.id}" value="${esc(v == null ? '' : v)}" aria-label="Kiraan ${esc(p.name)}"></td>
        <td class="n ${df === null ? '' : df === 0 ? 'diff0' : 'diffx'}" id="df${p.id}">${df === null ? '' : (df > 0 ? '+' : '') + df}</td></tr>`; }).join('')}</tbody></table></div>` : ''}</div>

    <div class="sec card"><label class="f">Catatan untuk owner<textarea class="i" id="clNote" placeholder="cth. pelanggan bayar lebih RM1, bekas 14 pecah satu">${esc(cl ? cl.note : '')}</textarea></label>
      <button class="btn pri block" style="margin-top:12px;min-height:52px" data-a="close-save">${cl ? 'Tutup kedai semula' : 'Simpan tutup kedai'}</button></div>

    <div class="sec"><h3>Sejarah tutup kedai</h3><div class="list" style="margin-top:8px">${S.closings.slice().sort((a, b) => b.ts - a.ts).slice(0, 14).map(c => `<div class="item"><div class="hd"><b>${fdate(c.day)}</b><span class="muted small">${esc(c.staff)} · ${ftime(c.ts)}</span><span class="grow"></span>
      <span class="pill ${c.diff === 0 ? 'ok' : 'bad'}">Beza ${rm(c.diff)}</span><span class="pill ${c.ownerOk ? 'ok' : 'warn'}">${c.ownerOk ? 'Disahkan' : 'Belum disahkan'}</span></div>
      <div class="small muted">Tunai ${rm(c.counted)} · QR ${rm(c.qrIn)} · jualan ${rm(c.salesTotal)}${c.stockDiffCount ? ` · ${c.stockDiffCount} kuih beza stok` : ''}</div></div>`).join('') || '<p class="empty">Belum ada.</p>'}</div></div>`;
}
function cashTotHtml(sm) {
  const expected = ui.floatIn + sm.tunaiIn - sm.expTotal;
  const counted = DENOMS.reduce((s, d) => s + d * int(ui.denoms[d]), 0), anyCount = DENOMS.some(d => ui.denoms[d] !== undefined && ui.denoms[d] !== '');
  return `<div class="r"><span>Float ${rm(ui.floatIn)} + tunai masuk ${rm(sm.tunaiIn)} − belanja ${rm(sm.expTotal)}</span><span></span></div>
    <div class="r"><span>Tunai sepatutnya</span><b>${rm(expected)}</b></div><div class="r"><span>Tunai dikira</span><b>${anyCount ? rm(counted) : '–'}</b></div>
    <div class="r big"><span>Beza</span><span class="${counted - expected === 0 ? 'diff0' : 'diffx'}">${anyCount ? rm(counted - expected) : '–'}</span></div>`;
}
function updateCash() { const el = $('#cashTot'); if (el) el.innerHTML = cashTotHtml(daySummary(today())); }
async function saveClosing() {
  const day = today(), sm = daySummary(day), st = stockMap();
  const anyCount = DENOMS.some(d => ui.denoms[d] !== undefined && ui.denoms[d] !== '');
  if (!anyCount) return toast('Kira duit dalam laci dulu (bahagian A)');
  const counted = DENOMS.reduce((s, d) => s + d * int(ui.denoms[d]), 0), expected = ui.floatIn + sm.tunaiIn - sm.expTotal;
  const stockCounts = {}, stockDiffs = {};
  if (ui.doCount) for (const [pid, v] of Object.entries(ui.count)) if (v !== '' && v != null) { stockCounts[pid] = int(v); const df = int(v) - st[pid]; if (df) stockDiffs[pid] = df; }
  const diff = counted - expected;
  const ok = await confirmBox('Simpan tutup kedai?', `Tunai sepatutnya <b>${rm(expected)}</b>, dikira <b>${rm(counted)}</b>, beza <b>${rm(diff)}</b>.${Object.keys(stockDiffs).length ? `<br>${Object.keys(stockDiffs).length} kuih ada beza stok.` : ''}<br>Serahkan duit dan borang kepada owner.`, 'Simpan');
  if (!ok) return;
  const prev = closingOf(day);
  const c = { id: day, day, ts: Date.now(), staff: staff(), float: ui.floatIn, denoms: Object.assign({}, ui.denoms), counted, expected, diff,
    qrIn: sm.qrIn, tunaiIn: sm.tunaiIn, expTotal: sm.expTotal, salesTotal: sm.salesTotal, salesCount: sm.salesCount, voidCount: sm.voidCount,
    stockCounts, stockDiffs, stockDiffCount: Object.keys(stockDiffs).length, note: $('#clNote').value.trim(), ownerOk: false, redo: prev ? (prev.redo || 0) + 1 : 0 };
  await add('closings', c); await audit('tutup-kedai', `${day} beza ${rm(diff)}`);
  toast('Tutup kedai disimpan'); render(); sendClosingWa();
}
function closingText(c) {
  const sm = daySummary(c.day);
  const lines = [`*Laporan tutup kedai ${fdate(c.day)}*`, `Pekerja: ${c.staff} (${ftime(c.ts)})`, '',
    `Jualan kedai: ${rm(sm.salesTotal)} (${sm.salesCount} resit, ${sm.bekas} bekas)`,
    `Tunai masuk: ${rm(sm.tunaiIn)} · QR masuk: ${rm(sm.qrIn)}`, `Belanja kecil: ${rm(sm.expTotal)}`,
    `Float: ${rm(c.float)}`, `Tunai sepatutnya: ${rm(c.expected)}`, `Tunai dikira: ${rm(c.counted)}`, `*Beza tunai: ${rm(c.diff)}*`,
    `Batal: ${sm.voidCount} (${rm(sm.voidTotal)})`, `Order baru: ${sm.newOrders} · dipek: ${sm.packed} · belum selesai: ${openOrders().length}`];
  if (c.stockDiffCount) lines.push('', 'Beza stok: ' + Object.entries(c.stockDiffs).map(([p, d]) => `${p} ${prod(p).name} ${d > 0 ? '+' : ''}${d}`).join(', '));
  const voids = S.sales.filter(s => s.day === c.day && s.status === 'batal');
  if (voids.length) lines.push('', 'Jualan batal: ' + voids.map(s => `${s.id} ${rm(s.total)} (${s.voidReason})`).join('; '));
  if (c.note) lines.push('', 'Catatan: ' + c.note);
  return lines.join('\n');
}
function closingDoc(c) {
  const W = PW(), line = '-'.repeat(W);
  const d = [['TUTUP KEDAI', 'h'], [fdate(c.day), 'c'], [line]];
  for (const t of closingText(c).split('\n').slice(1)) d.push([t.replace(/\*/g, ''), /^\*/.test(t) ? 'b' : '']);
  d.push([line], [''], ['Pekerja: ____________________'], [''], ['Owner:   ____________________']);
  return d;
}
function sendClosingWa() { const c = closingOf(today()); if (c) window.open(waLink(S.settings.ownerWa, closingText(c)), '_blank'); }
async function verifyClosing() {
  const c = closingOf(today()); if (!c || !await askPin('Sahkan tutup kedai hari ini.')) return;
  const diffs = Object.entries(c.stockDiffs || {});
  if (diffs.length && await confirmBox('Laras stok?', `Laras stok sistem ikut kiraan fizikal untuk ${diffs.length} kuih: ${diffs.map(([p, d]) => `${p} (${d > 0 ? '+' : ''}${d})`).join(', ')}?`, 'Laras')) {
    for (const [p, d] of diffs) await move(p, d, 'laras', 'tutup ' + c.day, 'ikut kiraan tutup kedai');
  }
  c.ownerOk = true; c.ownerTs = Date.now(); await add('closings', c); await audit('owner-sahkan', c.day); toast('Disahkan'); render();
}

/* ---------- 13. Paparan: Laporan & tetapan ---------- */
function rangeDays(k) {
  const d = new Date(); const t = today();
  if (k === 'hari') return [t, t];
  if (k === '7') { const a = new Date(d); a.setDate(d.getDate() - 6); return [dkey(a.getTime()), t]; }
  if (k === 'bulan') return [t.slice(0, 8) + '01', t];
  return ['0000-00-00', '9999-99-99'];
}
function viewLagi() {
  const [a, b] = rangeDays(ui.report);
  const sales = S.sales.filter(s => s.status === 'ok' && s.day >= a && s.day <= b);
  const days = {}; const byP = {};
  for (const s of sales) { const x = days[s.day] = days[s.day] || { n: 0, t: 0, tunai: 0, qr: 0, bekas: 0 }; x.n++; x.t += s.total; x[s.method] += s.total; x.bekas += qtyOf(s.lines); for (const l of s.lines) byP[l.pid] = (byP[l.pid] || 0) + l.qty; }
  const ords = S.orders.filter(o => o.status !== 'batal' && o.day >= a && o.day <= b);
  for (const o of ords) for (const l of o.lines) byP[l.pid] = (byP[l.pid] || 0) + l.qty;
  const top = Object.entries(byP).sort((x, y) => y[1] - x[1]);
  const tot = sales.reduce((s, x) => s + x.total, 0), otot = ords.reduce((s, o) => s + o.total, 0);
  const lb = S.settings.lastBackup;
  $('#main').innerHTML = `<h2 class="t">Laporan</h2>
    <div class="chips">${[['hari', 'Hari ini'], ['7', '7 hari'], ['bulan', 'Bulan ini'], ['semua', 'Semua']].map(([k, l]) => `<button class="chip${ui.report === k ? ' on' : ''}" data-a="report" data-v="${k}">${l}</button>`).join('')}</div>
    <div class="kpis" style="margin-top:12px"><div class="kpi"><small>Jualan kedai</small><b>${rm(tot)}</b><div class="small muted">${sales.length} resit</div></div>
      <div class="kpi"><small>Nilai order</small><b>${rm(otot)}</b><div class="small muted">${ords.length} order</div></div>
      <div class="kpi"><small>Jumlah</small><b>${rm(tot + otot)}</b></div>
      <div class="kpi"><small>Bekas terjual</small><b>${Object.values(byP).reduce((s, v) => s + v, 0)}</b></div></div>
    <div class="grid2 sec"><div><h3>Ikut hari (kedai)</h3><div class="tbl-wrap" style="margin-top:8px"><table class="t"><thead><tr><th>Tarikh</th><th class="n">Resit</th><th class="n">Tunai</th><th class="n">QR</th><th class="n">Jumlah</th></tr></thead><tbody>
      ${Object.entries(days).sort((x, y) => y[0].localeCompare(x[0])).map(([d, x]) => `<tr><td>${fdate(d)}</td><td class="n">${x.n}</td><td class="n">${rm(x.tunai, 1)}</td><td class="n">${rm(x.qr, 1)}</td><td class="n"><b>${rm(x.t, 1)}</b></td></tr>`).join('') || '<tr><td colspan="5" class="muted">Tiada jualan.</td></tr>'}</tbody></table></div></div>
      <div><h3>Kuih paling laku (kedai + order)</h3><div class="tbl-wrap" style="margin-top:8px"><table class="t"><thead><tr><th>#</th><th>Kuih</th><th class="n">Bekas</th></tr></thead><tbody>
      ${top.slice(0, 15).map(([p, n], i) => `<tr><td>${i + 1}</td><td>${p} ${esc(prod(p) ? prod(p).name : '?')}</td><td class="n"><b>${n}</b></td></tr>`).join('') || '<tr><td colspan="3" class="muted">Tiada data.</td></tr>'}</tbody></table></div></div></div>
    <div class="row sec"><button class="btn" data-a="csv-sales">Eksport jualan (CSV)</button><button class="btn" data-a="csv-orders">Eksport order (CSV)</button></div>

    <div class="sec card"><h3>Backup data</h3>
      <p class="small">Semua data disimpan dalam peranti ini sahaja. <b>Buat backup setiap malam</b> dan simpan fail di WhatsApp atau Google Drive owner. Kalau peranti rosak atau hilang, data boleh dipulihkan ke peranti lain.</p>
      <p class="small muted">Backup terakhir: ${lb ? fdt(lb) : 'belum pernah'} · storan: ${Store.mode === 'idb' ? 'IndexedDB' : 'localStorage'}</p>
      <div class="row"><button class="btn pri" data-a="backup">Backup sekarang</button><button class="btn" data-a="restore">Pulih dari backup (PIN)</button></div>
      <input type="file" id="restoreFile" accept="application/json,.json" hidden></div>

    <div class="sec card"><h3>Owner</h3><div class="row" style="margin-top:8px"><button class="btn" data-a="settings">Tetapan (PIN)</button><button class="btn" data-a="audit">Log audit (PIN)</button></div></div>
    <p class="small muted sec">POS Kuih Raya Ibu · berfungsi tanpa internet · versi 1.0</p>`;
}
function csv(rows) { return rows.map(r => r.map(v => { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',')).join('\n'); }
function download(name, text, type = 'text/csv') { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000); }
function exportSales() {
  const rows = [['resit', 'tarikh', 'masa', 'pekerja', 'kod', 'kuih', 'bil', 'harga_seunit', 'jumlah_resit', 'combo', 'kaedah', 'rujukan_qr', 'status', 'sebab_batal']];
  for (const s of S.sales) for (const d of s.detail) rows.push([s.id, s.day, ftime(s.ts), s.staff, d.pid, prod(d.pid) ? prod(d.pid).name : '', d.qty, rm(d.unit, 1), rm(s.total, 1), comboText(s.combos), s.method, s.qrRef, s.status, s.voidReason || '']);
  download(`jualan-${today()}.csv`, csv(rows));
}
function exportOrders() {
  const rows = [['order', 'tarikh', 'saluran', 'jenis_harga', 'nama', 'telefon', 'wad_cod', 'kuih', 'jumlah', 'dibayar', 'status', 'catatan']];
  for (const o of S.orders) rows.push([o.id, o.day, SOURCES[o.source], TIERS[o.tier || 'runcit'], o.name, o.tel, o.place, o.detail.map(d => `${d.pid}x${d.qty}`).join(' '), rm(o.total, 1), rm(paidOf(o), 1), STATUS[o.status], o.note]);
  download(`order-${today()}.csv`, csv(rows));
}
async function backup() {
  const data = { app: 'kri-pos', v: 1, exported: Date.now(), settings: S.settings, counters: S.counters };
  for (const s of STORES) if (s !== 'kv') data[s] = S[s];
  const d = new Date(), name = `kri-pos-backup-${today()}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
  const text = JSON.stringify(data); let shared = false;
  try {
    const file = new File([text], name, { type: 'application/json' });
    if (isMobile() && navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); shared = true; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  if (!shared) download(name, text, 'application/json');
  S.settings.lastBackup = Date.now(); await saveSettings(); refreshBadges(); toast('Backup disimpan'); if (ui.tab === 'lagi') render();
}
async function restoreFile(file) {
  let data; try { data = JSON.parse(await file.text()); } catch (e) { return toast('Fail tidak sah'); }
  if (!data || data.app !== 'kri-pos') return toast('Ini bukan fail backup POS Kuih Raya Ibu');
  const n = (data.sales || []).length + (data.orders || []).length;
  if (!await confirmBox('Pulih data?', `Fail backup ${fdt(data.exported)} (${(data.sales || []).length} jualan, ${(data.orders || []).length} order).<br><b>Semua data dalam peranti ini akan diganti.</b>`, 'Ganti data', true)) return;
  S.settings = Object.assign(defaultSettings(), data.settings); S.counters = data.counters || {};
  await saveSettings(); await saveKv('counters', S.counters);
  for (const s of STORES) if (s !== 'kv') { S[s] = (data[s] || []).sort(byTs); await Store.replaceAll(s, S[s]); }
  await audit('pulih-backup', `${fdt(data.exported)} · ${n} rekod`); toast('Data dipulihkan'); initStaff(); render(); refreshBadges();
}
function squareJpeg(file, size) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file), im = new Image();
    im.onload = () => {
      const m = Math.min(im.naturalWidth, im.naturalHeight), c = document.createElement('canvas'); c.width = c.height = size;
      c.getContext('2d').drawImage(im, (im.naturalWidth - m) / 2, (im.naturalHeight - m) / 2, m, m, 0, 0, size, size);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', 0.8));
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('img')); };
    im.src = url;
  });
}
function settingsModal() {
  const s = S.settings;
  openModal(`${mhead('Tetapan')}<div class="stack">
    <label class="f">Nama pekerja <span class="h">Satu nama setiap baris.</span><textarea class="i" id="stStaff">${esc(s.staff.join('\n'))}</textarea></label>
    <div class="grid2"><label class="f">No. WhatsApp owner (laporan malam)<input class="i" id="stOwner" inputmode="tel" value="${esc(s.ownerWa)}"></label>
    <label class="f">No. WhatsApp kedai (pada resit)<input class="i" id="stShop" inputmode="tel" value="${esc(s.shopWa)}"></label></div>
    <div class="grid2"><label class="f">Float harian (RM)<input class="i" id="stFloat" inputmode="decimal" value="${rm(s.float, 1)}"></label>
    <label class="f">Amaran stok rendah (≤)<input class="i" id="stLow" inputmode="numeric" value="${s.lowStock}"></label></div>
    <h3>Printer resit</h3>
    <div class="grid2"><label class="f">Cara cetak<select class="i" id="stPm">
      <option value="sistem"${s.printMethod === 'sistem' ? ' selected' : ''}>Dialog cetak (printer USB / laptop, AirPrint)</option>
      <option value="bt"${s.printMethod === 'bt' ? ' selected' : ''}${btSupported() ? '' : ' disabled'}>Bluetooth terus (Chrome Android / laptop)${btSupported() ? '' : ': tidak disokong di peranti ini'}</option>
      <option value="rawbt"${s.printMethod === 'rawbt' ? ' selected' : ''}>App RawBT (Android)</option></select></label>
    <label class="f">Lebar kertas<select class="i" id="stPwid"><option value="58"${s.printWidth !== 80 ? ' selected' : ''}>58 mm</option><option value="80"${s.printWidth === 80 ? ' selected' : ''}>80 mm</option></select></label></div>
    <label class="toggle"><input type="checkbox" id="stAuto" ${s.autoPrint ? 'checked' : ''}> Cetak resit automatik selepas bayaran</label>
    <div class="row"><button class="btn sm" id="stBt">Pilih printer Bluetooth</button><button class="btn sm" id="stTest">Cetak ujian</button>
      <span class="small muted" id="stBtName">${esc(localStorage.getItem(LS + 'btName') || '')}</span></div>
    <h3>Harga combo (RM)</h3><div class="grid2">
      <label class="f">Combo 3 (3 Siri Marun)<input class="i" id="cc3" inputmode="decimal" value="${rm(s.combos.c3, 1)}"></label>
      <label class="f">Combo 4 (4 Siri Krim)<input class="i" id="cc4" inputmode="decimal" value="${rm(s.combos.c4, 1)}"></label>
      <label class="f">Combo 7 (7 campur Krim + Marun)<input class="i" id="cc7" inputmode="decimal" value="${rm(s.combos.c7, 1)}"></label>
      <label class="f">Premium beli 2<input class="i" id="cp2" inputmode="decimal" value="${rm(s.combos.p2, 1)}"></label></div>
    <h3>Harga agent & borong (order)</h3>
    <div class="tbl-wrap"><table class="t"><thead><tr><th></th><th class="n">Krim</th><th class="n">Marun</th><th class="n">Premium</th><th class="n">Min. bekas</th><th class="n">Min. balang Premium</th></tr></thead><tbody>
    ${['agent', 'borong'].map(t => `<tr><td><b>${TIERS[t]}</b></td>${['K', 'M', 'P', 'min', 'minP'].map(f => `<td class="n"><input class="i" style="width:74px;min-height:34px;padding:4px;text-align:right" inputmode="decimal" data-tier="${t}" data-f="${f}" value="${f.startsWith('min') ? s.tiers[t][f] : rm(s.tiers[t][f], 1)}" aria-label="${TIERS[t]} ${f}"></td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <h3>Kuih & harga</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>Kod</th><th>Gambar</th><th>Nama</th><th class="n">Harga (RM)</th><th>Jual</th></tr></thead><tbody>
    ${s.products.map(p => `<tr><td>${p.id}</td><td><div class="imgcell" id="ic${p.id}">${thumb(p)}<button class="btn sm" data-img="${p.id}" type="button">Tukar</button></div></td><td><input class="i" style="min-height:34px;padding:4px 8px" data-pn="${p.id}" value="${esc(p.name)}"></td>
      <td class="n"><input class="i" style="width:84px;min-height:34px;padding:4px;text-align:right" inputmode="decimal" data-pp="${p.id}" value="${rm(p.price, 1)}"></td>
      <td><input type="checkbox" data-pa="${p.id}" ${p.active ? 'checked' : ''} aria-label="Aktif"></td></tr>`).join('')}</tbody></table></div>
    <input type="file" id="imgPick" accept="image/*" hidden>
    <p class="small muted" style="margin:0">Tukar gambar: ambil foto kuih atau pilih dari galeri. Gambar disimpan dalam peranti ini dan masuk dalam backup.</p>
    <button class="btn sm" id="stAdd">+ Tambah kuih</button>
    <label class="f">Tukar PIN owner <span class="h">Kosongkan jika tak mahu tukar.</span><input class="i" id="stPin" type="password" inputmode="numeric" maxlength="8"></label>
    <details><summary class="small">Zon bahaya</summary><div class="note bad" style="margin-top:8px">Padam semua data jualan, order, stok dan tutup kedai dalam peranti ini. Buat backup dulu.
      <div class="row" style="margin-top:8px"><input class="i grow" id="wipeTxt" placeholder="Taip PADAM"><button class="btn bad" id="wipe">Padam semua</button></div></div></details>
    </div><div class="mf"><button class="btn" data-a="close">Batal</button><button class="btn pri" id="stSave">Simpan tetapan</button></div>`, { wide: true, lock: true });
  let imgFor = null;
  $('.sheet').addEventListener('click', e => { const b = e.target.closest('[data-img]'); if (b) { imgFor = +b.dataset.img; $('#imgPick').click(); } });
  $('#imgPick').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f || !imgFor) return;
    try {
      const p = prod(imgFor); p.img = await squareJpeg(f, 240); p.noImg = false;
      await saveSettings(); await audit('gambar-kuih', `${p.id} ${p.name}`);
      $('#ic' + p.id).firstElementChild.outerHTML = thumb(p); toast('Gambar ditukar');
    } catch (err) { toast('Gambar tidak dapat dibaca'); }
  };
  $('#stAdd').onclick = async () => {
    const name = prompt('Nama kuih baru'); if (!name) return;
    const ser = (prompt('Siri: K (Krim), M (Marun) atau P (Premium)', 'M') || '').toUpperCase(); if (!SERIES[ser]) return toast('Siri tidak sah');
    const id = Math.max(...s.products.map(p => p.id)) + 1; const like = s.products.find(p => p.series === ser);
    s.products.push({ id, name: name.trim(), series: ser, price: like ? like.price : 3000, active: true });
    await saveSettings(); await audit('tambah-kuih', `${id} ${name}`); settingsModal();
  };
  const applyPrinter = () => { s.printMethod = $('#stPm').value; s.printWidth = +$('#stPwid').value; s.autoPrint = $('#stAuto').checked; };
  $('#stBt').onclick = async () => {
    try { await btConnect(true); $('#stBtName').textContent = bt.dev.name || 'Printer'; $('#stPm').value = 'bt'; toast('Printer disambung'); }
    catch (e) { if (!e || e.name !== 'NotFoundError') toast((e && e.message) || 'Gagal sambung', 4500); }
  };
  $('#stTest').onclick = () => { applyPrinter(); const W = PW(); printDoc([['KUIH RAYA IBU', 'h'], ['Cetak ujian', 'c'], ['-'.repeat(W)], [lrW('Kiri', 'Kanan')], ['1234567890'.repeat(5).slice(0, W)], ['Tebal', 'b'], [fdt(Date.now()), 'c']]); };
  $('#wipe').onclick = async () => {
    if ($('#wipeTxt').value.trim() !== 'PADAM') return toast('Taip PADAM untuk sahkan');
    for (const st of ['sales', 'orders', 'moves', 'closings', 'expenses']) { S[st] = []; await Store.replaceAll(st, []); }
    S.counters = {}; await saveKv('counters', {}); await audit('padam-semua', ''); closeModal(); toast('Semua data dipadam'); render(); refreshBadges();
  };
  $('#stSave').onclick = async () => {
    const staffList = $('#stStaff').value.split('\n').map(x => x.trim()).filter(Boolean);
    if (!staffList.length) return toast('Sekurang-kurangnya seorang pekerja');
    const changes = [];
    for (const p of s.products) {
      const nm = $(`[data-pn="${p.id}"]`).value.trim(), pr = toSen($(`[data-pp="${p.id}"]`).value), ac = $(`[data-pa="${p.id}"]`).checked;
      if (pr !== p.price) changes.push(`${p.id} harga ${rm(p.price)}→${rm(pr)}`);
      if (nm && nm !== p.name) changes.push(`${p.id} nama→${nm}`);
      if (ac !== p.active) changes.push(`${p.id} ${ac ? 'aktif' : 'tidak aktif'}`);
      Object.assign(p, { name: nm || p.name, price: pr > 0 ? pr : p.price, active: ac });
    }
    document.querySelectorAll('[data-tier]').forEach(i => {
      const t = i.dataset.tier, f = i.dataset.f, v = f.startsWith('min') ? int(i.value) : toSen(i.value);
      if (v > 0 && v !== s.tiers[t][f]) { changes.push(`${t} ${f} ${f.startsWith('min') ? s.tiers[t][f] + '→' + v : rm(s.tiers[t][f]) + '→' + rm(v)}`); s.tiers[t][f] = v; }
    });
    const cb = { c3: toSen($('#cc3').value), c4: toSen($('#cc4').value), c7: toSen($('#cc7').value), p2: toSen($('#cp2').value) };
    for (const k in cb) if (cb[k] > 0 && cb[k] !== s.combos[k]) { changes.push(`${k} ${rm(s.combos[k])}→${rm(cb[k])}`); s.combos[k] = cb[k]; }
    applyPrinter();
    Object.assign(s, { staff: staffList, ownerWa: $('#stOwner').value.trim(), shopWa: $('#stShop').value.trim(), float: toSen($('#stFloat').value), lowStock: int($('#stLow').value) });
    const pin = $('#stPin').value.trim();
    if (pin) { if (!/^\d{4,8}$/.test(pin)) return toast('PIN mesti 4 hingga 8 digit'); s.pinHash = await hashPin(pin); changes.push('PIN ditukar'); }
    await saveSettings(); await audit('tetapan', changes.join('; ') || 'disimpan');
    closeModal(); initStaff(); toast('Tetapan disimpan'); render();
  };
}
function auditModal() {
  openModal(`${mhead('Log audit')}<p class="small muted">Rekod tindakan sensitif: batal, edit order, laras stok, tetapan, tutup kedai.</p>
    <div class="list">${S.audit.slice().reverse().slice(0, 200).map(a => `<div class="item"><div class="hd"><b>${esc(a.act)}</b><span class="grow"></span><span class="small muted">${fdt(a.ts)} · ${esc(a.staff)}</span></div><div class="small">${esc(a.detail)}</div></div>`).join('') || '<p class="empty">Kosong.</p>'}</div>`, { wide: true });
}
function setupModal() {
  openModal(`<div class="mh"><h3>Selamat datang</h3></div>
    <p>Tetapan pertama untuk POS Kuih Raya Ibu. Semua data disimpan dalam peranti ini sahaja.</p>
    <div class="stack"><label class="f">Nama pekerja<input class="i" id="suStaff" placeholder="cth. Aina" autofocus></label>
    <div class="grid2"><label class="f">PIN owner (4–8 digit)<input class="i" id="suPin" type="password" inputmode="numeric" maxlength="8"></label>
    <label class="f">Ulang PIN<input class="i" id="suPin2" type="password" inputmode="numeric" maxlength="8"></label></div>
    <p class="small muted" style="margin:0">PIN hanya untuk owner: tukar harga, laras stok, pulih backup, sahkan tutup kedai. Jangan beri kepada pekerja.</p>
    <label class="f">No. WhatsApp owner (untuk laporan malam)<input class="i" id="suOwner" inputmode="tel" placeholder="cth. 016-956 6768"></label>
    <label class="f">Float harian (RM)<input class="i" id="suFloat" inputmode="decimal" value="100"></label></div>
    <div class="mf"><button class="btn pri" id="suOk">Mula guna</button></div>`, { lock: true });
  $('#suOk').onclick = async () => {
    const st = $('#suStaff').value.trim(), p1 = $('#suPin').value.trim(), p2 = $('#suPin2').value.trim();
    if (!st) return toast('Masukkan nama pekerja');
    if (!/^\d{4,8}$/.test(p1)) return toast('PIN mesti 4 hingga 8 digit');
    if (p1 !== p2) return toast('PIN tidak sama');
    Object.assign(S.settings, { staff: [st], pinHash: await hashPin(p1), ownerWa: $('#suOwner').value.trim(), float: toSen($('#suFloat').value), setupDone: true });
    await saveSettings(); localStorage.setItem(LS + 'staff', st); await audit('setup', st);
    modalClose = null; closeModal(); initStaff(); render();
  };
}

/* ---------- 14. Navigasi & peristiwa ---------- */
const VIEWS = { jual: viewJual, order: viewOrder, stok: viewStok, tutup: viewTutup, lagi: viewLagi };
function render() {
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === ui.tab));
  VIEWS[ui.tab](); if (ui.tab !== 'jual') { $('#paybar').hidden = true; $('#main').classList.remove('has-paybar'); }
  refreshBadges();
}
function refreshBadges() {
  const n = openOrders().length, dot = $('#ordDot'); dot.hidden = !n; dot.textContent = n;
  const lb = S.settings.lastBackup, hasToday = S.sales.some(s => s.day === today()) || S.orders.some(o => o.day === today());
  $('#bk').hidden = !(hasToday && (!lb || dkey(lb) !== today()));
}
function initStaff() {
  const sel = $('#staffSel'), list = S.settings.staff.length ? S.settings.staff : ['Pekerja'];
  if (!list.includes(staff())) localStorage.setItem(LS + 'staff', list[0]);
  sel.innerHTML = list.map(n => `<option${n === staff() ? ' selected' : ''}>${esc(n)}</option>`).join('');
}

document.addEventListener('click', async e => {
  const t = e.target.closest('[data-tab],[data-a]'); if (!t) return;
  if (t.dataset.tab) { ui.tab = t.dataset.tab; window.scrollTo(0, 0); render(); return; }
  const a = t.dataset.a, id = t.dataset.id;
  switch (a) {
    case 'close': closeModal(); break;
    case 'series': ui.series = t.dataset.v; viewJual(); break;
    case 'add': ui.cart[id] = (ui.cart[id] || 0) + 1; renderCart(); renderProds(); break;
    case 'dec': ui.cart[id] = Math.max(0, (ui.cart[id] || 0) - 1); if (!ui.cart[id]) delete ui.cart[id]; renderCart(); renderProds(); break;
    case 'cart-clear': if (await confirmBox('Kosongkan troli?', 'Semua kuih dalam troli akan dibuang.', 'Kosongkan')) { ui.cart = {}; renderCart(); renderProds(); } break;
    case 'cart-view': $('#cartBox').scrollIntoView({ behavior: 'smooth' }); break;
    case 'pay': payModal(); break;
    case 'sale-view': saleView(id); break;
    case 'ofilter': ui.ofilter = t.dataset.v; viewOrder(); break;
    case 'order-new': orderForm(); break;
    case 'order-edit': orderForm(S.orders.find(o => o.id === id)); break;
    case 'order-pack': packOrder(id); break;
    case 'order-pay': payOrder(id); break;
    case 'order-done': doneOrder(id); break;
    case 'order-cancel': cancelOrder(id); break;
    case 'order-slip': orderSlip(id); break;
    case 'stock-in': qtyListModal('Stok masuk', 'Masukkan bilangan bekas yang masuk ke kedai.', 'Simpan stok masuk',
      async (v, note) => { for (const [p, q] of Object.entries(v)) if (q > 0) await move(p, q, 'masuk', '', note); toast('Stok masuk direkod'); }, { notePh: 'cth. hantaran pagi' }); break;
    case 'stock-out': qtyListModal('Rosak / sampel', 'Bekas yang rosak, pecah atau dibuka untuk rasa.', 'Simpan',
      async (v, note, type) => { for (const [p, q] of Object.entries(v)) if (q > 0) await move(p, -q, type, '', note); await audit(type, Object.entries(v).map(([p, q]) => `${p}×${q}`).join(', ') + (note ? ' · ' + note : '')); toast('Direkod'); }, { type: true, notePh: 'cth. jatuh masa susun' }); break;
    case 'stock-adj': if (await askPin('Laras stok ikut kiraan fizikal.')) qtyListModal('Laras kiraan stok', 'Masukkan kiraan fizikal sebenar. Sistem akan laras beza.', 'Laras stok',
      async (v, note) => { const st = stockMap(); const ch = []; for (const [p, q] of Object.entries(v)) { const d = q - st[p]; if (d) { await move(p, d, 'laras', '', note); ch.push(`${p} ${d > 0 ? '+' : ''}${d}`); } } await audit('laras-stok', ch.join(', ') || 'tiada beza'); toast('Stok dilaras'); }, { placeholder: 'kiraan' }); break;
    case 'exp-add': {
      const desc = $('#eDesc').value.trim(), amt = toSen($('#eAmt').value);
      if (!desc || amt <= 0) return toast('Isi untuk apa dan jumlah');
      const ts = Date.now(); await add('expenses', { id: uid(), ts, day: dkey(ts), staff: staff(), amount: amt, desc, status: 'ok' }); viewTutup(); break;
    }
    case 'exp-del': { const x = S.expenses.find(e => e.id === id); if (x && await confirmBox('Padam belanja?', `${esc(x.desc)} ${rm(x.amount)}`, 'Padam', true)) { x.status = 'batal'; await add('expenses', x); await audit('padam-belanja', `${x.desc} ${rm(x.amount)}`); viewTutup(); } break; }
    case 'close-save': saveClosing(); break;
    case 'close-wa': sendClosingWa(); break;
    case 'close-print': { const c = closingOf(today()); if (c) printDoc(closingDoc(c)); break; }
    case 'close-verify': verifyClosing(); break;
    case 'report': ui.report = t.dataset.v; viewLagi(); break;
    case 'csv-sales': exportSales(); break;
    case 'csv-orders': exportOrders(); break;
    case 'backup': backup(); break;
    case 'restore': if (await askPin('Pulih data dari fail backup.')) $('#restoreFile').click(); break;
    case 'settings': if (await askPin('Buka tetapan.')) settingsModal(); break;
    case 'audit': if (await askPin('Lihat log audit.')) auditModal(); break;
  }
});
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'q') { ui.q = t.value; renderProds(); }
  else if (t.id === 'oq') { ui.oq = t.value; renderOrders(); }
  else if (t.id === 'sq') { ui.stockQ = t.value; document.querySelectorAll('tr[data-p]').forEach(r => { r.hidden = !matchQ(prod(r.dataset.p), t.value); }); }
  else if (t.dataset.den) { const d = t.dataset.den; ui.denoms[d] = t.value; $('#da' + d).textContent = t.value ? rm(d * int(t.value)) : ''; updateCash(); }
  else if (t.dataset.in === 'float') { ui.floatIn = toSen(t.value); updateCash(); }
  else if (t.dataset.cnt) {
    ui.count[t.dataset.cnt] = t.value; const st = stockMap(), el = $('#df' + t.dataset.cnt);
    const df = t.value === '' ? null : int(t.value) - st[t.dataset.cnt];
    el.className = 'n ' + (df === null ? '' : df === 0 ? 'diff0' : 'diffx'); el.textContent = df === null ? '' : (df > 0 ? '+' : '') + df;
  }
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.in === 'useCombo') { ui.useCombo = t.checked; renderCart(); }
  else if (t.dataset.in === 'doCount') { ui.doCount = t.checked; viewTutup(); }
  else if (t.id === 'staffSel') { localStorage.setItem(LS + 'staff', t.value); toast(`Pekerja bertugas: ${t.value}`); }
  else if (t.id === 'restoreFile' && t.files[0]) { restoreFile(t.files[0]); t.value = ''; }
});
window.addEventListener('beforeunload', e => { if (Object.keys(ui.cart).length) { e.preventDefault(); e.returnValue = ''; } });

/* ---------- 15. Mula ---------- */
(async function init() {
  await Store.open(); await loadAll();
  initStaff(); render();
  if (!S.settings.setupDone) setupModal();
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
