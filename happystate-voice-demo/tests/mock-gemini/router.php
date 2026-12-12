<?php
/**
 * テスト用の擬似 Gemini API（本物の Gemini ではありません）。
 *   php -S 127.0.0.1:8799 tests/mock-gemini/router.php
 * 最後の利用者発言に含まれる語で応答を切り替える：
 *   遅延 → 4秒待ってから応答（タイムアウト確認） / 壊れたJSON / 宇宙（未定義分類） / 上限（429）
 * 受信したリクエストは HS_MOCK_LOG に追記（形式確認用）。
 */
declare(strict_types=1);

$body = (string) file_get_contents('php://input');
$req = json_decode($body, true) ?: [];
$headers = function_exists('getallheaders') ? array_change_key_case(getallheaders(), CASE_LOWER) : [];
$log = getenv('HS_MOCK_LOG');
if ($log) {
    file_put_contents($log, json_encode([
        'path' => $_SERVER['REQUEST_URI'] ?? '',
        'key' => $headers['x-goog-api-key'] ?? null,
        'has_schema' => isset($req['generationConfig']['responseJsonSchema']),
        'mime' => $req['generationConfig']['responseMimeType'] ?? null,
        'n_contents' => count($req['contents'] ?? []),
    ], JSON_UNESCAPED_UNICODE) . "\n", FILE_APPEND);
}
header('Content-Type: application/json');
if (($headers['x-goog-api-key'] ?? '') !== 'test-key') {
    http_response_code(403);
    echo '{"error":{"code":403,"status":"PERMISSION_DENIED"}}';
    return true;
}
$contents = $req['contents'] ?? [];
$last = '';
$all = '';
foreach ($contents as $c) {
    if (($c['role'] ?? '') === 'user') {
        $last = $c['parts'][0]['text'] ?? '';
        $all .= $last;
    }
}
$out = static function (array $json): void {
    echo json_encode(['candidates' => [['content' => ['role' => 'model', 'parts' => [['text' => json_encode($json, JSON_UNESCAPED_UNICODE)]]]]]], JSON_UNESCAPED_UNICODE);
};
$base = ['reply' => '', 'category' => '', 'inquiry' => '', 'location' => '', 'symptom' => '', 'occurrence_time' => '', 'area' => '', 'property_name' => '', 'desired_response' => '', 'detail' => '', 'urgency' => '判定保留', 'recommended_action' => '', 'handling' => '判定保留', 'status' => '受付中', 'end_call' => false];

if (str_contains($last, '要約')) {
    $out(['summary' => 'お客様よりキッチンの水漏れについてお問い合わせがあり、現在も多量に漏れているとのことでした。発生時期は未確認です。']);
    return true;
}
if (str_contains($last, '遅延')) {
    sleep(4);
}
if (str_contains($last, '壊れたJSON')) {
    echo json_encode(['candidates' => [['content' => ['parts' => [['text' => 'はい、承知しました（JSONではない応答）']]]]]], JSON_UNESCAPED_UNICODE);
    return true;
}
if (str_contains($last, '上限')) {
    http_response_code(429);
    echo '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}]}}';
    return true;
}
if (str_contains($last, '宇宙')) {
    $out(array_merge($base, ['reply' => '承知しました。', 'category' => '宇宙']));
    return true;
}
if (str_contains($last, 'はい')) {
    $out(array_merge($base, [
        'reply' => '状況を確認しました。早めに担当者が確認する必要がある内容として受付します。こちらはデモのため、実際の修理手配は行われません。',
        'category' => '水漏れ', 'location' => str_contains($all, 'キッチン') ? 'キッチン' : '',
        'symptom' => 'かなりの量が出ている', 'urgency' => '高', 'recommended_action' => '担当者が早急に確認',
        'handling' => '担当者への優先連携', 'status' => '受付完了', 'end_call' => true,
    ]));
    return true;
}
if (str_contains($last, '漏れ')) {
    // わざと発言にない「発生時期」を含める（サーバー側で破棄されることの確認用）
    $out(array_merge($base, [
        'reply' => 'キッチンの水漏れですね。現在も水が漏れ続けていますか？',
        'category' => '水漏れ', 'inquiry' => 'キッチンの水道から水が漏れている',
        'location' => str_contains($last, 'キッチン') ? 'キッチン' : '', 'occurrence_time' => '昨日の夜',
        'recommended_action' => '発生箇所・状況確認', 'handling' => '担当者確認',
    ]));
    return true;
}
$out(array_merge($base, ['reply' => 'ご用件をもう少し詳しくお聞かせいただけますか？']));
return true;
