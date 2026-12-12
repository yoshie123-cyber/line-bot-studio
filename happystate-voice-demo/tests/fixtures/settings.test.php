<?php
/** テスト用設定：モックGeminiサーバーと短い制限時間を使う */
declare(strict_types=1);

$base = require __DIR__ . '/../../config/settings.example.php';
$base['gemini']['endpoint'] = getenv('HS_TEST_GEMINI_ENDPOINT') ?: 'http://127.0.0.1:8799/v1beta';
$base['gemini']['model'] = 'test-model';
$base['gemini']['timeout_seconds'] = 2;
$base['gemini']['daily_request_cap'] = (int) (getenv('HS_TEST_GEMINI_DAILY_CAP') ?: 200);
$base['gemini']['per_minute_cap'] = 100;
$base['limits']['max_call_seconds'] = (int) (getenv('HS_TEST_MAX_CALL') ?: 120);
$base['limits']['daily_calls_per_session'] = (int) (getenv('HS_TEST_DAILY_SESSION') ?: 3);
$base['limits']['daily_calls_per_ip'] = (int) (getenv('HS_TEST_DAILY_IP') ?: 10);
$base['limits']['max_concurrent_calls'] = (int) (getenv('HS_TEST_CONCURRENT') ?: 2);
return $base;
