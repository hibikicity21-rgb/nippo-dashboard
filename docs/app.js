'use strict';
const $ = (s) => document.querySelector(s);
const KEY = 'nippo-pw';
const WD = ['日', '月', '火', '水', '木', '金', '土'];
const METRICS = [
  { key: 'sales', label: '売上（税込）', unit: '円' },
  { key: 'guests', label: '客数', unit: '人' },
  { key: 'groups', label: '組数', unit: '組' },
  { key: 'avg', label: '客単価', unit: '円' },
  { key: 'walkin', label: 'ウォークイン客数', short: 'ウォークイン', unit: '人' },
];
// フード出数ランキングから除外する商品（自動で付くもの）
const FOOD_EXCLUDE = ['お通し'];
const fmt = (n) => Math.round(n).toLocaleString('ja-JP');

let DB = null; // { days: { 'YYYY-MM-DD': {sales, guests, groups} }, updatedAt, shopName }
let dates = [];
let state = { day: null, metric: 'sales' };

// ---------- 復号 ----------
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function decrypt(box, password) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: unb64(box.salt), iterations: box.iter, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv) }, key, unb64(box.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}

async function open(password) {
  const res = await fetch('data.enc.json?t=' + Date.now(), { cache: 'no-store' });
  if (!res.ok) throw new Error('まだデータがありません（初回の取得が完了するまでお待ちください）');
  const box = await res.json();
  try { return await decrypt(box, password); }
  catch { throw new Error('パスワードが違います'); }
}

async function unlock(password, remember) {
  $('#gateMsg').textContent = '読み込み中…';
  try {
    DB = await open(password);
    if (remember) localStorage.setItem(KEY, password);
    $('#gate').hidden = true;
    $('#app').hidden = false;
    start();
  } catch (e) {
    localStorage.removeItem(KEY);
    $('#gate').hidden = false;
    $('#gateMsg').textContent = e.message;
  }
}

$('#gateForm').addEventListener('submit', (e) => {
  e.preventDefault();
  unlock($('#pw').value, $('#remember').checked);
});
$('#logout').addEventListener('click', () => { localStorage.removeItem(KEY); location.reload(); });

// ---------- 集計ヘルパ ----------
const get = (d) => {
  const r = DB.days[d];
  return r && { ...r, walkin: DB.walkin?.[d]?.guests ?? 0 };
};
const withAvg = (r) => r && { ...r, avg: r.guests ? r.sales / r.guests : 0 };
function sum(list) {
  const t = list.reduce((a, d) => {
    const r = get(d);
    if (r) { a.sales += r.sales; a.guests += r.guests; a.groups += r.groups; a.walkin += r.walkin; if (r.sales > 0) a.open++; }
    return a;
  }, { sales: 0, guests: 0, groups: 0, walkin: 0, open: 0 });
  return withAvg(t);
}
const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const wd = (s) => new Date(s + 'T00:00:00Z').getUTCDay();
const md = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
const dayLabel = (s) => `${+s.slice(0, 4)}年${+s.slice(5, 7)}月${+s.slice(8, 10)}日（${WD[wd(s)]}）`;
function prevMonthSameDay(s) {
  const y = +s.slice(0, 4), m = +s.slice(5, 7), d = +s.slice(8, 10);
  const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1;
  const last = new Date(Date.UTC(py, pm, 0)).getUTCDate();
  return `${py}-${String(pm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
const range = (a, b) => dates.filter((d) => d >= a && d <= b);

function delta(cur, prev, label) {
  if (prev == null) return `<div class="delta">${label}：データなし</div>`;
  if (prev === 0) return `<div class="delta">${label}：—</div>`;
  const p = (cur / prev - 1) * 100;
  const cls = p >= 0 ? 'up' : 'down';
  const sign = p >= 0 ? '▲' : '▼';
  return `<div class="delta">${label} <span class="${cls}">${sign}${Math.abs(p).toFixed(1)}%</span>（${fmt(prev)}）</div>`;
}

function tiles(el, cur, prev, label) {
  el.innerHTML = METRICS.map((m) => `
    <div class="tile">
      <div class="label">${m.label}</div>
      <div class="value">${cur ? fmt(cur[m.key]) : '—'}<small>${m.unit}</small></div>
      ${cur ? delta(cur[m.key], prev && prev[m.key], label) : ''}
      ${cur && m.key === 'walkin' && cur.guests ? `<div class="delta">客数の ${(cur.walkin / cur.guests * 100).toFixed(1)}%</div>` : ''}
    </div>`).join('');
}

// ---------- 描画 ----------
function render() {
  const day = state.day;
  const ym = day.slice(0, 7);
  $('#day').value = day;

  // 当日
  $('#dayTitle').textContent = dayLabel(day);
  const lw = addDays(day, -7);
  tiles($('#dayTiles'), withAvg(get(day)), withAvg(get(lw)), '前週同曜日比');

  // 月累計
  const mStart = ym + '-01';
  const cur = sum(range(mStart, day));
  const pEnd = prevMonthSameDay(day);
  const pDates = range(pEnd.slice(0, 7) + '-01', pEnd);
  const prev = pDates.length ? sum(pDates) : null;
  $('#monthTitle').textContent = `${+ym.slice(5)}月 累計（${md(mStart)}〜${md(day)}・営業${cur.open}日）`;
  tiles($('#monthTiles'), cur, prev, '前月同期間比');

  // フード出数ランキング
  $('#foodDayTitle').textContent = `${md(day)}（${WD[wd(day)]}）`;
  ranking($('#foodDay'), [day]);
  $('#foodMonthTitle').textContent = `${+ym.slice(5)}月（${md(mStart)}〜${md(day)}）`;
  ranking($('#foodMonth'), range(mStart, day));

  renderChart(day);
  renderTable(ym);
}

function ranking(el, list) {
  const tot = {};
  for (const d of list) {
    for (const [name, n] of Object.entries(DB.food?.[d] || {})) {
      if (n > 0 && !FOOD_EXCLUDE.includes(name)) tot[name] = (tot[name] || 0) + n;
    }
  }
  const arr = Object.entries(tot).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ja'));
  if (!arr.length) { el.innerHTML = '<p class="empty">データなし</p>'; return; }
  const top = arr.slice(0, 3);
  const worst = arr.slice(Math.max(3, arr.length - 3)).reverse();
  const li = ([name, n], i) => `<li><span class="rk">${i + 1}</span><span class="nm">${esc(name)}</span><span class="ct">${fmt(n)}</span></li>`;
  let note = '';
  if (worst.length) {
    const min = worst[0][1];
    const same = arr.filter(([, n]) => n === min).length - worst.filter(([, n]) => n === min).length;
    if (same > 0) note = `<p class="note">ほかに出数${fmt(min)}の商品が${same}品</p>`;
  }
  el.innerHTML = `
    <div class="rank"><h3>トップ3</h3><ol>${top.map(li).join('')}</ol></div>
    <div class="rank"><h3>ワースト3</h3>${worst.length ? `<ol>${worst.map(li).join('')}</ol>${note}` : '<p class="empty">—</p>'}</div>`;
}
const esc = (t) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function renderChart(day) {
  const m = METRICS.find((x) => x.key === state.metric);
  const from = addDays(day, -30);
  $('#chartTitle').textContent = `日別${m.label}（${md(from)}〜${md(day)}）`;
  const ds = range(from, day);
  const vals = ds.map((d) => withAvg(get(d))[m.key]);
  const svg = $('#chart');
  const W = svg.clientWidth || 800, H = 260, L = 56, R = 8, T = 12, B = 26;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('aria-label', `日別${m.label}`);
  const max = Math.max(1, ...vals);
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const bw = (W - L - R) / Math.max(ds.length, 1);
  let out = '';
  for (let v = 0; v <= top; v += step) {
    out += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/>`;
    out += `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${short(v, m)}</text>`;
  }
  ds.forEach((d, i) => {
    const x = L + i * bw, w = Math.max(1, bw - 2), v = vals[i];
    const h = Math.max(0, y(0) - y(v));
    const r = Math.min(4, w / 2, h);
    const yy = y(v);
    const path = h > 0
      ? `M${x + 1},${y(0)} V${yy + r} Q${x + 1},${yy} ${x + 1 + r},${yy} H${x + 1 + w - r} Q${x + 1 + w},${yy} ${x + 1 + w},${yy + r} V${y(0)} Z`
      : '';
    out += `<rect class="hit" data-i="${i}" x="${x}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent"/>`;
    out += `<path class="bar${d === state.day ? ' sel' : ''}" d="${path}"/>`;
    const dn = +d.slice(8);
    if (i === 0 || dn === 1 || (dn % 5 === 0 && dn < 30)) {
      out += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${i === 0 || dn === 1 ? md(d) : dn}</text>`;
    }
  });
  svg.innerHTML = out;

  const tip = $('#tip');
  svg.querySelectorAll('.hit').forEach((el) => {
    const i = +el.dataset.i;
    el.addEventListener('mouseenter', () => {
      const d = ds[i];
      tip.innerHTML = `${md(d)}（${WD[wd(d)]}）<b>${fmt(vals[i])}${m.unit}</b>`;
      const bx = (L + i * bw + bw / 2) / W * svg.clientWidth;
      tip.style.left = Math.min(Math.max(bx, 60), svg.clientWidth - 60) + 'px';
      tip.style.top = (y(vals[i]) / H * svg.clientHeight - 6) + 'px';
      tip.hidden = false;
    });
    el.addEventListener('mouseleave', () => { tip.hidden = true; });
    el.addEventListener('click', () => { state.day = ds[i]; render(); });
  });
}
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
  const n = raw / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
function short(v, m) {
  if (m.unit === '円' && v >= 10000) return (v / 10000).toLocaleString('ja-JP') + '万';
  return fmt(v);
}

function renderTable(ym) {
  const ds = dates.filter((d) => d.startsWith(ym));
  const tb = $('#table tbody');
  tb.innerHTML = ds.map((d) => {
    const r = withAvg(get(d));
    const w = wd(d);
    const cls = w === 0 ? 'sun' : w === 6 ? 'sat' : '';
    const closed = r.sales === 0 ? ' class="closed"' : '';
    return `<tr data-d="${d}" class="${d === state.day ? 'sel' : ''}">
      <td><span class="${cls}">${md(d)}（${WD[w]}）</span></td>
      <td${closed}>${r.sales ? fmt(r.sales) + '円' : '休業'}</td>
      <td${closed}>${fmt(r.guests)}</td><td${closed}>${fmt(r.groups)}</td>
      <td${closed}>${r.guests ? fmt(r.avg) + '円' : '—'}</td>
      <td${closed}>${fmt(r.walkin)}</td></tr>`;
  }).join('');
  const t = sum(ds);
  $('#table tfoot').innerHTML = `<tr><td>月合計</td><td>${fmt(t.sales)}円</td><td>${fmt(t.guests)}</td><td>${fmt(t.groups)}</td><td>${t.guests ? fmt(t.avg) + '円' : '—'}</td><td>${fmt(t.walkin)}</td></tr>`;
  tb.querySelectorAll('tr').forEach((tr) => tr.addEventListener('click', () => { state.day = tr.dataset.d; render(); }));
}

function start() {
  dates = Object.keys(DB.days).sort();
  if (!dates.length) { $('#dayTitle').textContent = 'データがありません'; return; }
  $('#shop').textContent = `${DB.shopName || ''} 日報`;
  const u = new Date(DB.updatedAt);
  $('#updated').textContent = `最終更新：${u.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
  $('#day').min = dates[0];
  $('#day').max = dates[dates.length - 1];
  state.day = dates[dates.length - 1];
  $('#metricSeg').innerHTML = METRICS.map((m) =>
    `<button type="button" role="tab" data-k="${m.key}" aria-selected="${m.key === state.metric}">${m.short || m.label.replace('（税込）', '')}</button>`).join('');
  $('#metricSeg').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    state.metric = b.dataset.k;
    $('#metricSeg').querySelectorAll('button').forEach((x) => x.setAttribute('aria-selected', x === b));
    render();
  }));
  $('#day').addEventListener('change', (e) => { if (DB.days[e.target.value]) { state.day = e.target.value; render(); } });
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(render, 150); });
  render();
}

const saved = localStorage.getItem(KEY);
if (saved) unlock(saved, true);
