// e-pos 管理画面から日別の売上データを取得する
const BASE = 'https://yaoshin.v4.e-pos.link/admin_system';

export async function login(id, password, permission = '1') {
  // Cookie は名前とパスごとに保持（admin_system と pos_system で別セッションのため）
  const jar = new Map();
  const store = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair, ...attrs] = c.split(';');
      const i = pair.indexOf('=');
      const path = (attrs.map((a) => a.trim()).find((a) => /^path=/i.test(a)) || 'path=/').slice(5) || '/';
      jar.set(`${pair.slice(0, i).trim()}|${path}`, { name: pair.slice(0, i).trim(), value: pair.slice(i + 1).trim(), path });
    }
  };
  const cookie = (url) => {
    const p = new URL(url).pathname;
    return [...jar.values()]
      .filter((c) => p.startsWith(c.path))
      .sort((a, b) => b.path.length - a.path.length)
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  };
  const get = async (url) => {
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(url, { headers: { cookie: cookie(url) }, redirect: 'manual' });
      store(res);
      const loc = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url).href; continue; }
      return res;
    }
    throw new Error('リダイレクトが多すぎます');
  };

  store(await fetch(`${BASE}/login`, { redirect: 'manual' }));
  const body = new URLSearchParams({ permission, id, password, upflg: '1' });
  const res = await fetch(`${BASE}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie(`${BASE}/login`) },
    body,
    redirect: 'manual',
  });
  store(res);

  // ログイン確認
  const check = await get(`${BASE}/main`);
  const html = await check.text();
  if (check.status !== 200 || html.includes('name="password"')) {
    throw new Error('e-pos へのログインに失敗しました（ID・パスワード・権限を確認してください）');
  }
  return { get };
}

const toNum = (s) => Number(String(s).replace(/<[^>]*>/g, '').replace(/[^\d.-]/g, '')) || 0;
const cells = (rowHtml) =>
  [...rowHtml.matchAll(/<t[hd][^>]*>([\s\S]*?)(?=<\/?t[hdr][\s>]|<\/table)/g)].map((m) =>
    m[1].replace(/<[^>]*>/g, '').trim()
  );
const rows = (tableHtml) => [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/g)].map((m) => cells(m[1]));

export function parseDaily(html) {
  const header = html.match(/class="layout-table-header"[\s\S]*?(<table[\s\S]*?<\/table>)/);
  const dates = html.match(/class="layout-table-date"[\s\S]*?(<table[\s\S]*?<\/table>)/);
  const data = html.match(/id="listData"[^>]*>([\s\S]*?)<\/table>/);
  if (!header || !dates || !data) throw new Error('集計画面の形式が想定と違います（ログイン切れ、または画面変更の可能性）');

  const cols = rows(header[1])[0];
  const idx = (name) => {
    const i = cols.indexOf(name);
    if (i < 0) throw new Error(`列「${name}」が見つかりません`);
    return i;
  };
  const iSales = idx('純売上(税込)');
  const iGuests = idx('客数');
  const iGroups = idx('組数');

  const dateList = rows(dates[1]).map((r) => {
    const m = r[0].match(/(\d{4})年(\d{2})月(\d{2})日/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  });
  const dataRows = rows(data[1]);
  if (dateList.length !== dataRows.length) throw new Error('日付と行数が一致しません');

  return dateList.map((date, i) => ({
    date,
    sales: toNum(dataRows[i][iSales]),
    guests: toNum(dataRows[i][iGuests]),
    groups: toNum(dataRows[i][iGroups]),
  }));
}

export async function fetchRange(session, start, end) {
  const qs = new URLSearchParams({ menu: '6', nowYearMonthDay_start: start, nowYearMonthDay_last: end });
  const res = await session.get(`${BASE}/shopAggregateMonthSales?${qs}`);
  return parseDaily(await res.text());
}

// ---------- 店舗の集計・分析パネル（pos_system） ----------
const ORIGIN = 'https://yaoshin.v4.e-pos.link';

// 管理画面「各店集計」の店舗リンク（認証トークン付き）を開いて pos_system のセッションを得る
export async function openPos(session) {
  const html = await (await session.get(`${BASE}/aggregateShopList?menu=6`)).text();
  const m = html.match(/window\.open\('([^']*\?auth=[^']*refmode=6)'/);
  if (!m) throw new Error('各店集計の店舗リンクが見つかりません');
  const res = await session.get(m[1].replace(/^https?:\/\/[^/]+/, ORIGIN));
  if (res.status !== 200) throw new Error(`集計・分析パネルを開けません (${res.status})`);
  await res.text();
}

const posGet = async (session, page, params) => {
  const res = await session.get(`${ORIGIN}/pos_system/aggregate/${page}?${new URLSearchParams(params)}`);
  const html = await res.text();
  if (res.status !== 200 || html.includes('name="password"')) throw new Error(`${page} を取得できません`);
  return html;
};

// 商品別商品集計（部門=フード）: { 商品名: 出数 }（出数0は除外）
export async function fetchFood(session, date) {
  const html = await posGet(session, 'aggregateMenu', {
    nowYearMonthDay_start: date, nowYearMonthDay_last: date, weekday: '0,1,2,3,4,5,6',
    menuGroupType: '101', categoryMenuType: '', sortType: 'num', startTime: '', lastTime: '',
    taxType: '1', uidType: '1',
  });
  const data = html.match(/id="listData"[^>]*>([\s\S]*?)<\/table>/);
  if (!data) throw new Error('商品別商品集計の形式が想定と違います');
  const out = {};
  for (const r of rows(data[1])) {
    const name = (r[1] || '').replace(/\s+/g, ' ').trim();
    const n = toNum(r[3]);
    if (name && n > 0) out[name] = (out[name] || 0) + n;
  }
  return out;
}

// 来店動機別集計: ウォークインの { groups, guests }
export async function fetchWalkin(session, date) {
  const html = await posGet(session, 'aggregateMotive', {
    nowYearMonthDay_start: date, nowYearMonthDay_last: date, sortType: 'name', taxType: '1',
  });
  const all = rows(html);
  const head = all.find((r) => r.includes('来店動機') && r.includes('客人数'));
  if (!head) throw new Error('来店動機別集計の形式が想定と違います');
  const row = all.find((r) => r[0] === 'ウォークイン');
  if (!row) return { groups: 0, guests: 0 };
  return { groups: toNum(row[head.indexOf('組数')]), guests: toNum(row[head.indexOf('客人数')]) };
}
