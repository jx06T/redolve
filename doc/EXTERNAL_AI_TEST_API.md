# Redolve 外部 AI 連線測試

測試索引：[https://redolve.jx06t.com/api/v1/test](https://redolve.jx06t.com/api/v1/test)

題庫與圖片均為固定的虛構資料。Echo 回傳請求內容，Auth 驗證公開的虛構測試憑證，其餘接口可匿名存取。測試 Worker 接口獨立於題庫與登入流程，只使用環境開關及專屬速率限制 binding。

## 接口與用途

以下路徑皆相對於 `/api/v1/test`。

| 路徑 | Method | 內容 |
| --- | --- | --- |
| `/` | GET | 靜態 HTML 索引及可點擊的測試網址 |
| `/health` | GET | 即時 timestamp 與 requestId |
| `/echo?message=hello&number=123` | GET、POST、PUT、PATCH、DELETE | 回傳 Method、解碼後的參數及 JSON Body；同名參數以陣列表示 |
| `/auth` | GET | 測試 Bearer Authorization Header，回傳 200 或 401 |
| `/format?format=json` | GET | JSON 結構化範例 |
| `/format?format=text` | GET | 純文字範例 |
| `/format?format=markdown` | GET | Markdown 範例 |
| `/format?format=html` | GET | 靜態 HTML 範例 |
| `/questions?subject=math&limit=5&cursor=0&format=json` | GET | 數學題目清單，共 12 題，首頁 5 題 |
| `/questions?limit=30` | GET | 全部 30 筆虛構題目 |
| `/questions/test-001` | GET | 依清單取得的 ID 查詢完整資料 |
| `/questions/test-030?format=html` | GET | 含數千字訂正筆記的題目；也可切換其他格式 |
| `/image` | GET | 900 × 520 PNG，含數學公式、幾何圖與訂正標註 |
| `/error?status=429` | GET | 刻意回傳指定 HTTP 錯誤；支援 400、401、404、429、500 |

清單支援 `subject`、`status`、`q`、`limit`、`cursor` 與 `format`。`total` 為篩選後題數，`nextCursor` 為下頁起點字串或 `null`。預設每頁 5 題，接受 1 至 30 題。單題接口支援相同四種格式。

## 例子

```powershell
curl.exe 'https://redolve.jx06t.com/api/v1/test/health'
curl.exe 'https://redolve.jx06t.com/api/v1/test/echo?message=hello&number=123&tag=A&tag=B&empty='
curl.exe -X POST -H 'Content-Type: application/json' --data-binary '{"message":"hello","number":123}' 'https://redolve.jx06t.com/api/v1/test/echo'
curl.exe -X PUT -H 'Content-Type: application/json' --data-binary '{"message":"updated"}' 'https://redolve.jx06t.com/api/v1/test/echo'
curl.exe -X PATCH -H 'Content-Type: application/json' --data-binary '{"number":456}' 'https://redolve.jx06t.com/api/v1/test/echo'
curl.exe -X DELETE 'https://redolve.jx06t.com/api/v1/test/echo?id=test-001'
curl.exe -i -H 'Authorization: Bearer redolve-test-token' 'https://redolve.jx06t.com/api/v1/test/auth'
curl.exe -i 'https://redolve.jx06t.com/api/v1/test/auth'
curl.exe 'https://redolve.jx06t.com/api/v1/test/questions?subject=math&limit=5&cursor=0'
curl.exe 'https://redolve.jx06t.com/api/v1/test/questions?subject=math&limit=5&cursor=5'
curl.exe 'https://redolve.jx06t.com/api/v1/test/questions/test-001'
curl.exe 'https://redolve.jx06t.com/api/v1/test/questions/test-030?format=markdown'
curl.exe -o test-image.png 'https://redolve.jx06t.com/api/v1/test/image'
curl.exe -i 'https://redolve.jx06t.com/api/v1/test/error?status=429'
```

Health 回應示意（時間與識別碼每次動態產生）：

```json
{
  "ok": true,
  "service": "Redolve",
  "version": "test-v1",
  "requestId": "e7c23670-1583-45d2-8ac9-ebab6e29385f",
  "timestamp": "2026-12-20T01:25:37.000Z"
}
```

Echo 回應的 `params` 為 `{"message":"hello","number":"123","tag":["A","B"],"empty":""}`。數學清單第一頁的 `total` 為 12、`nextCursor` 為 `"5"`、`hasMore` 為 `true`，第一筆 ID 是 `test-001`，可直接用於單題查詢。長筆記包含 `LONG-NOTE-BEGIN`、`LONG-NOTE-MIDDLE`、`SECTION-24`、`LONG-NOTE-END`，可檢查內容是否完整送達。

POST Echo 回應示意：

```json
{
  "ok": true,
  "method": "POST",
  "params": {},
  "body": {"message": "hello", "number": 123},
  "requestId": "e7c23670-1583-45d2-8ac9-ebab6e29385f",
  "timestamp": "2026-12-20T01:25:37.000Z"
}
```

未帶 Body 時回傳 `body: null`。POST、PUT、PATCH、DELETE 可帶 JSON Body（最大 64 KiB），無效 JSON 回傳 400、超過上限回傳 413、其他媒體類型回傳 415。所有 Method 都只返回當次請求內容，無資料庫操作。

Auth 的正確憑證為公開測試字串 `redolve-test-token`，使用 Bearer scheme 傳入 Authorization Header。成功回應含 `ok: true`、`authenticated: true`、`requestId`、`timestamp`；缺少或錯誤的憑證回傳 401 與 `WWW-Authenticate`。回應及請求記錄均不包含收到的 Authorization Header。Echo 與 Auth 支援跨來源 OPTIONS preflight。

指定 429 錯誤時返回 HTTP 429、`Retry-After: 60`，JSON 有 `ok: false`、`error.code: "TEST_TOO_MANY_REQUESTS"`、`error.message`、`requestId`、`timestamp`。

## 本地驗證結果

以 `node --test tests/external-ai-test.test.mjs` 啟動完整 Worker HTTP 服務，測試環境未配置正式 D1、R2、KV 或 AI 模型。9 項測試全數通過，其中包括以下實際 curl 結果。

| 請求 | HTTP 狀態 | Content-Type |
| --- | --- | --- |
| 索引 | 200 | text/html |
| Health、Echo | 200 | application/json |
| Echo GET、POST、PUT、PATCH、DELETE | 200 | application/json |
| Auth 正確憑證 | 200 | application/json |
| Auth 缺少／錯誤憑證 | 401 | application/json |
| Format JSON、text、markdown、html | 200 | 各自對應 MIME type |
| 數學題目清單、單題 | 200 | application/json |
| 長筆記 HTML | 200 | text/html |
| Image | 200 | image/png（22,931 bytes） |
| Error 400、401、404、429、500 | 400、401、404、429、500 | application/json |

文字格式皆附 `charset=utf-8`；測試亦確認動態 requestId、禁止快取與索引標頭、Unicode、重複及空值參數、長文完整讀取、三頁分頁、JSON Body 驗證及長度限制、跨來源請求、未支援 Method 的拒絕以及停用開關與速率限制拒絕行為。

## 實作與停用

- `worker/routes/externalAiTest.ts` 提供獨立測試接口、格式轉換、參數驗證、安全標頭及請求記錄。
- `worker/data/externalAiTestQuestions.ts`、`worker/data/externalAiTestImage.ts` 提供固定資料與 PNG。
- `worker/index.ts`、`worker/types.ts` 接上測試路徑與 binding 型別。
- `wrangler.jsonc` 提供 `EXTERNAL_AI_TEST_ENABLED` 開關與 `EXTERNAL_AI_TEST_LIMITER`；以 IP 為 key、每個 Cloudflare location 每 60 秒 60 次請求。查詢參數上限為 8192 bytes、100 組。
- `public/robots.txt` 允許爬蟲讀取指定測試路徑，回應本身附 `X-Robots-Tag: noindex, nofollow`。
- `tests/external-ai-test.test.mjs` 為 HTTP 測試。

停用時將 `wrangler.jsonc` 的 `EXTERNAL_AI_TEST_ENABLED` 設成 `"false"`，依既有 CI 流程部署。所有測試路徑會回傳 404；未設定開關亦視為停用。也可在 Cloudflare Worker 設定調整該變數，下一次依 repository 設定部署時須確認其值。

不需要資料庫遷移、憑證或模型配置。
