# 上班愛遲到 下班北海道｜每日路線圖

2027/01/24–02/01 北海道行程的每日路線地圖，手機打開就能看當天要去哪、點一下用 Google 地圖查大眾運輸。

- 網址：https://victorchen199811.github.io/hokkaido-route-map/
- 指定某天：網址加 `#day=5`（第 5 天）。行程期間打開會自動跳到「今天」。

## 運作方式

```
Notion「行程安排」資料庫
        │  GitHub Actions 每小時（或手動）
        ▼
data/itinerary.json ──┐
data/places.json ─────┴─▶ index.html（Leaflet + OpenStreetMap）
```

- **行程內容**以 Notion 為準，網站不用手動改。
- **座標**放在 `data/places.json`，key 要和 Notion 的「地點」名稱一模一樣。
  - 一般地點：`{ "lat": 43.06, "lng": 141.35 }`
  - 交通段：`{ "mode": "transit" | "tour" | "flight", "from": [lat, lng], "to": [lat, lng] }`，`flight` 不畫線。
  - 名稱以「備案」開頭的項目會放在備案區、用虛線標記，不畫進路線。
  - 也可以在 Notion 加「緯度」「經度」兩個數字欄位，有填就優先用。
- 每天的起點是前一晚的住宿（類別為「🏡 住宿」的最後一筆）。
- 有 Service Worker：看過的行程和地圖區塊沒網路時也能看。

## 設定（只要做一次）

1. **建立 Notion integration**：到 https://www.notion.so/profile/integrations 新增一個 Internal integration，權限只要 Read content，複製 secret。
2. **授權給行程頁面**：打開 Notion「上班愛遲到 下班北海道」頁面 → 右上角 `⋯` → Connections → 加入剛建立的 integration。
3. **把 secret 存到 GitHub**：repo → Settings → Secrets and variables → Actions → New repository secret，名稱 `NOTION_TOKEN`。
4. **開啟 GitHub Pages**：repo → Settings → Pages → Source 選 **GitHub Actions**。
5. 到 Actions 頁面手動跑一次「Sync from Notion & deploy」。

## 本機預覽

```bash
python3 -m http.server 8000
# 打開 http://localhost:8000
```

手動同步：`NOTION_TOKEN=secret_xxx node scripts/sync-notion.mjs`
