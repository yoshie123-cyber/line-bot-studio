<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * HTTP入出力・セッション・CSRF・オリジン検証。
 * エラー応答には内部情報（パス・APIの応答本文・キー等）を含めない。
 */
final class Http
{
    public static function sendJson(int $status, array $payload): never
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        header('X-Content-Type-Options: nosniff');
        header('Referrer-Policy: same-origin');
        header('X-Frame-Options: SAMEORIGIN');
        echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG | JSON_HEX_AMP);
        exit;
    }

    public static function isHttps(): bool
    {
        return (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
            || (($_SERVER['SERVER_PORT'] ?? '') === '443');
    }

    public static function startSession(): void
    {
        if (session_status() === PHP_SESSION_ACTIVE) {
            return;
        }
        ini_set('session.use_strict_mode', '1');
        ini_set('session.use_only_cookies', '1');
        session_name('HSVOICEDEMO');
        session_set_cookie_params([
            'lifetime' => 0,
            'path' => '/',
            'secure' => self::isHttps(),
            'httponly' => true,
            'samesite' => 'Strict',
        ]);
        session_start();
        if (!isset($_SESSION['hs']) || !is_array($_SESSION['hs'])) {
            $_SESSION['hs'] = [];
        }
    }

    /** 同一オリジン（または許可リスト）からのリクエストのみ受け付ける */
    public static function originAllowed(array $allowedOrigins): bool
    {
        $site = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
        if ($site !== '' && !in_array($site, ['same-origin', 'none'], true)) {
            if (!in_array($_SERVER['HTTP_ORIGIN'] ?? '', $allowedOrigins, true)) {
                return false;
            }
        }
        $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
        if ($origin === '') {
            return true;
        }
        $host = $_SERVER['HTTP_HOST'] ?? '';
        $self = (self::isHttps() ? 'https://' : 'http://') . $host;
        return hash_equals($self, $origin) || in_array($origin, $allowedOrigins, true);
    }

    public static function csrfValid(string $expected): bool
    {
        $got = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
        return is_string($got) && $got !== '' && hash_equals($expected, $got);
    }

    /** @return array<string,mixed>|null */
    public static function readJsonBody(int $maxBytes): ?array
    {
        $type = $_SERVER['CONTENT_TYPE'] ?? '';
        if (!str_starts_with(strtolower($type), 'application/json')) {
            return null;
        }
        $len = (int) ($_SERVER['CONTENT_LENGTH'] ?? 0);
        if ($len > $maxBytes) {
            return null;
        }
        $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
        if ($raw === false || strlen($raw) > $maxBytes) {
            return null;
        }
        $data = json_decode($raw, true, 8);
        return is_array($data) ? $data : null;
    }

    public static function clientIp(bool $trustProxy): string
    {
        if ($trustProxy && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            $first = trim(explode(',', (string) $_SERVER['HTTP_X_FORWARDED_FOR'])[0]);
            if (filter_var($first, FILTER_VALIDATE_IP)) {
                return $first;
            }
        }
        return (string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0');
    }

    /** Cloudflare Turnstile のサーバー側検証（無料プラン） */
    public static function turnstileVerifier(string $verifyUrl, string $secret): callable
    {
        return static function (string $token, string $ip) use ($verifyUrl, $secret): bool {
            if ($secret === '') {
                return false;
            }
            $ch = curl_init($verifyUrl);
            if ($ch === false) {
                return false;
            }
            curl_setopt_array($ch, [
                CURLOPT_POST => true,
                CURLOPT_POSTFIELDS => http_build_query(['secret' => $secret, 'response' => $token]),
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_TIMEOUT => 5,
            ]);
            $res = curl_exec($ch);
            curl_close($ch);
            $data = is_string($res) ? json_decode($res, true) : null;
            return is_array($data) && ($data['success'] ?? false) === true;
        };
    }
}
