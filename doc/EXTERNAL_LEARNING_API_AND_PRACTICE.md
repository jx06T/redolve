# Redolve 外部 AI 學習 API 與練習題組規格

## 1. 目標與交付範圍

Redolve 保存個人錯題、訂正、作答歷史、學習證據與練習題組。外部 AI 可以分析使用者授權的資料、建立新練習、回寫分析與複習安排。網站內 AI 可使用同一套練習題組資料契約生成類似題。

正式 API 前綴 `/api/v1`，與既有 `/api/v1/test` 測試接口獨立。公開規格位於 `/api/v1/openapi.json`。正式資料接口需使用專屬 Bearer Key。測試環境先建立唯讀金鑰；確認資料讀取及帳號隔離後，再由本人在設定頁建立讀寫金鑰。

本次實作範圍以 P0、P1 為主，並包含外部分析報告、既有讀書計畫、弱點候選及生成題功能。

## 2. 金鑰與權限

外部 AI 的唯讀、讀寫、讀寫刪除金鑰都能按需讀取本人練習作答、手寫草稿和個人檢討。這包含已核發且尚未撤銷的外部金鑰。本站登入與舊捷徑金鑰各自使用原有驗證流程。

在已登入 Redolve 的設定頁「API Key 管理」建立金鑰。保留既有 iOS 捷徑金鑰的功能。

| 用途 | 能力 |
| --- | --- |
| 外部 AI 唯讀（預設） | 正式 `/api/v1` 的 GET，包含本人上傳及存入題、私有報告、原圖、訂正筆跡、練習題組、讀書計畫 |
| 外部 AI 讀寫 | 上述全部讀取能力，以及本文件列出的新增及版本化修改操作 |
| iOS 捷徑 | 沿用既有 `rdv_` 金鑰及網站相容行為 |

外部 Key 以 `rda_` 開頭，由 144 位元隨機值生成，資料庫只保留 SHA-256 雜湊及可顯示、撤銷的前綴。原有捷徑 Key 保留 bcrypt 雜湊。外部金鑰只在建立時顯示明文；撤銷後，每次請求都重新驗證，不需要等待快取過期。外部 Key 無法登入網站、管理金鑰、操作管理員路由、共享集合或一般帳號接口。

每個請求由金鑰決定使用者，不使用呼叫者指定的帳號。寫入須使用讀寫 Key。沿用 Worker 的速率限制 binding，以 IP 與使用者分別控制流量；JSON Body 上限 1 MB，私人圖片上傳上限 15 MB。JSON 回應使用 no-store、圖片依既有私有圖片驗證策略處理。

正式 Key 僅透過 `Authorization: Bearer ...` 傳遞，避免使用 URL Query Parameters。OpenAPI 可以提供接口契約；實際外部工具仍需具備接受憑證並發出 HTTP 請求的能力。

## 3. 已提供的資料接口

以下路徑皆相對於 `/api/v1`。

| Method | 路徑 | 用途 |
| --- | --- | --- |
| GET | `/openapi.json` | 公開 OpenAPI 3.1 規格 |
| GET | `/me` | 驗證目前金鑰歸屬 |
| GET | `/subjects?days=30` | 各科題數、準備程度、作答與報告概況 |
| GET | `/taxonomy` | 本人可使用的科目、單元及分類節點 |
| GET | `/subjects/{id}/stats?days=30` | 科目與單元詳細統計，包含重作次數、答對數、自動／自評、同題變化 |
| GET | `/subjects/{id}/weaknesses?days=30` | 弱點目錄、已有本人證據及相關原題 ID、陌生練習表現 |
| GET | `/questions?subjectId=math&limit=20` | 個人錯題列表；支援科目、單元、來源、狀態、關鍵字及分頁 |
| GET | `/questions?include=full&limit=20` | 分頁完整匯出，含目前題目版本、錯因、答案與本人文字筆記 |
| GET | `/questions/{id}` | 完整題目、來源、答案、錯因、摘要、訂正候選、版本及圖片接口 |
| GET | `/questions/{id}/revisions` | 不可變動的辨識資料歷史版本（含外部修改／採用來源） |
| GET | `/questions/{id}/image` | 私有原題圖片，存入題使用保留快照 |
| GET | `/questions/{id}/revisions/{revisionId}/image` | 已保留學習版本的原圖，以 learningId 定位 |
| GET | `/questions/{id}/ink` | 本人手寫向量資料 |
| GET | `/questions/{id}/correction-image` | 即時合成 SVG 訂正圖片 |
| GET | `/attempts`、`/questions/{id}/attempts` | 逐次重作，含作答時間、答案快照、結果、自評、自動判分、是否查看原圖 |
| GET | `/analysis/reports`、`/analysis/reports/{id}` | 歷次原生及外部報告、引用、統計快照 |
| GET | `/text-questions`、`/text-questions/{id}` | 生成題／外部練習庫與參考原題 |
| GET | `/practice-sets`、`/practice-sets/{id}` | 題組及固定順序、題目版本、時限設定 |
| GET | `/practice-sets/{id}/runs`、`/practice-sets/{id}/runs/{runId}` | 歷次練習摘要與逐題作答；輪次清單依時間排序，支援分頁（預設及上限 100） |
| GET | `/study-plans` | 既有讀書進度計畫 |

列表回傳 `{ items, nextCursor, hasMore }`，預設 20 筆、最多 50 筆。原題依來源及 ID 逐頁存取；作答、報告與練習題組依時間排序。匯出可逐頁取得，`nextCursor` 原樣傳入下一次請求；期間內若有新修改，跨頁資料可能變動。需要固定引用時使用 `revisionId`、`sourceVersion` 及歷次報告的快照。統計期間維持 7／15／30／60／90 天。

### 個人題目的識別碼

- `owned:<itemId>` 是本人上傳題。
- `saved:<savedRefId>` 是本人已存入題。
- `learningId` 與 `revisionId` 定位學習資料及不可變版本；單題接口亦接受 `learningId`。
- `text:<id>` 是獨立純文字練習題。

圖片接口先核對使用權限。存入題只讀取保留的原題及本人工作區，不採用共享來源的其他使用者手寫或筆記。既有架構保存向量筆跡與原圖，因此訂正圖由 Worker 即時組合為 SVG（內含原圖及筆跡）；JPEG、PNG、WebP、GIF 可合成，其他格式仍可分別讀取原圖與向量。不增加長期儲存的訂正合成圖參照。

### 3.1 逐層讀取練習題組作答證據

每一步只下載正在查的資料。取得題組、成績、歷程目錄或快照清單時，回應只有文字、數字、ID 與連結。使用金鑰讀取單張圖或單份向量資料時，每次都要帶同一個帳號的 `Authorization: Bearer …`。回傳的路徑已含 `/api/v1`，只接回相同來源的網域，請勿將金鑰附在網址。

| 層級 | GET 路徑（省略 `/api/v1`） | 讀取與選擇方式 |
|---|---|---|
| 題組 | `/practice-sets` | 依科目過濾，從 `items[].runsUrl` 找到該題組的練習輪次。 |
| 輪次 | `/practice-sets/{id}/runs` | 取得每次的日期、結果摘要、`historyAvailable` 和 `links.historyUrl`。同一份練習重作時各有自己的 `runId`。 |
| 作答目錄 | `R/history` | 依題序列出 `entryId`、題號、正式結果、耗時、三階段快照數和檢討旗標。可用 `questionNumber=7`（從 1 起算）、`entryId`、`questionId` 或 `result=incorrect` 篩選。 |
| 作答與比較 | `R`、`R/sheet`、`R/phase-details`、`R/comparison` | 整輪已提交答案與摘要、當時題面、信心與延長作答結果、前一次完成的同題組。揭示前的題面會隱藏正解與提示。 |
| 單題 | `E` | 一次取得題目文字、版本、原圖連結、提交判分 `response`、正式鎖定答案 `official` 和延長答案 `extension`。未提交判分時 `response` 可能為空。 |
| 時間軸 | `R/events`、`E/events` | 依伺服器收到的先後分頁。可選 `phase=official` 或 `extension`、`kind=answer` 等。整卷可另給 `entryId`。同一裝置工作階段用 `deviceSession` 與 `sequence` 還原順序。 |
| 快照 | `E/snapshots`、`E/snapshots/{snapshotId}` | 階段為 `official` 正式、`extension` 延長、`review` 訂正，預設正式。取單份詳情時沿用列表的 `phase`。依 `reason`、`verified`、`hasInk` 及 `atOrBeforeMs` 縮小範圍。 |
| 筆跡 | `E/snapshots/{snapshotId}/image?phase=…`、`E/assets/{assetId}` | 依快照的 `imageUrl` 按需產生草稿區 SVG，或用 `inkUrl` 讀取原始向量 JSON。題目另見 `question.imageUrl` 或 `question.content`。 |
| 個人檢討 | `R/review`、`E/review` | 揭示後可取整卷或逐題檢討原文。逐題 `cause` 是本人說明的卡住原因。尚未填寫時 `reflection` 為空，`version` 為 0。 |

其中 `R=/practice-sets/{id}/runs/{runId}`，`E=R/entries/{entryId}`。同一題目在同一份題組可以有多個位置。從 `history.items[].entryId` 取得該次使用的位置識別碼。所有分頁搭配相同篩選條件，將 `nextCursor` 以 URL 編碼傳回 `cursor`，直到 `hasMore=false`。

#### 外部 AI 查詢範例

假設要核對某輪第 7 題在累計有效作答 5 分鐘時寫到哪裡，並比較後續訂正。

1. 由題組的 `runsUrl` 選定輪次，查詢該輪的 `links.historyUrl?questionNumber=7`。
2. 讀目錄的 `items[0].links.url`，取得該題題面及正式、延長結果。需要學生自述時讀取 `links.reviewUrl`。
3. 查詢該題 `links.snapshots.official` 並附加 `&atOrBeforeMs=300000&limit=1`。回報實際的 `activeMs`。若只有第 3 分鐘的草稿，應註明它是第 3 分鐘留存的證據。若要找交卷稿，改用 `&reason=submit&limit=1`，逾時自動收卷則使用 `reason=timeout`。
4. 只讀取該快照的 `imageUrl` 或 `inkUrl`，再從 `links.snapshots.review` 取得學生另存的訂正稿。題目原圖、作答草稿、原題訂正合成圖各有自己的用途。草稿圖包含該時間點的向量畫布內容。
5. 空白快照保留時間與原因，兩個筆跡網址皆為 `null`。未同步資料無法由外部 API 讀取。`verified=0` 表示該筆快照缺少階段內的伺服器驗證。學生自評、AI 推論與實際答案應分開陳述。

舊輪次與外部直接提交可由 `historyAvailable=false` 辨認。這些輪次仍有目錄和當時已提交的答案，草稿連結為 `null`。資料歸屬不符或快照不存在時回 404，尚未揭示的判分及個人檢討回 409，參數錯誤回 422。遇到速率限制時依 `Retry-After` 重試。若 SVG 太大（413），可讀取同一快照的向量 JSON。

## 4. 已提供的寫入及 AI 接口

| Method | 路徑 | 行為 |
| --- | --- | --- |
| POST | `/questions/upload` | 以 multipart 上傳私人原圖，沿用既有上傳、R2、AI 背景辨識流程；禁止指定共用集合，需提供唯一 `id` |
| PATCH | `/questions/{id}` | 修改未確認題文、題型、選項、正解、AI 錯因與訂正摘要；已確認／本人錯因／存入題產生待採用建議 |
| POST | `/questions/batch-recognition` | 最多 20 題版本化校正，支援 `dryRun`、`Idempotency-Key`，依單題回傳結果並可安全重送 |
| PATCH | `/questions/{id}/metadata` | 修改個人標籤、星號、本人上傳題出處、既有分類 |
| POST | `/questions/{id}/notes` | 追加有外部 AI 來源標記的文字筆記，保留原文 |
| POST | `/questions/{id}/recognize` | Redolve AI 重新辨識原圖預覽，結果可透過 PATCH 提出或更新 |
| POST | `/subjects/{id}/weaknesses` | 新增個人弱點目錄候選，不建立已確認錯因證據 |
| POST | `/text-questions` | 建立純文字 AI 或外部題庫題目，不增加錯題數 |
| POST | `/practice-sets` | 指定題目、順序、時限、隱藏考點／答案／提示及關聯弱點 |
| POST | `/practice-sets/generate` | 使用 Redolve AI 生成 1–10 道新題並建立題組 |
| POST | `/practice-sets/smart-select` | 沿用現有原題選擇策略並保存題組 |
| PATCH | `/practice-sets/{id}` | 透過 `expectedVersion` 修改名稱與尚未開始作答的設定 |
| POST | `/practice-sets/{id}/runs` | 建立輪次，使用唯一 `id` |
| POST | `/practice-sets/{id}/attempts` | 新增每題最終作答或略過事件（依 entryId，以及 runId 防止跨輪混用） |
| POST | `/practice-sets/{id}/runs/{runId}/complete` | 完成本輪並取得結算結果；每題都需作答或略過 |
| POST | `/attempts` | 新增原題重作事件（使用現有 `practice_attempts` 及判分服務） |
| POST | `/analysis/reports` | 寫入外部 AI 分析報告，驗證科目、題目引用與弱點 ID |
| POST | `/analysis/native-reports` | 沿用既有階段報告資格及預約機制 |
| POST | `/analysis/native-reports/{id}/run` | 執行既有階段報告生成流程，連線期間回傳 JSON |
| POST | `/study-plans` | 建立讀書進度計畫 |
| PATCH | `/study-plans/{id}` | 修改名稱、單位與目標，沿用原先版本衝突處理 |
| POST | `/study-plans/{id}/step` | 以唯一操作 ID 增減進度 |

### 資料確認與修改規則

外部 AI 讀寫權允許直接整理未確認的 owned 題內容，原作答、本人採用的錯因與手寫資料保持原值。修改已確認辨識資料、存入題的個人內容或帶有已採用錯因、具弱點 ID 的候選時，建立 `learning_corrections` 建議，使用者在原本辨識視窗核對及採用。外部 AI 無法调用確認接口、修改原本作答、歷史作答結果或訂正狀態，也不能直接覆寫手寫或本人筆記。

辨識 PATCH 要求 `expectedRowVersion` 與 `expectedSourceVersion`。標籤、出處、分類、星號及筆記更新各自要求 `expectedMetadataVersion` 或 `expectedNotesVersion`。修改由現有學習版本、搜尋索引及工作區維護；另記外部操作 ID、來源金鑰前綴、時間、資料版本與請求雜湊。批次預覽不落地；正式批次逐項保存、並非全批單一交易，失敗項目可使用同一批次內容重送。相同操作 ID／批次 Key 不可改送其他內容。圖片上傳、純文字題目、題組、輪次、作答和報告皆使用客戶端唯一 ID 支援冪等重送。建議使用 UUID。

## 5. 練習資料與原題分離

`text_practice_questions` 是純文字練習資料，來源為 `ai` 或 `external`。題文／題型／選項／答案沿用 `LearningContent` 契約；題目、來源、生成模型與參考原題版本分開保存。它是不可變文字題版本，不寫入個人 `items` 或 `learning_questions`，所以不增加原題統計、不出現在刷題頁。以 `sourceQuestionIds` 可記錄參考原題；網站生成模型也須從輸入的原題 ID 選合法關聯。

題組 `practice_sets`／`practice_set_questions` 保存固定順序與設定；每次開始記錄 `practice_set_runs`；作答記錄 `practice_set_responses`。題組可混合本人上傳題、存入題及獨立文字練習題。對原題作答以同一事件 ID 寫入既有 `practice_attempts` 並保留題組關係，原題統計只計一次。外部／AI 題的作答獨立保存在練習題組，`GET /text-questions?missed=true` 可找出答錯過的文字題，並讀取其關聯原題；目前不自動產生另一筆圖像型錯題。

對單選及複選題沿用現有正解集合比對。填空與計算等題型由本人看答案後自評。時間、回頭作答次數、答案修改次數及是否略過由練習頁記錄；時限為提供作答與核對節奏的設定，非遠端防作弊機制。略過記於題組結算，不計入原題重作。原圖可查看，歷史筆跡不顯示於作答草稿。網站的作答草稿在此次頁面內保存切題狀態，離開清除未提交草稿。

入口為既有原題練習頁的「練習題組 / AI 出題」，獨立路徑 `/practice/sets`。每個題組提供「歷次紀錄」，可查看過往完成或未完成的輪次、答對／答錯／略過、耗時及逐題答案。報告發現可進入「生成類似題」，帶入相關原題及弱點 ID。出題提示詞集中於 `worker/services/ai/practiceGenerationPrompt.ts`，模型與提示詞分離，預設延用學習分析模型；可另設 `GEMINI_PRACTICE_GENERATION_MODEL`。模型輸出須通過題型、選項、正解、數量、重複題文、引用及弱點 ID 檢查後才保存題組。模型的數學正確性仍需實際試題品質評估。

## 6. 報告與弱點驗證

外部 AI 報告寫入 `analysis_reports` 並進入網站歷次報告，使用既有報告證據及同一呈現契約。後端以科目及指定期間重新計算數字，外部 AI 提供 provider、model、overview、findings、questionIds、weaknessIds 及 suggestedAction；可提供 `analyzedAt` 與 `questionVersions`（questionId、revisionId）檢查原先閱讀版本。最多 30 道詳細引用，驗證每一道題目屬於本人、符合科目及存在可用辨識版本。若引用版本已變更，回傳 409，需重新讀取與分析。外部報告具有獨立來源，維持原生階段分析的基準鏈，外部寫入不會消耗或推進原生三天報告資格。詳細解讀與證據沿用 90 天保存規則，數字摘要長期保存；關聯的個人題目刪除時沿用既有報告清理機制。

弱點的既有 `personal_weaknesses`、已確認原題錯因及 `practice_weakness_reviews` 維持原有權威來源。題組題目可標註 `weaknessIds`，表示有意驗證的弱點；`transferPractice` 分別返回 AI／外部題的作答次數、答對數、不同題目數與自評數。它和原題訂正、同題成功重作的 `trends` 分開計算。單次陌生題答對只是一筆作答證據，不自動變更弱點確認或宣告改善。跨單元是否真正驗證指定方法可由外部報告依實際證據說明。

## 7. 串接例子

以下為介面示意，實際題目 ID、版本、科目從先前請求取得。PowerShell 中把金鑰放在本次終端變數，避免出現在命令列 URL。

```powershell
$base = 'https://redolve.jx06t.com/api/v1'
$headers = @{ Authorization = "Bearer $env:REDOLVE_EXTERNAL_KEY" }
Invoke-RestMethod "$base/subjects?days=30" -Headers $headers
$questions = Invoke-RestMethod "$base/questions?subjectId=math&include=full&limit=10" -Headers $headers
$question = Invoke-RestMethod "$base/questions/$([uri]::EscapeDataString($questions.items[0].id))" -Headers $headers
Invoke-RestMethod "$base/subjects/math/weaknesses?days=30" -Headers $headers
```

建立一題獨立文字練習（讀寫金鑰）：

```json
{
  "id": "unique-text-question-id",
  "subjectId": "math",
  "origin": "external",
  "content": {
    "ocrText": "已知 $x=3$，求 $2x-1$。",
    "questionType": "single_choice",
    "options": [{"id":"A","label":"A","text":"5"},{"id":"B","label":"B","text":"6"}],
    "correctAnswer": {"kind":"choice","optionIds":["A"]}
  },
  "tags": ["代數運算"],
  "explanation": "$2\\times3-1=5$",
  "source": "ChatGPT"
}
```

`POST /text-questions` 回傳 `text:unique-text-question-id`。接著 `POST /practice-sets` 可建立 `{ "id": "unique-set-id", "subjectId": "math", "title": "今日數學混合練習", "settings": { "timeLimitMinutes": 30, "hideTags": true, "hideAnswers": true, "hideHints": true }, "questions": [{ "questionId": "text:unique-text-question-id", "weaknessIds": [] }] }`。網站的練習題組頁可直接開始作答，外部 AI 透過 GET 題組輪次與結果繼續分析。

詳細輸入型別、必要欄位與狀態碼以 `/api/v1/openapi.json` 為準。

## 8. 後續範圍

| 功能 | 本次決策與後續工作 |
| --- | --- |
| 弱點候選與驗證 | 已提供候選新增、個人錯因建議、原題及陌生題作答證據；弱點名稱修改、合併須建立別名及跨期對照後再開放，以免改寫既有證據語意 |
| 外部題庫與錯題 | 已提供獨立練習庫、錯過題目篩選、版本關聯；從答錯的純文字題一鍵轉為圖像型個人錯題與完整編輯 UI 待後續 |
| 題組管理 | 已提供建立、讀取、調整名稱與未開始前設定；重新排序／替換內容以及歷次草稿保存待後續，既有輪次保持固定版本 |
| 批次 AI 工作 | 已提供外部辨識資料批次寫入與單題辨識預覽；Google AI Batch 管理仍沿用網站管理員流程，未對外部 Key 開放 |
| 分類 | 已允許調整題目的現有個人分類；分類樹新增、重排等權限待另行規劃 |
| 敏感與管理權限 | 不開放替使用者確認、覆寫已確認資料、改訂正／封存狀態、刪除題目、改筆跡或原圖、作廢作答、共用／分享管理、Key 管理及平台管理員功能 |
| 完整串接 | OpenAPI 與 REST 已實作；如需 MCP，可在相同受限接口外建立轉接層 |

## 9. 遷移、測試與發布

新增 `worker/migrations/0023_external_learning_api.sql` 同步於 `worker/schema.sql`，既有題目／修訂／作答資料維持不變。新增專屬金鑰 grant、文字練習、題組／輪次／作答資料、外部操作憑證與報告來源。現有腳本已包含 0023。

在本地開發時先執行：

```powershell
node scripts/apply-practice-schema.mjs --target=local --check
node scripts/apply-practice-schema.mjs --target=local --apply
node scripts/check-release-schema.mjs --target=local
```

正式部署前先確認正式 D1 已遷移：

```powershell
node scripts/apply-practice-schema.mjs --target=remote --check
node scripts/apply-practice-schema.mjs --target=remote --apply
node scripts/check-release-schema.mjs --target=remote
```

腳本偵測缺漏、部分遷移或不符的定義，正式套用前保存 Time Travel 復原點。本次不需要額外 R2 bucket 或 Gemini 金鑰，若已有 AI 模型配置可直接沿用；出題模型可選擇設定 `GEMINI_PRACTICE_GENERATION_MODEL`。正式發布仍沿用 Git CI/CD。

本地驗證使用 `node --test tests/external-learning-api.test.mjs`，完整 Worker、獨立 D1/R2、虛構帳號、假的 Gemini 回應，涵蓋金鑰、私有資料、圖片、版本、修改預覽、題組混合作答、外部報告、生成新題及上傳。另執行既有原題練習／分析週期／訂正辨識／學習基礎／測試接口回歸測試及 TypeScript、Vite、PWA 建置。`tests/practice-sets.browser.mjs` 於本地預覽測試手機版生成題組、切題、作答、核對、結算及唯讀／讀寫金鑰設定。正式帳號、正式 D1 與真實付費模型未參與測試。
