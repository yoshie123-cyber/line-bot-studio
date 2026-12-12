# HAPPY STATE AI電話受付デモ（試作版）

ハッピーステート株式会社の AI 電話受付サービス LP に将来設置するための、**リアルタイム音声会話型の AI 電話受付デモ**です。
Web サイトの訪問者が電話マークを押すと AI が日本語で話しかけ、訪問者はマイクで自由に話しかけられます。
会話に合わせて受付情報（分類・発生箇所・緊急度・対応方法など）をリアルタイムに整理し、通話終了後に受付結果と通話要約を表示します。

- 対象業種：**不動産管理会社** / **水道設備会社**
- 追加費用ゼロ：有料API・有料サービス・常時稼働サーバーを使いません（Gemini は課金なしの無料枠専用プロジェクトのみ・任意）
- 実際の電話発信・転送・担当者通知・修理手配・メール送信は**一切行いません**

> このディレクトリは既存の LINE Bot Studio（リポジトリ直下の React アプリ）から独立しており、既存アプリのビルド・Lint・デプロイには影響しません。

---

## 目次

1. [動作モード](#1-動作モード)
2. [ローカル環境での起動方法](#2-ローカル環境での起動方法)
3. [ファイル構成](#3-ファイル構成)
4. [Gemini API 無料枠の設定手順](#4-gemini-api-無料枠の設定手順)
5. [APIキーの安全な設定方法](#5-apiキーの安全な設定方法)
6. [会話ルールの変更方法](#6-会話ルールの変更方法)
7. [音声設定の変更方法](#7-音声設定の変更方法)
8. [利用制限と無料運用](#8-利用制限と無料運用)
9. [セキュリティ対策の実装内容](#9-セキュリティ対策の実装内容)
10. [利用している外部サービスとデータの取り扱い・費用条件](#10-利用している外部サービスとデータの取り扱い費用条件)
11. [テスト](#11-テスト)
12. [ブラウザ別の動作確認結果](#12-ブラウザ別の動作確認結果)
13. [既知の不具合と制約](#13-既知の不具合と制約)
14. [Xサーバーへの設置手順](#14-xサーバーへの設置手順)
15. [将来的な WordPress 連携方法](#15-将来的な-wordpress-連携方法)
16. [将来的な音声AI基盤の移行](#16-将来的な音声ai基盤の移行)

---

## 1. 動作モード

| モード | 画面表示 | 使用条件 | 内容 |
|---|---|---|---|
| 生成AI会話モード | 「生成AI会話モード（Gemini）」 | `.env` に無料枠専用プロジェクトの Gemini APIキーを設定し、`GEMINI_FREE_TIER_ONLY=yes` | Gemini の構造化出力（JSON）で自由会話。サーバー側で検証してから表示 |
| 簡易シナリオモード | 「簡易シナリオモード（生成AIは使用していません）」 | APIキー未設定、無料枠の上限到達、通信障害、タイムアウト、不正な応答のとき | ブラウザ内のルールベース会話エンジン（キーワード・同義語・否定表現・会話状態・必須項目） |

- 生成AI会話モードで問題が起きた場合は、その通話の残りを自動的に簡易シナリオモードへ切り替え、画面に理由を表示します（有料APIへの切り替えは行いません）。
- 簡易シナリオモードを生成AIによる会話であるかのようには表示しません。
- 通話要約は、生成AI会話モードでは Gemini が会話から作成、それ以外は取得済みの受付情報から定型形式で作成し、どちらで作ったかを結果画面に明記します。

### 会話の流れ（半二重方式）

```
業種選択 → 電話ボタン → マイク許可確認 → AIが挨拶（音声合成）
  → AIの発話が終わってから音声認識を開始（AI自身の声の再認識を防止）
  → 発話を確定 → サーバーへ送信 → Gemini または ルールで処理
  → 受付情報を更新 → AIが回答を読み上げ → … → 受付完了で終了 → 結果画面
```

---

## 2. ローカル環境での起動方法

### 必要なもの

- PHP 8.1 以上（拡張：`curl` `mbstring` `json` `session`。`intl` があれば文字の正規化精度が上がります）
- Chrome / Edge / Safari などの最新ブラウザ
- （テスト実行時のみ）Node.js 18 以上。E2E テストは Playwright + Chromium

> Node.js は**テスト用**です。本番環境で Node.js サーバーを常時稼働させる必要はありません。ビルド工程もありません。

### 起動

```bash
cd happystate-voice-demo
php -S 127.0.0.1:8080 -t public tools/dev-router.php
```

ブラウザで **http://127.0.0.1:8080/** を開きます（`localhost` / `127.0.0.1` は「安全なコンテキスト」扱いのため、HTTP でもマイクが使えます）。

- Gemini APIキーがなくても、そのまま簡易シナリオモードで全機能を体験できます。
- `tools/dev-router.php` はローカル確認用です（セキュリティヘッダー付与・設定ファイルの非公開化）。本番では `public/.htaccess` が同じ役割を担います。

### 試せる会話の例

| 業種 | 話しかける例 |
|---|---|
| 水道設備会社 | 「キッチンの水道から水が漏れています」→「はい、かなりの量が出ています」 |
| 水道設備会社 | 「水道管が凍結したみたいで、水が出ないんです」 |
| 不動産管理会社 | 「賃貸マンションを探しているのですが」 |
| 不動産管理会社 | 「営業担当者の方をお願いします」→「ホームページ制作の営業です」 |
| 共通 | 「水漏れではありません。トイレが詰まっています」（否定表現）／「浴室じゃなくて洗面所でした」（訂正） |

---

## 3. ファイル構成

```
happystate-voice-demo/
├── public/                     ← ドキュメントルート（Web公開するのはここだけ）
│   ├── index.html
│   ├── .htaccess               セキュリティヘッダー・HTTPS強制・隠しファイル拒否
│   ├── api/
│   │   └── chat.php            唯一のAPI（init / start / message / end）
│   └── assets/
│       ├── css/style.css       クラスはすべて hsv- 接頭辞（WordPress移植時の衝突回避）
│       └── js/
│           ├── app.js                  画面初期化・イベント結び付け
│           ├── conversation.js         通話制御（半二重ループ・終了処理・モード切替）
│           ├── speech-recognition.js   SpeechRecognition / webkitSpeechRecognition
│           ├── speech-synthesis.js     SpeechSynthesis（日本語音声の選択）
│           ├── rule-engine.js          ルールベース会話エンジン（簡易シナリオモード）
│           ├── ticket.js               受付情報モデル・定型要約
│           ├── waveform.js             音声波形（Web Audio API）
│           ├── timer.js                通話時間・無言タイマー
│           ├── ui.js                   文字起こし・受付情報の描画
│           ├── result.js               結果画面
│           └── api-client.js           サーバー通信（CSRF・タイムアウト・中断）
├── config/                     ← 公開しない
│   ├── settings.example.php    サーバー設定（モデル名・上限・Turnstile 等）
│   ├── common.json             共通の会話ルール（緊急ワード・否定・同義語・返答文）
│   ├── real-estate.json        不動産管理会社の分類・質問・対応方針
│   ├── plumbing.json           水道設備会社の分類・質問・対応方針・デモ用対応エリア
│   └── voice.json              音声（声・速度・高さ・音量）・波形の設定
├── src/                        ← 公開しない（PHP本体）
│   ├── bootstrap.php           オートロード・.env 読み込み・設定読み込み
│   ├── ConversationService.php 通話単位の処理
│   ├── GeminiClient.php        Gemini REST（構造化出力）
│   ├── ResponseValidator.php   応答の検証・捏造防止・禁止表現チェック
│   ├── PromptBuilder.php       システム指示の組み立て
│   ├── RateLimiter.php         利用回数・同時通話・API上限
│   ├── JsonStore.php           ロック付きファイル保存（回数のみ）
│   ├── IndustryConfig.php / Http.php / Env.php / GeminiException.php
├── storage/                    ← 公開しない（利用回数カウンター。会話は保存しない）
├── tests/
│   ├── js/                     ルールエンジン単体テスト（node:test）
│   ├── php/run.php             PHP単体テスト（依存なし）
│   ├── integration/            API結合テスト（PHPサーバー＋擬似Gemini）
│   ├── e2e/                    ブラウザE2E（Playwright・擬似音声API）
│   ├── mock-gemini/            テスト用の擬似Gemini API
│   └── fixtures/               テスト用設定
├── tools/dev-router.php        ローカル起動用ルーター
├── docs/TEST_RESULTS.md        テスト結果
├── .env.example
└── .gitignore
```

### 推奨構成からの変更点と理由

| 変更 | 理由 |
|---|---|
| `config/common.json`・`config/voice.json` を追加 | 業種共通のルール（緊急ワード・否定表現・同義語・返答文）と音声設定を、コードを触らずに変更できるようにするため |
| `src/` に `PromptBuilder` `IndustryConfig` `JsonStore` `Http` `Env` を追加 | 責務を分けてテスト可能にするため（外部ライブラリ・Composer 不要） |
| `public/assets/js/` に `ticket.js` `ui.js` `api-client.js` を追加 | 受付情報モデル・描画・通信をモジュール化し、WordPress 移植や音声基盤の差し替えを容易にするため |
| ルールエンジンは **JS 1か所**（PHP に重複実装しない） | 二重管理を避けるため。サーバーは回数管理と Gemini 呼び出しを担当し、簡易シナリオ時はブラウザ側で応答を生成（追加費用なし） |
| `storage/` を追加 | サーバー側の利用回数管理に必要（ハッシュ化した識別子と回数のみ保存） |
| `tools/dev-router.php` を追加 | PHP ビルトインサーバーでも本番同等のセキュリティヘッダーで確認するため |

---

## 4. Gemini API 無料枠の設定手順

> **重要：課金（請求先アカウント）を設定していない、無料枠専用のプロジェクトのキーだけを使ってください。**
> 課金未設定のプロジェクトでは、無料枠の上限を超えると API がエラー（HTTP 429）を返すだけで、料金は発生しません。本アプリは 429 を受けると自動で簡易シナリオモードに切り替え、有料APIへ切り替えることはありません。

1. Google AI Studio（https://aistudio.google.com/）に、デモ専用の Google アカウントでログインします。
2. 「Get API key」から、**新しい Google Cloud プロジェクト**でAPIキーを作成します（既存の業務プロジェクトは使わない）。
3. そのプロジェクトに**請求先アカウントが紐付いていないこと**を確認します（AI Studio のプラン表示が Free であること／Google Cloud コンソールの「お支払い」でリンクされていないこと）。
4. 料金ページ https://ai.google.dev/gemini-api/docs/pricing で、使用するモデルに **Free Tier（無料枠）** があることを確認します。
5. レート制限ページ https://ai.google.dev/gemini-api/docs/rate-limits と AI Studio の利用状況画面で、プロジェクトの無料枠の 1日・1分あたりの上限を確認します。
6. `.env` を作成して設定します（次章）。`GEMINI_DAILY_REQUEST_CAP` / `GEMINI_PER_MINUTE_CAP` は手順5の上限より**小さく**します。

### モデルの選定について（確認できた範囲）

- 既定値：`gemini-3.5-flash-lite`（`.env` の `GEMINI_MODEL` で変更可能）。
- 根拠：Google 公式 SDK `@google/genai` v3.9.0（npm 公開版）のモデル一覧型に掲載されている最新の軽量（Flash-Lite）モデル。同一覧には `gemini-3.1-flash-lite`・`gemini-2.5-flash-lite`・別名 `gemini-flash-lite-latest` もあります。
- **未確認事項**：開発環境から ai.google.dev（公式ドキュメント）に接続できなかったため、このモデルが現在**無料枠の対象か**、無料枠の**正確な上限値**は公式ページで確認できていません（Web 検索結果は第三者サイト中心で数値が食い違っていました）。必ず手順4・5で確認してください。
- 対象外のモデルを指定した場合や、モデルが構造化出力スキーマに非対応の場合も、API はエラーを返すだけで課金は発生せず、デモは簡易シナリオモードで動作します。スキーマ指定で 400 エラーになる場合は `GEMINI_SCHEMA_MODE=mime_only` を試してください。

### 構造化出力の実装

- エンドポイント：`POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
- APIキー：HTTPヘッダー `x-goog-api-key`（URLには含めない）
- `generationConfig.responseMimeType = "application/json"` と `generationConfig.responseJsonSchema`（JSON Schema）を指定
- 上記のフィールド名は公式 SDK `@google/genai` 3.9.0 の型定義（`GenerationConfig`）で確認しました。
- スキーマは `src/ResponseValidator.php` の `jsonSchema()`。未確認項目は空文字で返させ、サーバー側で `null`（画面では「未確認」）に変換します。

出力例：

```json
{
  "reply": "現在も水が漏れ続けていますか？",
  "category": "水漏れ",
  "inquiry": "キッチンの水道から水が漏れている",
  "location": "キッチン",
  "symptom": "",
  "occurrence_time": "",
  "area": "",
  "property_name": "",
  "desired_response": "",
  "detail": "",
  "urgency": "判定保留",
  "recommended_action": "状況確認",
  "handling": "担当者確認",
  "status": "受付中",
  "end_call": false
}
```

指示書のデータ構造からの変更：`industry` はサーバーが固定値で付与（AIに変更させない）、`transfer_required` は `handling` から機械的に導出（矛盾防止）、`summary` は通話終了時に別リクエストで生成。

---

## 5. APIキーの安全な設定方法

1. `.env.example` を `.env` にコピーし、**ドキュメントルート（public/）の外**に置きます（このリポジトリ構成ではアプリ直下）。
2. 値を設定します：

   ```dotenv
   GEMINI_API_KEY=（AI Studio で作成したキー）
   GEMINI_FREE_TIER_ONLY=yes   # 課金未設定を確認したら yes。yes 以外ならキーがあっても使わない
   APP_SECRET=（32文字以上のランダム文字列。例：php -r 'echo bin2hex(random_bytes(32));'）
   ```

3. ファイル権限を所有者のみに：`chmod 600 .env`
4. `.env` と `config/settings.php` は `.gitignore` 済みです。**GitHub にアップロードしないでください。**
5. キーはサーバー（PHP）だけが読み、ブラウザへは一切送りません（`init` 応答にもキー・モデル名・エンドポイントは含めません。テストで確認済み）。

---

## 6. 会話ルールの変更方法

業務ルールは JSON で管理しています。編集後はブラウザを再読み込みするだけで反映されます（ビルド不要）。

### 業種ごとのルール（`config/real-estate.json` / `config/plumbing.json`）

```jsonc
{
  "id": "leak",                       // 内部ID
  "label": "水漏れ",                   // 表示・分類名（Geminiにもこの一覧から選ばせる）
  "policy": "発生箇所・状況確認",        // 対応方針（推奨対応の既定値）
  "keywords": ["水漏れ", "漏水", "トイレ+詰ま"],  // 'A+B' は両方を含む場合に一致
  "urgency": "判定保留",               // 既定の緊急度（高/中/低/判定保留）
  "handling": "担当者確認",            // 既定の対応方法（7種類のいずれか）
  "slots": ["location", "ongoing", "occurrence_time", "area"],  // 聞き取る項目（この順）
  "required": ["location", "ongoing"],                           // 必須項目
  "questions": { "ongoing": "現在も水が漏れ続けていますか？" },     // 質問文の上書き
  "urgency_rules": [                  // 条件で緊急度・対応方法を変更（上から最初に一致したもの）
    { "when": { "flags": ["large_amount"], "slots": { "ongoing": "yes" } },
      "urgency": "高", "handling": "担当者への優先連携" }
  ],
  "group": "water", "rank": 1,        // 同じグループで複数一致したら rank の高い方
  "closing": "（終了時の案内文。省略時は対応方法ごとの共通文）"
}
```

- 水道設備会社の「デモ用対応エリア」は `plumbing.json` の `service_areas` で変更します。
- 分類を追加・変更すると、Gemini への指示と、サーバー側の「許可された分類」の検証にも自動で反映されます。

### 共通ルール（`config/common.json`）

- `emergency.keywords`：火災・ガス漏れ等の緊急ワード（検知すると受付デモを中断し緊急窓口を案内）
- `flags`：水量が多い・被害拡大などの状況語
- `intents`：営業電話・終了・訂正・費用/日時の質問・インジェクション等の判定語
- `slots`：項目の質問文・はい/いいえ判定語
- `locations`：発生箇所の同義語辞書（例：台所→キッチン）
- `replies`：定型の返答文（無言終了・時間切れ・営業電話のお断り等）

---

## 7. 音声設定の変更方法

`config/voice.json` を編集します。

| 項目 | 説明 |
|---|---|
| `voice.rate` / `pitch` / `volume` | 読み上げ速度（0.5〜2）・高さ（0〜2）・音量（0〜1） |
| `voice.preferred_voice_names` | 優先する音声名（上から順に、端末にあるものを使用）。例：Kyoko（Apple）、Google 日本語、Microsoft Nanami |
| `voice.prefer_female` / `female_name_hints` | 女性音声を優先する場合の判定語 |
| `recognition.post_speech_delay_ms` | AI 発話終了から音声認識開始までの待ち時間（スピーカーの残響対策） |
| `waveform.use_mic_level` | マイク入力レベルを実測して波形表示するか |
| `waveform.disable_mic_level_on_ios` | iOS ではマイクの同時使用を避けるため実測を無効化（既定 true） |
| `text_mode.inactivity_seconds` | テキスト入力時の無操作終了秒数（入力中はリセット。既定30秒） |

- 端末に日本語音声がない場合や音声合成が使えない場合は、AI の回答を文字で表示して会話を続けます。
- 波形は、実測できる場合のみ「マイク入力レベル（実測）」と表示し、AI の発話中・実測できない環境では「波形は演出です。実際の音声レベルではありません」と明示します。

---

## 8. 利用制限と無料運用

| 項目 | 初期値 | 実装場所 |
|---|---|---|
| 最大通話時間 | 120秒 | ブラウザのタイマー＋サーバーで通話開始時刻から検証（+15秒猶予） |
| 無言終了 | 10秒 | ブラウザ。**利用者の発話待ちの間だけ**計測（AI発話中・API応答待ち・認識途中は数えない） |
| 1日の利用回数 | 同一セッション3回 | サーバー（`storage/`）。Cookie 削除対策として同一IPは1日10回まで（IPは共有される場合があるため緩め） |
| 1通話のAI処理回数 | 最大10回 | サーバー（セッション内）。簡易シナリオモードでも数える |
| 同時利用数 | 2通話 | サーバー。終了処理されない通話は150秒で自動解放 |
| APIタイムアウト | 10秒 | サーバー（cURL） |
| Gemini 全利用者合計 | 1日200回・1分8回（設定可） | サーバー。到達時・429受信時は簡易シナリオモード |
| リクエスト頻度 | セッション30回/分・IP60回/分 | サーバー |
| 有料API切り替え | 禁止 | 切り替え処理自体が存在しません |
| 録音保存・会話履歴の永続保存 | なし | 会話履歴は通話中のみPHPセッション内に保持し、終了時に破棄 |

利用制限の値は `config/settings.php`（`settings.example.php` をコピー）で変更します。

### 一般公開前に必要なこと

- [ ] Cloudflare Turnstile（無料プラン）を有効化：`.env` の `TURNSTILE_ENABLED=true`・`TURNSTILE_SITE_KEY`・`TURNSTILE_SECRET_KEY`（実装済み。サイトキー未取得のため実サービスでの動作は未確認）
- [ ] `GEMINI_DAILY_REQUEST_CAP` を無料枠の上限より十分小さく設定
- [ ] `APP_SECRET` を設定
- [ ] HTTPS で公開（`.htaccess` で HTTP→HTTPS 転送）
- [ ] Gemini プロジェクトに課金が設定されていないことを再確認

---

## 9. セキュリティ対策の実装内容

| 対策 | 実装 |
|---|---|
| APIキー管理 | `.env`（ドキュメントルート外・`.gitignore` 済み）。PHP のみが読み、ブラウザには送らない。URLではなくヘッダーで送信 |
| 秘密情報の配置 | `src/` `config/` `storage/` `.env` は `public/` の外。誤配置に備え各ディレクトリに `Require all denied` の `.htaccess` |
| 入力値検証 | 業種はホワイトリスト、テキストは200文字・制御文字除去、リクエスト8KB上限、JSON以外は拒否 |
| XSS対策 | AI・利用者の文字列は `textContent` のみで挿入（`innerHTML` 不使用）。CSP（`script-src 'self'`）。APIは `JSON_HEX_TAG` |
| CSRF対策 | セッション固有トークン（`X-CSRF-Token` ヘッダー必須）、`Origin`／`Sec-Fetch-Site` 検証、JSON限定 |
| セッション管理 | `HttpOnly`・`SameSite=Strict`・HTTPS時 `Secure`・`use_strict_mode` |
| 頻度・回数制限 | 前章のとおり（サーバー側） |
| 任意のプロンプト・モデル指定の防止 | モデル名・エンドポイント・システム指示はサーバー設定のみ。ブラウザから送られた値は無視（テストで確認） |
| プロンプトインジェクション対策 | 利用者の発言はシステム指示に混ぜず user ロールのみで送信。AIには実行機能（メール・発信・外部API）を一切与えない。応答は列挙値・文字数・禁止表現で検証し、違反時は簡易シナリオモードへ |
| 捏造防止 | 発生箇所・時期・エリア等は利用者の発言に根拠がない値を破棄 |
| 禁止表現の検出 | 金額、手配・転送の完了表現、訪問の確約、URL、HTML を含む応答は不採用 |
| エラー表示 | 利用者には汎用メッセージのみ。APIの応答本文・キー・内部パスは返さない。ログにも会話内容は残さない |
| 永続保存しない | 音声は扱わない（ブラウザの音声認識が処理）。会話は終了時に破棄。`storage/` にはハッシュ化した識別子と回数のみ |
| アクセス解析 | 会話内容を解析サービスへ送信しない（解析タグ自体を入れていません） |

---

## 10. 利用している外部サービスとデータの取り扱い・費用条件

| サービス | 用途 | 費用 | データの扱い |
|---|---|---|---|
| ブラウザの音声認識（Web Speech API） | 音声→テキスト | 無料（ブラウザ機能） | ブラウザによっては音声がブラウザ提供元のサーバーへ送信されて処理されます（Chrome などはサーバー側で認識する方式）。開始前に画面で案内しています |
| ブラウザの音声合成（SpeechSynthesis） | テキスト→音声 | 無料 | 端末の音声エンジン（一部ブラウザはオンライン音声） |
| Google Gemini API（任意） | 生成AI会話・要約 | 無料枠のみ（課金未設定プロジェクト） | 認識されたテキストと会話履歴が Google に送信されます。開始前に画面で案内しています |
| Cloudflare Turnstile（任意・公開前に推奨） | Bot対策 | 無料プラン | 利用者のブラウザ情報が Cloudflare に送信されます |

### データ保持・利用条件の確認状況（重要）

開発環境から以下の公式ページへ接続できなかったため、**本READMEの作成時点で最新の公式条件を直接確認できていません**。公開前に必ず確認してください。

- Gemini API 利用規約（無料枠＝Unpaid Services でのデータ利用・人による確認の有無、地域・年齢制限）：https://ai.google.dev/gemini-api/terms
- Gemini API 料金・無料枠：https://ai.google.dev/gemini-api/docs/pricing
- Chrome のプライバシーに関するホワイトペーパー（音声認識の扱い）：https://www.google.com/chrome/privacy/whitepaper.html
- Apple のプライバシー（Safari の音声認識・音声入力）：https://www.apple.com/legal/privacy/

一般に、Gemini API の無料枠では送信した内容が Google の製品改善に利用され、人が確認する場合があると案内されてきました。このため本デモでは「実際の氏名・住所・電話番号・契約情報を話さない」よう開始前に案内し、物件名なども架空の名称で試すよう促しています。

ブラウザ互換性の情報は、MDN の公式互換性データ（`@mdn/browser-compat-data` v8.1.13、npm から取得）で確認しました。

---

## 11. テスト

```bash
cd happystate-voice-demo

# ルールエンジン単体テスト（Node 18+、追加パッケージ不要）
node --test tests/js/*.test.mjs

# PHP 単体テスト（依存なし）
php tests/php/run.php

# API 結合テスト（PHPサーバーと擬似Geminiを自動起動）
node --test --test-concurrency=1 tests/integration/*.test.mjs

# ブラウザ E2E（Playwright + Chromium が必要。擬似音声APIを使用）
node --test --test-concurrency=1 tests/e2e/e2e.test.mjs
```

結果は [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md) を参照してください。

**テストの範囲の区別**
- 「擬似音声API」：ブラウザの音声認識・音声合成をテスト用の偽物に置き換えて、画面と会話フローを確認しています。**実際のマイク・音声による会話は確認していません。**
- 「擬似Gemini」：Gemini API の代わりにテスト用サーバーが決まった JSON を返します。**実際の Gemini API への接続は確認していません**（APIキー未提供のため）。

---

## 12. ブラウザ別の動作確認結果

| 環境 | 音声認識 | 音声合成 | 確認状況 |
|---|---|---|---|
| Chromium（Linux・ヘッドレス、Playwright） | 擬似 | 擬似 | 自動テストで画面・会話フロー・代替処理を確認 |
| iPhone 13 / iPhone SE / Pixel 7 の画面サイズ（Chromium でエミュレーション） | 擬似 | 擬似 | 表示崩れ・横スクロールなしを確認（実機・Safari ではない） |
| iPhone Safari | 対応（webkit接頭辞、iOS 14.5+） | 対応 | **実機未確認** |
| Android Chrome | 対応 | 対応 | **実機未確認** |
| macOS Chrome / Windows Chrome | 対応 | 対応 | **実機未確認** |
| macOS Safari | 対応（webkit接頭辞、14.1+） | 対応 | **実機未確認** |
| Microsoft Edge | 対応 | 対応 | **実機未確認** |
| Firefox | MDN データ上は 160 以降で対応 | 対応 | **実機未確認**（非対応版ではテキスト会話モード） |

「対応」は MDN 互換性データ上の対応状況で、実機での動作確認ではありません。実機確認の手順は [docs/TEST_RESULTS.md](docs/TEST_RESULTS.md) にチェックリストとして記載しています。

---

## 13. 既知の不具合と制約

- **実際の音声会話・実際の Gemini 接続は未確認**です（開発環境にマイク・音声認識サービス・APIキーがないため）。公開前に実機確認が必要です。
- Gemini の既定モデルが無料枠の対象かは未確認です（第4章）。
- Web Speech API の音声認識は、ブラウザ・OS・ネットワークによって精度や応答速度が異なります。Chrome 系はインターネット接続が必要です。
- iOS Safari では、音声認識とマイクの同時使用を避けるため、波形はマイクの実測ではなく演出表示になります（ラベルで明示）。
- 半二重方式のため、AI の発話中に話しかけても認識されません（割り込み不可）。
- 一部ブラウザで音声合成の終了イベントが発生しない問題に備え、文字数に応じたタイムアウトで次に進みます。
- 簡易シナリオモードはキーワードと会話状態による判定のため、言い回しによっては分類できない場合があります（2回確認しても分類できない場合は「その他」で一次受付）。
- ミュート中は無言タイマーを止めます（最大通話時間で終了します）。テキスト入力時の無操作終了は、入力時間を考慮して30秒（入力中はリセット）としています。
- 利用回数の管理はセッション＋IPの組み合わせで、厳密な個人識別ではありません。
- PHP ビルトインサーバー（開発用）では `.htaccess` が効かないため、`tools/dev-router.php` で同等のヘッダーを付けています。Apache 上での `.htaccess` の動作は未確認です。
- Cloudflare Turnstile は実装済みですが、サイトキーがないため実サービスでの動作は未確認です。

---

## 14. Xサーバーへの設置手順

> 本番公開・既存サイトへの変更は、ご担当者の判断で実施してください（本開発では実施していません）。

1. **サブドメインまたはサブディレクトリを決める**（例：`demo.happystate.co.jp`、または `https://happystate.co.jp/voice-demo/`）。既存の WordPress には手を加えません。
2. **アプリ本体をドキュメントルートの外に置く**（例）：

   ```
   /home/（サーバーID）/hs-voice-demo/          ← src/ config/ storage/ .env をここに
   /home/（サーバーID）/happystate.co.jp/public_html/voice-demo/   ← public/ の中身をここに
   ```

3. `public_html/voice-demo/api/chat.php` がアプリ本体を見つけられるよう、`public_html/voice-demo/.htaccess` に次の1行を追加します：

   ```apache
   SetEnv HS_APP_ROOT /home/（サーバーID）/hs-voice-demo
   ```

   （`public/` と `src/` を同じ親ディレクトリに置く構成なら不要です）
4. サーバーパネルで PHP バージョンを **8.1 以上**に設定します。
5. `.env` を作成（第5章）し `chmod 600`。`storage/` は PHP から書き込めるように `chmod 700`。
6. **SSL（HTTPS）を有効化**します（無料独自SSL）。マイクは HTTPS でのみ動作します。
7. 一般公開前のチェックリスト（第8章）を確認します。
8. 動作確認：`https://（設置URL）/` を開き、簡易シナリオモードで会話できること → Gemini を設定した場合は「生成AI会話モード（Gemini）」と表示されることを確認。

追加費用：既存のレンタルサーバー内で動作するため、サーバー費用の追加はありません（Node.js 等の常駐プロセス不要）。

---

## 15. 将来的な WordPress 連携方法

今回は独立した Web アプリとして作成し、WordPress への実際のインストールは行っていません。以下の構成で移植できるよう設計しています。

```php
// wp-content/plugins/happystate-voice-demo/happystate-voice-demo.php（移植時のイメージ）
add_shortcode('happystate_voice_demo', function ($atts) {
    $a = shortcode_atts(['industry' => ''], $atts);
    wp_enqueue_style('hsv', plugins_url('assets/css/style.css', __FILE__));
    wp_enqueue_script_module('hsv', plugins_url('assets/js/app.js', __FILE__));
    ob_start();
    // public/index.html の <div class="hs-voice-demo"> 部分をテンプレート化
    include __DIR__ . '/templates/demo.php';   // data-preset-industry と data-endpoint を出力
    return ob_get_clean();
});
```

- `[happystate_voice_demo]`：業種選択から表示
- `[happystate_voice_demo industry="real_estate"]` / `industry="plumbing"`：ルート要素の `data-preset-industry` に業種を出力すると、最初から選択済みで表示されます（`app.js` 実装済み）
- API の URL はルート要素の `data-endpoint` で差し替え可能です（WordPress では REST API ルート、または `admin-ajax.php` 経由で `ConversationService` を呼ぶ形に置き換え）
- CSS はすべて `hsv-` 接頭辞のため、テーマとの衝突を抑えられます
- `.env` の代わりに `wp-config.php` の定数で APIキーを管理することを推奨します

---

## 16. 将来的な音声AI基盤の移行

Retell AI や LiveKit などへ移行する場合も、UI 全体を作り直さずに済むよう分離しています。

| 層 | ファイル | 移行時 |
|---|---|---|
| 音声入力 | `speech-recognition.js`（`onInterim` / `onFinal` / `onError` / `onEnd`） | 同じイベントを発火する実装に差し替え |
| 音声出力 | `speech-synthesis.js`（`speak()` が終了で resolve） | 差し替え |
| 会話処理 | `api-client.js` ⇔ `chat.php` | 外部基盤の Webhook／イベントに置き換え |
| 通話制御 | `conversation.js` | 全二重の基盤では、半二重の待ち合わせ部分を簡略化 |
| 画面・受付情報 | `ui.js` `result.js` `ticket.js` | **そのまま利用** |

※ Retell AI・LiveKit・Twilio・SIP・電話回線は本試作では使用していません（有料のため）。
