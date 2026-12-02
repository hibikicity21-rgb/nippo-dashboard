// e-pos 管理画面から日別の売上データを取得する
const BASE = 'https://yaoshin.v4.e-pos.link/admin_system';

export async function login(id, password, permission = '1') {
  const jar = new Map();
  const store = (res) => {
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  };
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const get = async (url) => {
    const res = await fetch(url, { headers: { cookie: cookie() }, redirect: 'manual' });
    store(res);
    return res;
  };

  store(await fetch(`${BASE}/login`, { redirect: 'manual' }));
  const body = new URLSearchParams({ permission, id, password, upflg: '1' });
  const res = await fetch(`${BASE}/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: cookie() },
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
