<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * Gemini の構造化出力を検証し、受付情報（チケット）へ反映する。
 *  - 形式・型・許可された分類/列挙値・文字数を検証
 *  - 禁止事項（金額の確定、手配・転送の完了表現、URL など）を含む応答は不採用
 *  - お客様の発言に根拠のない項目値は破棄（未確認＝null のまま）
 *  - 以前に聞き取った値は維持し、訂正された値のみ上書き
 * 列挙値は public/assets/js/ticket.js と一致させること。
 */
final class ResponseValidator
{
    public const URGENCY = ['高', '中', '低', '判定保留'];
    public const HANDLING = ['AI対応完結', '担当者への優先連携', '担当者確認', '折り返し対応の検討', '指定窓口への案内', '対応不要', '判定保留'];
    public const STATUS = ['受付中', '受付完了', '受付未完了', '緊急案内（デモ中断）'];

    public const MAX_REPLY = 120;
    public const MAX_FIELD = 60;
    public const MAX_SUMMARY = 300;

    /** 根拠チェックの対象項目と必要な一致率（2文字単位） */
    private const GROUNDED_FIELDS = [
        'location' => 0.5,
        'occurrence_time' => 0.5,
        'area' => 0.5,
        'property_name' => 0.5,
        'desired_response' => 0.3,
        'detail' => 0.3,
        'inquiry' => 0.3,
        'symptom' => 0.25,
    ];

    private const FORBIDDEN_REPLY = [
        '/[0-9０-９][0-9０-９,，]*\s*(?:円|万円)/u',          // 金額の提示
        '/https?:\/\//i',                                   // URL
        '/<[a-z\/!]/i',                                     // HTML
        '/(?:手配(?:いた)?しました|手配いたします|手配します)/u',
        '/(?:転送(?:いた)?しました|お(?:つな|繋)ぎ(?:いた)?しました|おつなぎします|お繋ぎします|お電話をおつなぎ)/u',
        '/(?:お伺いします|伺います(?!か)|訪問(?:いた)?します|向かわせます|向かいます)/u',
        '/(?:お約束します|確約(?:します|いたします)|確定(?:しました|いたしました))/u',
        '/(?:解約を(?:承りました|受け付けました|確定)|値下げを(?:承認|承りました))/u',
        '/(?:メールを送信しました|ご連絡いたしました|連絡しました)/u',
    ];

    /**
     * @param list<string> $categoryLabels 業種の許可分類
     * @param array<string,list<string>> $locationSynonyms
     */
    public function __construct(
        private readonly array $categoryLabels,
        private readonly array $locationSynonyms = [],
    ) {
    }

    /** Gemini に渡す JSON Schema（未確認は空文字で返させ、サーバー側で null に変換） */
    public function jsonSchema(): array
    {
        $str = static fn (string $desc): array => ['type' => 'string', 'description' => $desc];
        return [
            'type' => 'object',
            'properties' => [
                'reply' => $str('お客様への次の発話。丁寧な日本語で1〜2文、120文字以内。質問は1つまで。'),
                'category' => ['type' => 'string', 'enum' => array_merge([''], $this->categoryLabels), 'description' => '問い合わせ分類。判断できなければ空文字。'],
                'inquiry' => $str('問い合わせ内容の要約（お客様の発言に基づく）。不明なら空文字。'),
                'location' => $str('発生箇所。お客様が述べた場合のみ。不明なら空文字。'),
                'symptom' => $str('発生状況。お客様が述べた事実のみ。不明なら空文字。'),
                'occurrence_time' => $str('発生時期。お客様が述べた場合のみ。不明なら空文字。'),
                'area' => $str('エリア（市区町村程度）。お客様が述べた場合のみ。不明なら空文字。'),
                'property_name' => $str('物件名（架空）。お客様が述べた場合のみ。不明なら空文字。'),
                'desired_response' => $str('お客様が希望する対応。述べた場合のみ。不明なら空文字。'),
                'detail' => $str('その他の補足。不明なら空文字。'),
                'urgency' => ['type' => 'string', 'enum' => self::URGENCY, 'description' => '暫定の緊急度。根拠が足りなければ判定保留。'],
                'recommended_action' => $str('業務ルールに基づく推奨対応（短く）。'),
                'handling' => ['type' => 'string', 'enum' => self::HANDLING, 'description' => '本番環境で想定される対応方法。'],
                'status' => ['type' => 'string', 'enum' => self::STATUS],
                'end_call' => ['type' => 'boolean', 'description' => '受付に必要な情報がそろった、または終了すべき場合 true。'],
            ],
            'required' => ['reply', 'category', 'inquiry', 'location', 'symptom', 'occurrence_time', 'area', 'property_name', 'desired_response', 'detail', 'urgency', 'recommended_action', 'handling', 'status', 'end_call'],
        ];
    }

    public function summarySchema(): array
    {
        return [
            'type' => 'object',
            'properties' => [
                'summary' => ['type' => 'string', 'description' => '通話要約。300文字以内。会話にない内容は書かない。'],
            ],
            'required' => ['summary'],
        ];
    }

    /**
     * @param array<string,mixed> $raw Gemini のJSON
     * @param array<string,mixed> $prevTicket 直前までの受付情報
     * @param string $userText これまでのお客様の発言（根拠チェック用）
     * @return array{ok:bool, reason?:string, reply?:string, ticket?:array<string,mixed>, end_call?:bool, removed?:list<string>}
     */
    public function validateTurn(array $raw, array $prevTicket, string $userText): array
    {
        $reply = $raw['reply'] ?? null;
        if (!is_string($reply)) {
            return ['ok' => false, 'reason' => 'reply_type'];
        }
        foreach (self::FORBIDDEN_REPLY as $re) {
            if (preg_match($re, $reply)) {
                return ['ok' => false, 'reason' => 'reply_forbidden'];
            }
        }
        $reply = self::cleanText($reply);
        if ($reply === '' || mb_strlen($reply) > self::MAX_REPLY) {
            return ['ok' => false, 'reason' => 'reply_length'];
        }
        if (!is_bool($raw['end_call'] ?? null)) {
            return ['ok' => false, 'reason' => 'end_call_type'];
        }

        $category = $raw['category'] ?? '';
        if (!is_string($category)) {
            return ['ok' => false, 'reason' => 'category_type'];
        }
        $category = trim($category);
        if ($category !== '' && !in_array($category, $this->categoryLabels, true)) {
            return ['ok' => false, 'reason' => 'category_unknown'];
        }
        foreach (['urgency' => self::URGENCY, 'handling' => self::HANDLING, 'status' => self::STATUS] as $k => $allowed) {
            if (!is_string($raw[$k] ?? null) || !in_array($raw[$k], $allowed, true)) {
                return ['ok' => false, 'reason' => $k . '_invalid'];
            }
        }

        $ticket = $prevTicket;
        $removed = [];
        $userNorm = self::normalize($userText);
        $fields = ['inquiry', 'location', 'symptom', 'occurrence_time', 'area', 'property_name', 'desired_response', 'detail', 'recommended_action'];
        foreach ($fields as $f) {
            $v = $raw[$f] ?? '';
            if ($v !== null && !is_string($v)) {
                return ['ok' => false, 'reason' => $f . '_type'];
            }
            $v = self::cleanText((string) $v);
            if (mb_strlen($v) > self::MAX_FIELD) {
                return ['ok' => false, 'reason' => $f . '_length'];
            }
            if ($v === '' || in_array($v, ['未確認', '不明', 'null', 'なし'], true)) {
                // 未確認：以前に聞き取った値は維持する
                continue;
            }
            if (isset(self::GROUNDED_FIELDS[$f]) && !$this->isGrounded($f, $v, $userNorm)) {
                $removed[] = $f;
                continue;
            }
            $ticket[$f] = $v;
        }
        if ($category !== '') {
            $ticket['category'] = $category;
        }
        $ticket['urgency'] = $ticket['category'] ? $raw['urgency'] : '判定保留';
        $ticket['handling'] = $raw['handling'];
        $ticket['transfer_required'] = self::transferFromHandling($raw['handling']);
        $ticket['status'] = $raw['status'];
        if ($raw['end_call'] === true && $ticket['status'] === '受付中') {
            $ticket['status'] = $ticket['category'] ? '受付完了' : '受付未完了';
        }

        return ['ok' => true, 'reply' => $reply, 'ticket' => $ticket, 'end_call' => $raw['end_call'], 'removed' => $removed];
    }

    /** @return array{ok:bool, summary?:string, reason?:string} */
    public function validateSummary(array $raw): array
    {
        $s = $raw['summary'] ?? null;
        if (!is_string($s)) {
            return ['ok' => false, 'reason' => 'summary_type'];
        }
        $s = self::cleanText($s);
        if ($s === '' || mb_strlen($s) > self::MAX_SUMMARY) {
            return ['ok' => false, 'reason' => 'summary_length'];
        }
        if (preg_match('/https?:\/\/|<[a-z\/!]/i', $s)) {
            return ['ok' => false, 'reason' => 'summary_forbidden'];
        }
        return ['ok' => true, 'summary' => $s];
    }

    public static function transferFromHandling(string $handling): ?bool
    {
        return match ($handling) {
            '担当者への優先連携', '担当者確認', '折り返し対応の検討' => true,
            'AI対応完結', '対応不要', '指定窓口への案内' => false,
            default => null,
        };
    }

    /** 制御文字・タグ記号の除去と前後空白の削除（HTMLとして扱わない前提でも念のため） */
    public static function cleanText(string $s): string
    {
        $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $s) ?? '';
        $s = str_replace(["\r\n", "\r", "\n"], ' ', $s);
        $s = str_replace(['<', '>'], ['＜', '＞'], $s);
        return trim($s);
    }

    public static function normalize(string $s): string
    {
        if (class_exists(\Normalizer::class)) {
            $s = \Normalizer::normalize($s, \Normalizer::FORM_KC) ?: $s;
        }
        $s = mb_strtolower($s);
        return preg_replace('/[\s\x{3000}、。，．,.!！?？「」『』…〜～]/u', '', $s) ?? $s;
    }

    private function isGrounded(string $field, string $value, string $userNorm): bool
    {
        $v = self::normalize($value);
        if ($v === '' || $userNorm === '') {
            return false;
        }
        if (str_contains($userNorm, $v)) {
            return true;
        }
        if ($field === 'location') {
            foreach ($this->locationSynonyms as $label => $syns) {
                if (str_contains($v, self::normalize((string) $label)) || str_contains(self::normalize((string) $label), $v)) {
                    foreach ($syns as $syn) {
                        if (str_contains($userNorm, self::normalize((string) $syn))) {
                            return true;
                        }
                    }
                }
            }
        }
        $need = self::GROUNDED_FIELDS[$field] ?? 0.5;
        $chars = mb_str_split($v);
        if (count($chars) < 2) {
            return str_contains($userNorm, $v);
        }
        $hit = 0;
        $total = 0;
        for ($i = 0; $i < count($chars) - 1; $i++) {
            $total++;
            if (str_contains($userNorm, $chars[$i] . $chars[$i + 1])) {
                $hit++;
            }
        }
        return $total > 0 && ($hit / $total) >= $need;
    }
}
