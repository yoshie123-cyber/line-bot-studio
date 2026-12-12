<?php
/**
 * ローカル確認用ルーター（PHP ビルトインサーバー用。本番では使わない）
 *   php -S 127.0.0.1:8080 -t public tools/dev-router.php
 * 本番（Apache/Xserver）では public/.htaccess が同じヘッダーを付与する。
 */
$path = (string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH);
if (preg_match('#/\.|\.(?:env|json|md|log|ini|lock)$#i', $path) && !str_starts_with($path, '/api/')) {
    http_response_code(404);
    echo 'Not Found';
    return true;
}
header("Content-Security-Policy: default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; img-src 'self' data:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('Permissions-Policy: microphone=(self), camera=(), geolocation=()');
header('X-Frame-Options: SAMEORIGIN');

if (str_starts_with($path, '/api/')) {
    return false; // PHP を実行
}
// 静的ファイル（ビルトインサーバーは return false だと上記ヘッダーを付けないため自前で配信）
$root = realpath(__DIR__ . '/../public');
$file = realpath($root . ($path === '/' ? '/index.html' : $path));
if ($file === false || !str_starts_with($file, $root) || !is_file($file)) {
    http_response_code(404);
    echo 'Not Found';
    return true;
}
$types = ['html' => 'text/html; charset=utf-8', 'css' => 'text/css; charset=utf-8', 'js' => 'text/javascript; charset=utf-8', 'svg' => 'image/svg+xml', 'png' => 'image/png', 'ico' => 'image/x-icon'];
$ext = strtolower(pathinfo($file, PATHINFO_EXTENSION));
header('Content-Type: ' . ($types[$ext] ?? 'application/octet-stream'));
header('Cache-Control: no-cache');
readfile($file);
return true;
