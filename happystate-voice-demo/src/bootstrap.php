<?php

declare(strict_types=1);

/**
 * アプリ共通の初期化。public/api/*.php から読み込む。
 * このディレクトリ(src/)・config/・storage/・.env はドキュメントルートの外に置くこと。
 */

namespace HappyState\VoiceDemo;

ini_set('display_errors', '0');
ini_set('log_errors', '1');
error_reporting(E_ALL);

spl_autoload_register(static function (string $class): void {
    $prefix = __NAMESPACE__ . '\\';
    if (!str_starts_with($class, $prefix)) {
        return;
    }
    $file = __DIR__ . '/' . str_replace('\\', '/', substr($class, strlen($prefix))) . '.php';
    if (is_file($file)) {
        require $file;
    }
});

const APP_ROOT = __DIR__ . '/..';

Env::load(APP_ROOT . '/.env');

/**
 * @return array<string,mixed>
 */
function load_settings(): array
{
    // HS_SETTINGS_FILE：テスト用にサーバー側環境変数で設定ファイルを差し替える（ブラウザからは指定不可）
    $override = Env::get('HS_SETTINGS_FILE');
    $file = $override !== '' && is_file($override)
        ? $override
        : (is_file(APP_ROOT . '/config/settings.php')
            ? APP_ROOT . '/config/settings.php'
            : APP_ROOT . '/config/settings.example.php');
    /** @var array<string,mixed> $settings */
    $settings = require $file;
    $settings['storage_dir'] = Env::get('STORAGE_DIR', APP_ROOT . '/storage');
    date_default_timezone_set((string) ($settings['timezone'] ?? 'Asia/Tokyo'));
    return $settings;
}
