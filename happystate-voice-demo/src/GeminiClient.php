<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * Gemini API（generateContent / REST）クライアント。
 *  - APIキーはサーバー側（.env）のみで扱い、ブラウザへは一切返さない。
 *  - 構造化出力：generationConfig.responseMimeType=application/json と responseJsonSchema。
 *    （フィールド名は公式SDK @google/genai 3.9.0 の GenerationConfig 型で確認）
 *  - 失敗時は例外 GeminiException を投げ、呼び出し側が簡易シナリオモードへ切り替える。
 *  - 有料APIや別サービスへの自動切り替えは行わない。
 */
final class GeminiClient
{
    /** @var callable(string,array<int,string>,string,int):array{status:int,body:string,error:?string} */
    private $transport;

    /**
     * @param array<string,mixed> $settings settings['gemini']
     */
    public function __construct(
        private readonly string $apiKey,
        private readonly array $settings,
        ?callable $transport = null,
    ) {
        $this->transport = $transport ?? self::curlTransport(...);
    }

    public function isConfigured(): bool
    {
        return $this->apiKey !== '' && preg_match('/^[A-Za-z0-9_\-.]+$/', (string) $this->settings['model']) === 1;
    }

    /**
     * @param list<array{role:string,text:string}> $history
     * @param array<string,mixed>|null $jsonSchema
     * @return array<string,mixed> モデルが返したJSON（未検証）
     */
    public function generateJson(string $systemInstruction, array $history, ?array $jsonSchema): array
    {
        if (!$this->isConfigured()) {
            throw new GeminiException('not_configured');
        }
        $contents = [];
        foreach ($history as $turn) {
            $contents[] = [
                'role' => $turn['role'] === 'model' ? 'model' : 'user',
                'parts' => [['text' => $turn['text']]],
            ];
        }
        $generationConfig = [
            'responseMimeType' => 'application/json',
            'temperature' => (float) ($this->settings['temperature'] ?? 0.3),
            'maxOutputTokens' => (int) ($this->settings['max_output_tokens'] ?? 1024),
        ];
        if ($jsonSchema !== null && ($this->settings['schema_mode'] ?? 'json_schema') === 'json_schema') {
            $generationConfig['responseJsonSchema'] = $jsonSchema;
        }
        $thinking = (string) ($this->settings['thinking_level'] ?? '');
        if ($thinking !== '' && preg_match('/^[A-Z_]+$/', $thinking)) {
            $generationConfig['thinkingConfig'] = ['thinkingLevel' => $thinking];
        }
        $body = [
            'systemInstruction' => ['parts' => [['text' => $systemInstruction]]],
            'contents' => $contents,
            'generationConfig' => $generationConfig,
        ];

        $url = rtrim((string) $this->settings['endpoint'], '/')
            . '/models/' . rawurlencode((string) $this->settings['model']) . ':generateContent';
        $headers = [
            'Content-Type: application/json',
            'x-goog-api-key: ' . $this->apiKey,
        ];
        $timeout = (int) ($this->settings['timeout_seconds'] ?? 10);
        $res = ($this->transport)($url, $headers, json_encode($body, JSON_UNESCAPED_UNICODE) ?: '{}', $timeout);

        if (($res['error'] ?? null) !== null) {
            throw new GeminiException($res['error'] === 'timeout' ? 'timeout' : 'network');
        }
        $status = (int) $res['status'];
        if ($status === 429) {
            $daily = stripos($res['body'], 'PerDay') !== false || stripos($res['body'], 'per day') !== false;
            throw new GeminiException($daily ? 'quota_daily' : 'quota');
        }
        if ($status === 401 || $status === 403) {
            throw new GeminiException('auth');
        }
        if ($status === 400 || $status === 404) {
            throw new GeminiException('bad_request');
        }
        if ($status < 200 || $status >= 300) {
            throw new GeminiException('unavailable');
        }

        $decoded = json_decode($res['body'], true);
        if (!is_array($decoded)) {
            throw new GeminiException('invalid_response');
        }
        if (isset($decoded['promptFeedback']['blockReason'])) {
            throw new GeminiException('blocked');
        }
        $parts = $decoded['candidates'][0]['content']['parts'] ?? null;
        if (!is_array($parts)) {
            throw new GeminiException('invalid_response');
        }
        $text = '';
        foreach ($parts as $part) {
            if (is_array($part) && empty($part['thought']) && isset($part['text']) && is_string($part['text'])) {
                $text .= $part['text'];
            }
        }
        $text = trim($text);
        // ```json ... ``` で囲まれて返る場合に備える
        if (str_starts_with($text, '```')) {
            $text = preg_replace('/^```(?:json)?\s*|\s*```$/', '', $text) ?? $text;
        }
        if (strlen($text) > 8000) {
            throw new GeminiException('invalid_json');
        }
        $json = json_decode($text, true);
        if (!is_array($json)) {
            throw new GeminiException('invalid_json');
        }
        return $json;
    }

    /**
     * @param array<int,string> $headers
     * @return array{status:int,body:string,error:?string}
     */
    public static function curlTransport(string $url, array $headers, string $body, int $timeout): array
    {
        $ch = curl_init($url);
        if ($ch === false) {
            return ['status' => 0, 'body' => '', 'error' => 'network'];
        }
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_HTTPHEADER => $headers,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_CONNECTTIMEOUT => min(5, $timeout),
            CURLOPT_SSL_VERIFYPEER => true,
            CURLOPT_SSL_VERIFYHOST => 2,
            CURLOPT_FOLLOWLOCATION => false,
        ]);
        $resBody = curl_exec($ch);
        $errno = curl_errno($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($errno === CURLE_OPERATION_TIMEDOUT) {
            return ['status' => 0, 'body' => '', 'error' => 'timeout'];
        }
        if ($errno !== 0 || !is_string($resBody)) {
            return ['status' => 0, 'body' => '', 'error' => 'network'];
        }
        return ['status' => $status, 'body' => $resBody, 'error' => null];
    }
}
