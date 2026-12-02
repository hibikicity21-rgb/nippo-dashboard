// e-pos から日別データを取得し、暗号化して docs/data.enc.json に保存する
import { readFile, writeFile } from 'node:fs/promises';
import { login, fetchRange, openPos, fetchFood, fetchWalkin } from './epos.mjs';
import { encrypt, decrypt } from './crypto.mjs';

const OUT = new URL('../docs/data.enc.json', import.meta.url);
const { EPOS_ID, EPOS_PASSWORD, EPOS_PERMISSION = '1', DASHBOARD_PASSWORD, BACKFILL_MONTHS = '24', REFETCH_DAYS = '45', DETAIL_REFETCH_DAYS = '7' } =
  process.env;

for (const [k, v] of Object.entries({ EPOS_ID, EPOS_PASSWORD, DASHBOARD_PASSWORD })) {
  if (!v) throw new Error(`環境変数 ${k} が設定されていません`);
}

const DAY = 86400000;
const ymd = (d) => d.toISOString().slice(0, 10);
const jstToday = () => ymd(new Date(Date.now() + 9 * 3600000)); // 営業日の日付（JST）
const addDays = (s, n) => ymd(new Date(Date.parse(s) + n * DAY));

let store = { days: {} };
try {
  store = await decrypt(JSON.parse(await readFile(OUT, 'utf8')), DASHBOARD_PASSWORD);
} catch (e) {
  if (e.code !== 'ENOENT') throw new Error('既存データを復号できません（DASHBOARD_PASSWORD を変えた場合は docs/data.enc.json を削除してください）');
}

const today = jstToday();
const end = addDays(today, -1); // 前日まで（当日は営業中のため対象外）
const isFirst = Object.keys(store.days).length === 0;
const start = isFirst
  ? addDays(end, -Math.round(Number(BACKFILL_MONTHS) * 30.4))
  : addDays(end, -Number(REFETCH_DAYS));

const session = await login(EPOS_ID, EPOS_PASSWORD, EPOS_PERMISSION);
let count = 0;
for (let s = start; s <= end; s = addDays(s, 85)) {
  const e = addDays(s, 84) < end ? addDays(s, 84) : end; // e-pos は1回3か月以内
  for (const row of await fetchRange(session, s, e)) {
    if (!row.date || row.date > end) continue;
    store.days[row.date] = { sales: row.sales, guests: row.guests, groups: row.groups };
    count++;
  }
  console.log(`取得: ${s} 〜 ${e}`);
}

// 先頭の「データなし」期間（導入前）は保存しない
const sorted = Object.keys(store.days).sort();
const firstReal = sorted.find((d) => store.days[d].sales > 0);
store.days = Object.fromEntries(sorted.filter((d) => firstReal && d >= firstReal).map((d) => [d, store.days[d]]));

// ---------- フード出数・ウォークイン（日別） ----------
// 直近 DETAIL_REFETCH_DAYS 日分と、まだ取得していない営業日を取得する
store.food ??= {};
store.walkin ??= {};
const recent = addDays(end, -Number(DETAIL_REFETCH_DAYS));
const targets = Object.keys(store.days).filter(
  (d) => store.days[d].sales > 0 && (d > recent || !store.food[d] || !store.walkin[d])
);
if (targets.length) {
  await openPos(session);
  let done = 0;
  const queue = [...targets];
  const worker = async () => {
    for (let d; (d = queue.shift()); ) {
      store.food[d] = await fetchFood(session, d);
      store.walkin[d] = await fetchWalkin(session, d);
      if (++done % 50 === 0) console.log(`詳細取得: ${done}/${targets.length}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  console.log(`詳細取得: ${targets.length} 日分（フード出数・ウォークイン）`);
}
for (const k of ['food', 'walkin']) {
  store[k] = Object.fromEntries(Object.entries(store[k]).filter(([d]) => store.days[d]));
}

store.updatedAt = new Date().toISOString();
store.shopName = '新宿ヤオシン';

await writeFile(OUT, JSON.stringify(await encrypt(store, DASHBOARD_PASSWORD)));
console.log(`完了: ${count} 日分を取得、保存 ${Object.keys(store.days).length} 日分（${start} 〜 ${end}）`);
