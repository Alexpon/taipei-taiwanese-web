# 台北市台灣語協會網站（Google 試算表版）

幹部用手機打開管理頁（網站的 `/admin/`）新增和修改活動，網站就自動更新。資料都在 Google 試算表，直接改試算表也可以。沒有主機要顧。

```
管理頁（Google 帳號登入）─┐
Google 表單 → 打勾 ────────┴→ 試算表「活動」→ Apps Script 產生網頁 → Firebase Hosting
```

## 檔案

| 檔案 | 做什麼 |
|---|---|
| `render.js` | 內容進、HTML 出；本機和 Apps Script 共用 |
| `assets/` | 樣式、會徽、看大圖的程式 |
| `apps-script/Setup.js` | 第一次建立試算表、表單和觸發器 |
| `apps-script/Sheet.js` | 收表單、看打勾、寫回狀態 |
| `apps-script/Photos.js` | 從雲端硬碟拿照片，去掉拍攝地點 |
| `apps-script/Publish.js` | 產生網頁並放上 Firebase |
| `apps-script/Admin.js` | 管理頁的後端：確認登入的人在「管理員」名單上，再改試算表 |
| `admin/` | 管理頁的畫面 |
| `fake-google.js` | 測試用的假 Google 服務 |
| `build.js` | 本機預覽 |
| `build-apps-script.js` | 打包給 Apps Script 用 |

這個 repo 是公開的，所以 `content.json`（第一次匯入的內容）、`config.json` 和照片都不放進來。上線以後，內容以協會的 Google 試算表為準。

## 本機

需要 Node 22 以上和 ImageMagick，不用裝套件。

```
node build.js     # 產生 dist/ 和單檔預覽
node --test       # 用假的 Google 服務跑完整流程
```

## 改完程式後更新

```
node build-apps-script.js
npx @google/clasp@3.4.1 push --user taigi
npx @google/clasp@3.4.1 update-deployment <部署 ID> --user taigi   # 改到管理頁後端時
```

push 之後 10 分鐘內，網站會自動換成新版。

`config.json` 的格式是 `{ "siteId": "Firebase Hosting 的網站代號", "projectId": "Google Cloud 專案 ID" }`；兩個一樣時可以不寫 `projectId`。管理頁另外需要 `apiKey`（Firebase 網頁應用程式）、`adminApi`（Apps Script 網頁應用程式的網址）和 `owner`（協會帳號）。

## 第一次安裝

1. 用協會的 Google 帳號建立 Firebase 專案，開啟 Hosting，並啟用 Firebase Hosting API、Google Drive API。
2. 把 `photo-pack/` 的照片上傳到雲端硬碟，資料夾名稱是「網站照片」。
3. 建立綁定試算表的 Apps Script，然後 `clasp push`。
4. 在編輯器執行 `setup`。
5. 打開表單，手動加一題「活動照片」：檔案上傳、只收圖片、最多 10 個。Google 不讓程式加這種題目。
6. 管理頁：Firebase Authentication 打開 Google 登入，授權網域加上預覽和正式網址；`clasp create-deployment` 後把網址寫進 `config.json`，再 push 和 `update-deployment` 一次。能登入的人由協會帳號在管理頁「誰可以管理」加入。
7. 執行 `requestPublish`，先看預覽網址。
8. 協會確認內容後，在 `config.json` 加上 `"live": true` 再 push，10 分鐘內會正式公開（或在編輯器執行 `goLive`）。
