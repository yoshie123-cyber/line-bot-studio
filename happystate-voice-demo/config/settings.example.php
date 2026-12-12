<?php
/**
 * サーバー側設定（秘密情報は含めない。APIキー等は .env で管理）。
 *
 * 使い方：このファイルを config/settings.php にコピーして値を調整してください。
 * settings.php が無い場合はこのファイルの値がそのまま使われます。
 *
 * ※ モデル名・エンドポイント・利用上限はブラウザから変更できません（サーバー側のみ）。
 */

declare(strict_types=1);

use HappyState\VoiceDemo\Env;

return [
    'timezone' => 'Asia/Tokyo',

    'gemini' => [
        // 公式SDK(@google/genai 3.9.0)のモデル一覧に掲載の軽量モデル。
        // 無料枠の対象かどうかは https://ai.google.dev/gemini-api/docs/pricing の
        // 「Free Tier」欄で必ず確認し、必要に応じて .env の GEMINI_MODEL で変更してください。
        'model' => Env::get('GEMINI_MODEL', 'gemini-3.5-flash-lite'),
        'endpoint' => 'https://generativelanguage.googleapis.com/v1beta',
        'timeout_seconds' => 10,
        // json_schema: generationConfig.responseJsonSchema を送る / mime_only: JSON指定のみ（スキーマ非対応時）
        'schema_mode' => Env::get('GEMINI_SCHEMA_MODE', 'json_schema'),
        // 空文字なら thinkingConfig を送らない。例：MINIMAL / LOW（モデルが対応している場合のみ）
        'thinking_level' => Env::get('GEMINI_THINKING_LEVEL', ''),
        'temperature' => 0.3,
        'max_output_tokens' => 1024,
        // 全利用者合計の上限（無料枠の上限より十分小さく設定する）
        'daily_request_cap' => (int) Env::get('GEMINI_DAILY_REQUEST_CAP', '200'),
        'per_minute_cap' => (int) Env::get('GEMINI_PER_MINUTE_CAP', '8'),
        // 429 を受けたときに API 利用を止める秒数（1日上限の 429 は翌日まで停止）
        'cooldown_seconds_on_429' => 120,
        'cooldown_seconds_on_auth_error' => 600,
    ],

    'limits' => [
        'max_call_seconds' => 120,
        'silence_seconds' => 10,
        'max_turns_per_call' => 10,
        'daily_calls_per_session' => 3,
        // IPアドレスは共有される場合があるため、セッション上限より緩めに設定
        'daily_calls_per_ip' => 10,
        'max_concurrent_calls' => 2,
        'requests_per_minute_per_session' => 30,
        'requests_per_minute_per_ip' => 60,
        'max_user_text_chars' => 200,
        'max_request_bytes' => 8192,
    ],

    // Cloudflare Turnstile（無料プラン）。一般公開前に有効化を推奨。
    'turnstile' => [
        'enabled' => Env::get('TURNSTILE_ENABLED', 'false') === 'true',
        'site_key' => Env::get('TURNSTILE_SITE_KEY', ''),
        'verify_url' => 'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    ],

    'security' => [
        // 空なら同一オリジンのみ許可。別ドメインに埋め込む場合のみ列挙（例：'https://happystate.co.jp'）
        'allowed_origins' => array_values(array_filter(array_map('trim', explode(',', Env::get('ALLOWED_ORIGINS', ''))))),
        // リバースプロキシ配下で X-Forwarded-For を信頼する場合のみ true
        'trust_proxy_headers' => Env::get('TRUST_PROXY_HEADERS', 'false') === 'true',
    ],

    'contact_url' => 'https://happystate.co.jp/contact',
];
