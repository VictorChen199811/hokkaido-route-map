// 上班愛遲到 下班北海道｜每日路線
// 資料：data/itinerary.json（由 GitHub Actions 從 Notion 同步）＋ data/places.json（座標）

const DAY_COLORS = ['#2f6fb5', '#c0504d', '#3f8f5a', '#8e5cb5', '#d9822b', '#1f8a8a', '#b5476f', '#5b6b2f', '#4a5a7a'];
const TZ = 'Asia/Tokyo'; // 判斷「今天」用
// Notion 裡的時間是以台灣時區存的當地時刻（例如 11:30 午餐存成 11:30 +08:00），照 Notion 的樣子顯示
const DISPLAY_TZ = 'Asia/Taipei';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const gmapsPlace = ([lat, lng]) => `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
const gmapsDir = (from, to, mode = 'transit') =>
  `https://www.google.com/maps/dir/?api=1&origin=${from[0]},${from[1]}&destination=${to[0]},${to[1]}&travelmode=${mode}`;
const gmapsMulti = (pts) => `https://www.google.com/maps/dir/${pts.map((p) => `${p[0]},${p[1]}`).join('/')}`;

const sameSpot = (a, b) => a && b && Math.abs(a[0] - b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4;

function fmtTime(item) {
  if (!item.start || item.allDay) return '';
  return new Intl.DateTimeFormat('zh-TW', { timeZone: DISPLAY_TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(item.start));
}

function fmtPrice(item) {
  const parts = [];
  if (item.jpy != null) parts.push(`¥${item.jpy.toLocaleString()}`);
  if (item.twd != null) parts.push(`NT$${item.twd.toLocaleString()}`);
  return parts.join(' / ');
}

async function loadJSON(url) {
  const res = await fetch(`${url}?v=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.json();
}

// 把一天的項目整理成：地圖上的站點、路線線段、備案
function coordsOf(item, places) {
  if (item.lat != null) return [item.lat, item.lng];
  const p = places[item.name];
  return p?.lat != null ? [p.lat, p.lng] : null;
}

// 前一晚住的地方 = 之前幾天最後一個「🏡 住宿」
function lastLodging(days, dayIndex, places) {
  for (let d = dayIndex - 1; d >= 0; d--) {
    const items = days[d].items.filter((i) => i.category?.includes('住宿'));
    for (let k = items.length - 1; k >= 0; k--) {
      const pt = coordsOf(items[k], places);
      if (pt) return { point: pt, name: items[k].name };
    }
  }
  return null;
}

function buildDay(day, places, start) {
  const stops = [];      // 列表項目（含交通）
  const alts = [];
  const segments = [start ? [start.point] : []]; // 每段是連續可畫線的座標；搭飛機會斷開
  let pendingStart = null;
  let lastPoint = start?.point ?? null;
  let n = 0;

  const pushPoint = (pt) => {
    let seg = segments[segments.length - 1];
    if (pendingStart) {
      if (!sameSpot(pendingStart, pt)) seg.push(pendingStart);
      pendingStart = null;
    }
    if (!sameSpot(seg[seg.length - 1], pt)) seg.push(pt);
  };

  for (const item of day.items) {
    const place = item.lat != null ? { lat: item.lat, lng: item.lng } : places[item.name];
    const entry = { item, place, time: fmtTime(item), prev: lastPoint };

    if (/^備案/.test(item.name)) {
      if (place?.lat != null) entry.point = [place.lat, place.lng];
      alts.push(entry);
      continue;
    }

    if (place?.mode) {
      entry.kind = place.mode; // flight / transit / tour
      entry.from = place.from;
      entry.to = place.to;
      if (place.mode === 'flight') {
        const seg = segments[segments.length - 1];
        if (seg.length && !sameSpot(seg[seg.length - 1], place.from)) seg.push(place.from);
        segments.push([]);
        pendingStart = place.to;
      } else {
        pushPoint(place.from);
        pushPoint(place.to);
      }
      lastPoint = place.to;
    } else if (place?.lat != null) {
      entry.kind = 'place';
      entry.point = [place.lat, place.lng];
      entry.n = ++n;
      pushPoint(entry.point);
      lastPoint = entry.point;
    } else {
      entry.kind = 'unknown';
    }
    stops.push(entry);
  }

  return { stops, alts, segments: segments.filter((s) => s.length > 1 || (s.length === 1 && segments.length === 1)) };
}

const map = L.map('map', { zoomControl: true, attributionControl: true });
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(map);

let layer = L.layerGroup().addTo(map);
let markersByIndex = new Map();

function pin(label, color, cls = '') {
  return L.divIcon({
    className: '',
    html: `<div class="pin ${cls}" style="${cls === 'alt' ? '' : cls === 'end' ? `border-color:${color}` : `background:${color}`}">${label}</div>`,
    iconSize: cls === 'end' ? [14, 14] : [26, 26],
    iconAnchor: cls === 'end' ? [7, 7] : [13, 13],
    popupAnchor: [0, -12],
  });
}

function popupHtml(entry) {
  const { item } = entry;
  return `<b>${esc(item.name)}</b>${entry.time ? `<br>${entry.time}` : ''}${item.description ? `<br>${esc(item.description)}` : ''}`;
}

function linksHtml(entry) {
  const links = [];
  if (entry.kind === 'place' || (entry.point && entry.kind !== 'flight')) {
    links.push(`<a class="btn" href="${gmapsPlace(entry.point)}" target="_blank" rel="noopener">📍 地圖</a>`);
    if (entry.prev && !sameSpot(entry.prev, entry.point)) {
      links.push(`<a class="btn primary" href="${gmapsDir(entry.prev, entry.point)}" target="_blank" rel="noopener">🚃 怎麼去</a>`);
    }
  } else if (entry.kind === 'transit' || entry.kind === 'tour') {
    links.push(`<a class="btn primary" href="${gmapsDir(entry.from, entry.to)}" target="_blank" rel="noopener">🚃 查路線</a>`);
  }
  return links.length ? `<div class="links">${links.join('')}</div>` : '';
}

function stopHtml(entry, idx, isAlt = false) {
  const { item } = entry;
  const cls = isAlt ? 'alt' : entry.kind === 'place' ? '' : 'move';
  const badge = isAlt ? '備' : entry.kind === 'place' ? entry.n : entry.kind === 'flight' ? '✈' : entry.kind === 'tour' ? '🚌' : '→';
  const route = entry.from ? `<div class="desc">${esc(entry.place.fromName ?? '')} → ${esc(entry.place.toName ?? '')}</div>` : '';
  const price = fmtPrice(item);
  return `<li class="stop ${cls}" data-idx="${idx}">
    <span class="num">${badge}</span>
    <div>
      ${entry.time ? `<div class="time">${entry.time}</div>` : ''}
      <div class="name">${esc(item.name)}</div>
      ${route}
      ${item.description ? `<p class="desc">${esc(item.description)}</p>` : ''}
      ${price ? `<div class="price">${price}</div>` : ''}
      ${entry.kind === 'unknown' ? '<p class="desc">（places.json 尚未設定座標）</p>' : ''}
      ${linksHtml(entry)}
    </div>
  </li>`;
}

function render(data, places, dayIndex) {
  const day = data.days[dayIndex];
  const color = DAY_COLORS[dayIndex % DAY_COLORS.length];
  document.documentElement.style.setProperty('--day', color);
  const start = lastLodging(data.days, dayIndex, places);
  const built = buildDay(day, places, start);

  // 分頁
  document.querySelectorAll('.tab').forEach((t, i) => t.setAttribute('aria-selected', String(i === dayIndex)));
  document.querySelector(`.tab[data-i="${dayIndex}"]`)?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });

  $('#day-title').textContent = day.label;

  // 地圖
  layer.clearLayers();
  markersByIndex = new Map();
  const bounds = [];

  for (const seg of built.segments) {
    if (seg.length > 1) {
      L.polyline(seg, { color, weight: 4, opacity: 0.85 }).addTo(layer);
    }
    bounds.push(...seg);
  }

  if (start) {
    L.marker(start.point, { icon: pin('🏠', color) }).bindPopup(`<b>出發：${esc(start.name)}</b>`).addTo(layer);
    bounds.push(start.point);
  }

  built.stops.forEach((entry, i) => {
    if (entry.kind === 'place') {
      const m = L.marker(entry.point, { icon: pin(entry.n, color) }).bindPopup(popupHtml(entry)).addTo(layer);
      m.on('click', () => highlight(i));
      markersByIndex.set(i, m);
      bounds.push(entry.point);
    } else if (entry.kind === 'transit' || entry.kind === 'tour') {
      const m = L.marker(entry.to, { icon: pin('', color, 'end') })
        .bindPopup(`<b>${esc(entry.place.toName ?? entry.item.name)}</b><br>${esc(entry.item.name)}`)
        .addTo(layer);
      markersByIndex.set(i, m);
    }
  });

  built.alts.forEach((entry, j) => {
    if (!entry.point) return;
    const m = L.marker(entry.point, { icon: pin('備', color, 'alt') }).bindPopup(popupHtml(entry)).addTo(layer);
    markersByIndex.set(`a${j}`, m);
  });

  if (bounds.length > 1) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
  else if (bounds.length === 1) map.setView(bounds[0], 14);

  // 列表
  $('#stops').innerHTML = built.stops.map((e, i) => stopHtml(e, i)).join('');
  $('#alts').hidden = built.alts.length === 0;
  $('#alt-list').innerHTML = built.alts.map((e, j) => stopHtml(e, `a${j}`, true)).join('');

  const allPts = built.segments.flat();
  const dayLink = $('#day-gmaps');
  if (allPts.length > 1) {
    dayLink.href = gmapsMulti(allPts.slice(0, 10));
    dayLink.hidden = false;
  } else {
    dayLink.hidden = true;
  }

  document.querySelectorAll('.stop').forEach((el) => {
    el.addEventListener('click', (ev) => {
      if (ev.target.closest('a')) return;
      const key = el.dataset.idx;
      const m = markersByIndex.get(isNaN(key) ? key : Number(key));
      if (m) {
        map.setView(m.getLatLng(), Math.max(map.getZoom(), 14), { animate: true });
        m.openPopup();
        if (window.innerWidth < 900) document.getElementById('map').scrollIntoView({ behavior: 'smooth' });
      }
      highlight(key);
    });
  });
}

function highlight(key) {
  document.querySelectorAll('.stop').forEach((el) => el.classList.toggle('active', el.dataset.idx === String(key)));
  const el = document.querySelector(`.stop[data-idx="${key}"]`);
  if (el && window.innerWidth >= 900) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function pickInitialDay(days) {
  const fromHash = Number(new URLSearchParams(location.hash.slice(1)).get('day'));
  if (fromHash >= 1 && fromHash <= days.length) return fromHash - 1;
  const today = new Intl.DateTimeFormat('en-US', { timeZone: TZ, month: '2-digit', day: '2-digit' }).format(new Date()); // MM/DD
  const i = days.findIndex((d) => d.label.startsWith(today));
  return i >= 0 ? i : 0;
}

function renderTabs(days, onSelect) {
  $('#day-tabs').innerHTML = days
    .map((d, i) => {
      const [date, ...rest] = d.label.split(' ');
      return `<button class="tab" role="tab" data-i="${i}"><span class="d">${esc(date)}</span>${esc(rest.join(' '))}</button>`;
    })
    .join('');
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => onSelect(Number(t.dataset.i))));
}

async function main() {
  let data, places;
  try {
    [data, places] = await Promise.all([loadJSON('data/itinerary.json'), loadJSON('data/places.json')]);
  } catch (err) {
    $('#day-title').textContent = '讀取行程失敗，請確認網路後重新整理';
    console.error(err);
    return;
  }

  const select = (i) => {
    history.replaceState(null, '', `#day=${i + 1}`);
    render(data, places, i);
  };
  renderTabs(data.days, select);
  select(pickInitialDay(data.days));
  window.addEventListener('hashchange', () => render(data, places, pickInitialDay(data.days)));

  if (data.updatedAt) {
    const t = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', dateStyle: 'short', timeStyle: 'short' }).format(new Date(data.updatedAt));
    $('#updated').textContent = `行程更新：${t}（台灣時間）· 行程時間與 Notion 相同`;
  }
}

const updateOnline = () => ($('#offline').hidden = navigator.onLine);
window.addEventListener('online', updateOnline);
window.addEventListener('offline', updateOnline);
updateOnline();

main();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((err) => console.warn('SW 註冊失敗', err));
}
