# Forecast Arena 網站版（GitHub Pages）

這個資料夾就是完整的網站：純靜態檔案，不需要伺服器、不需要登入，任何人打開網址就能用。

## 第一次上線（約 5 分鐘）

1. 到 https://github.com/new 建立一個新的 repository，例如 `forecast-arena`，選 **Public**（免費帳號的 GitHub Pages 需要公開 repo）。
2. 在新 repo 頁面按 **uploading an existing file**，把這個資料夾裡的**所有檔案和 data 資料夾**一起拖進去（不要拖外層的 forecast-arena-site 資料夾本身），按 **Commit changes**。
3. 到 repo 的 **Settings → Pages**：Source 選 **Deploy from a branch**，Branch 選 `main`、資料夾選 `/ (root)`，按 **Save**。
4. 等 1–2 分鐘，網址會出現在同一頁上方，格式是 `https://<你的帳號>.github.io/forecast-arena/`。

## 每天更新資料

1. 在 Claude 的儀表板最下方按 **下載網站版**，取得新的 zip。
2. 解壓後，到 GitHub repo 按 **Add file → Upload files**，把 `data` 資料夾（以及有改過的 .js、index.html）拖進去覆蓋，Commit。
3. GitHub Pages 會在 1–2 分鐘內自動更新。

想自動化：可以用 GitHub Desktop 或 `git` 指令把整個資料夾 push 上去，效果相同。

## 檔案說明

| 檔案 | 用途 |
|---|---|
| `index.html` | 頁面本體 |
| `fa-shim.js` | 網站版執行環境：讀取 data/、把各區塊畫出來、把個人資料存在瀏覽器 |
| `fa-app.js` `fa-verify.js` `fa-all.js` `fa-tools.js` | 與儀表板相同的頁面程式 |
| `data/*.json` | 預測、價格、統計等資料（下載當下的快照） |
| `data/financials.json` | 由 GitHub Actions 每日抓取的上市公司 EPS、月營收、毛利率、本益比與殖利率快照 |
| `data/seed-*.json` | 推薦紀錄、開盤驗證紀錄、事件清單的歷史 |
| `.nojekyll` | 讓 GitHub Pages 原樣提供檔案 |

## 和 Claude 儀表板版的差別

- **資料不會自己更新**：網站顯示的是最後一次上傳的 data。頁首的「資料至」日期就是快照日期。
- **個人資料只存在訪客自己的瀏覽器**（localStorage）：最愛、持股、價格提醒、自己輸入的開盤價與事件。換電腦或清除瀏覽資料就會不見，也不會被其他人看到。
- 推薦紀錄、開盤驗證紀錄、事件清單的**歷史**來自 `data/seed-*.json`，所有人看到的相同。
- 需要網路載入 d3 圖表函式庫（cdn.jsdelivr.net）。

## 上線前請注意

- 網站公開後，`data/` 裡的所有資料任何人都能下載。
- 頁面上的預測與建議僅供研究參考，**不構成投資建議**；請保留頁面底部的免責聲明。公開提供個股買賣建議可能涉及《證券投資信託及顧問法》對投資顧問業務的規範，對外推廣前建議先請法務確認。
- 股價資料若來自第三方，公開散布前請確認其授權條款。

## 財報資料自動更新

`.github/workflows/update-financials.yml` 每天台灣時間 09:20 執行 `scripts/fetch_financials.py`，從臺灣證券交易所 OpenAPI 取得上市公司資料，更新 `data/financials.json` 並提交到 `main`。提交後會自動觸發 GitHub Pages 部署。A1 目前涵蓋上市公司；上櫃公司資料待接入櫃買中心 OpenAPI。

## 每日收盤後開盤預測驗證

`.github/workflows/validate-open-predictions.yml` 會在台灣時間平日 15:30 執行，使用證交所與櫃買中心官方每日行情，將 `data/open_pred.json` 中對應交易日的 `pred_open` 與實際開盤價比對，並寫入 `data/validation/`。目前採用「絕對誤差不超過 1% 算命中」、最近 60 個交易日滾動統計、至少 100 筆觀測且命中率達 80% 才通過診斷門檻；這是模型品質門檻，不是投資報酬保證。

流程只會產生 `calibration_candidates.json`，不會用單日結果直接覆寫預測模型。因為目前 repository 內沒有完整的模型訓練來源，候選的截距與斜率校準需要接到實際預測產生程式後，通過留出測試才可套用。

每日報告股票待設定於 `data/validation_config.json` 的 `favorite_codes`。目前空清單代表驗證所有可對上的預測，但不啟用個人化寄信；這是為了避免把瀏覽器 localStorage 中的最愛清單誤當成 GitHub Actions 可讀取的資料。
