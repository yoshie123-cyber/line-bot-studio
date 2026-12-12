<?php

declare(strict_types=1);

/**
 * AI電話受付デモ API（唯一の公開エンドポイント）
 *   GET  chat.php?action=init
 *   POST chat.php  {"action":"start"|"message"|"end", ...}  ※ X-CSRF-Token 必須
 *
 * アプリ本体（src/・config/・.env・storage/）はドキュメントルート外に置く。
 * 配置を変える場合は環境変数 HS_APP_ROOT でアプリのルートを指定する。
 */

use HappyState\VoiceDemo\ConversationService;
use HappyState\VoiceDemo\Env;
use HappyState\VoiceDemo\GeminiClient;
use HappyState\VoiceDemo\Http;
use HappyState\VoiceDemo\IndustryConfig;
use HappyState\VoiceDemo\JsonStore;
use HappyState\VoiceDemo\RateLimiter;

$appRoot = getenv('HS_APP_ROOT') ?: ($_SERVER['HS_APP_ROOT'] ?? $_SERVER['REDIRECT_HS_APP_ROOT'] ?? dirname(__DIR__, 2));
require $appRoot . '/src/bootstrap.php';

try {
    $settings = HappyState\VoiceDemo\load_settings();

    if (!Http::originAllowed($settings['security']['allowed_origins'])) {
        Http::sendJson(403, ['error' => 'forbidden']);
    }

    Http::startSession();
    $store = new JsonStore($settings['storage_dir']);
    $limiter = new RateLimiter($store, $settings['limits'], $settings['gemini']);
    $gemini = new GeminiClient(
        // 無料枠専用プロジェクトであることを運用者が確認した場合のみ有効（GEMINI_FREE_TIER_ONLY=yes）
        Env::get('GEMINI_FREE_TIER_ONLY') === 'yes' ? Env::get('GEMINI_API_KEY') : '',
        $settings['gemini'],
    );
    $verifier = $settings['turnstile']['enabled']
        ? Http::turnstileVerifier($settings['turnstile']['verify_url'], Env::get('TURNSTILE_SECRET_KEY'))
        : null;
    $service = new ConversationService(
        $settings,
        $_SESSION['hs'],
        new IndustryConfig($appRoot . '/config'),
        $limiter,
        $gemini,
        $verifier,
    );

    $ipKey = $limiter->key('ip', Http::clientIp((bool) $settings['security']['trust_proxy_headers']));
    if (!$limiter->hitRequest($service->sessionKey(), $ipKey)) {
        Http::sendJson(429, ['error' => 'too_many_requests']);
    }

    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($method === 'GET' && ($_GET['action'] ?? '') === 'init') {
        [$status, $payload] = $service->init();
        session_write_close();
        Http::sendJson($status, $payload);
    }
    if ($method !== 'POST') {
        Http::sendJson(405, ['error' => 'method_not_allowed']);
    }
    if (!Http::csrfValid($service->csrfToken())) {
        Http::sendJson(403, ['error' => 'csrf']);
    }
    $input = Http::readJsonBody((int) $settings['limits']['max_request_bytes']);
    if ($input === null) {
        Http::sendJson(400, ['error' => 'bad_request']);
    }

    [$status, $payload] = match ($input['action'] ?? '') {
        'start' => $service->start($input, $ipKey),
        'message' => $service->message($input),
        'end' => $service->end($input),
        default => [400, ['error' => 'bad_request']],
    };
    session_write_close();
    Http::sendJson($status, $payload);
} catch (\Throwable $e) {
    // 詳細はサーバーログのみに記録（会話内容・キーは記録しない）
    error_log('[hs-voice-demo] ' . get_class($e) . ' at ' . basename($e->getFile()) . ':' . $e->getLine());
    Http::sendJson(500, ['error' => 'server_error']);
}
