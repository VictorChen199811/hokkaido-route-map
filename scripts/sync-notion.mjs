// 從 Notion「行程安排」資料庫抓行程，輸出 data/itinerary.json
// 需要環境變數 NOTION_TOKEN（Notion integration 的 secret，且該 integration 要被加入行程頁面）
// 用法：NOTION_TOKEN=xxx node scripts/sync-notion.mjs

import { writeFile, readFile } from 'node:fs/promises';

const TOKEN = process.env.NOTION_TOKEN;
const DATA_SOURCE_ID = process.env.NOTION_DATA_SOURCE_ID || '4200a192-0789-8164-901e-000b7c7dca7f';
const OUT = new URL('../data/itinerary.json', import.meta.url);

if (!TOKEN) {
  console.error('缺少 NOTION_TOKEN');
  process.exit(1);
}

async function queryAll() {
  const rows = [];
  let cursor;
  do {
    const res = await fetch(`https://api.notion.com/v1/data_sources/${DATA_SOURCE_ID}/query`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'Notion-Version': '2025-09-03',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) }),
    });
    if (!res.ok) {
      throw new Error(`Notion API ${res.status}: ${await res.text()}`);
    }
    const json = await res.json();
    rows.push(...json.results);
    cursor = json.has_more ? json.next_cursor : undefined;
  } while (cursor);
  return rows;
}

const text = (p) => (p?.title ?? p?.rich_text ?? []).map((t) => t.plain_text).join('').trim();
const select = (p) => p?.select?.name ?? null;
const num = (p) => (typeof p?.number === 'number' ? p.number : null);

function toItem(page) {
  const p = page.properties;
  const date = p['開始日期']?.date;
  const item = {
    name: text(p['地點']),
    day: select(p['第幾天']),
    category: select(p['類別']),
    start: date?.start ?? null,
    allDay: date?.start ? !date.start.includes('T') : true,
    description: text(p['描述']) || null,
    jpy: num(p['日圓']),
    twd: num(p['台幣']),
  };
  // 選填：Notion 有「緯度」「經度」欄位時直接用
  const lat = num(p['緯度']);
  const lng = num(p['經度']);
  if (lat !== null && lng !== null) Object.assign(item, { lat, lng });
  return item;
}

// 沒有時間的項目（例如整天的住宿）排在當天最後
// 有時間的照 Notion 填的時刻排（不換算時區，和網頁顯示一致）
function sortKey(item) {
  if (!item.start) return '9';
  if (item.allDay) return `${item.start}T99`;
  return item.start.slice(0, 16);
}

const pages = await queryAll();
const items = pages.filter((pg) => !pg.in_trash && !pg.archived).map(toItem).filter((i) => i.name && i.day);

const byDay = new Map();
for (const item of items) {
  if (!byDay.has(item.day)) byDay.set(item.day, []);
  byDay.get(item.day).push(item);
}

const days = [...byDay.keys()]
  .sort() // 標籤以 MM/DD 開頭，字串排序即為日期順序
  .map((label) => ({
    label,
    items: byDay.get(label).sort((a, b) => sortKey(a).localeCompare(sortKey(b))).map(({ day, ...rest }) => rest),
  }));

const output = { days };

// 內容沒變就不改檔，避免 Actions 每小時產生空 commit
let previous = null;
try {
  previous = JSON.parse(await readFile(OUT, 'utf8'));
} catch {}
if (previous && JSON.stringify(previous.days) === JSON.stringify(days)) {
  console.log('行程沒有變更');
} else {
  output.updatedAt = new Date().toISOString();
  await writeFile(OUT, JSON.stringify(output, null, 2) + '\n');
  console.log(`已更新 ${days.length} 天、${items.length} 個項目`);
}
