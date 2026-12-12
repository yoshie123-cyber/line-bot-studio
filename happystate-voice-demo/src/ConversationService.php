<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * 通話（会話）単位の処理。
 *  init    : CSRFトークン・業種設定・利用制限の取得
 *  start   : 通話開始（1日の回数・同時通話数・Bot対策を確認）
 *  message : 1発話の処理（Gemini 利用可なら生成AI、不可ならクライアントのルールエンジンへ）
 *  end     : 通話終了（要約生成・同時通話枠の解放・会話履歴の破棄）
 *
 * 会話履歴はPHPセッション内に通話中のみ保持し、終了時に破棄する（永続保存しない）。
 */
final class ConversationService
{
    private const LATE_GRACE_SECONDS = 15;

    /** @var callable(string,string):bool|null */
    private $turnstileVerifier;

    /**
     * @param array<string,mixed> $settings
     * @param array<string,mixed> $session  $_SESSION['hs'] への参照
     */
    public function __construct(
        private readonly array $settings,
        private array &$session,
        private readonly IndustryConfig $config,
        private readonly RateLimiter $limiter,
        private readonly GeminiClient $gemini,
        ?callable $turnstileVerifier = null,
    ) {
        $this->turnstileVerifier = $turnstileVerifier;
        $this->session['csrf'] ??= bin2hex(random_bytes(32));
        $this->session['uid'] ??= bin2hex(random_bytes(16));
    }

    public function csrfToken(): string
    {
        return (string) $this->session['csrf'];
    }

    public function sessionKey(): string
    {
        return $this->limiter->key('session', (string) $this->session['uid']);
    }

    /** @return array{0:int,1:array<string,mixed>} */
    public function init(): array
    {
        $limits = $this->settings['limits'];
        $ts = $this->settings['turnstile'];
        $industries = [];
        foreach (array_keys(IndustryConfig::INDUSTRIES) as $id) {
            $industries[$id] = $this->config->industry($id);
        }
        return [200, [
            'csrf' => $this->csrfToken(),
            'common' => $this->config->common(),
            'voice' => $this->config->voice(),
            'industries' => $industries,
            'limits' => [
                'max_call_seconds' => (int) $limits['max_call_seconds'],
                'silence_seconds' => (int) $limits['silence_seconds'],
                'max_turns_per_call' => (int) $limits['max_turns_per_call'],
                'daily_calls_per_session' => (int) $limits['daily_calls_per_session'],
                'max_user_text_chars' => (int) $limits['max_user_text_chars'],
            ],
            'remaining_calls' => $this->limiter->remainingCalls($this->sessionKey()),
            'gemini_available' => $this->gemini->isConfigured() && $this->limiter->geminiAvailable(),
            'turnstile' => [
                'enabled' => (bool) $ts['enabled'],
                'site_key' => (bool) $ts['enabled'] ? (string) $ts['site_key'] : '',
            ],
            'contact_url' => (string) $this->settings['contact_url'],
        ]];
    }

    /**
     * @param array<string,mixed> $input
     * @return array{0:int,1:array<string,mixed>}
     */
    public function start(array $input, string $ipKey): array
    {
        $industry = $input['industry'] ?? null;
        if (!IndustryConfig::isValidIndustry($industry)) {
            return [400, ['error' => 'bad_request']];
        }
        // 前の通話が終了処理されずに残っていれば枠を解放する
        if (!empty($this->session['call']) && empty($this->session['call']['ended'])) {
            $this->limiter->endCall((string) $this->session['call']['id']);
        }
        if ($this->settings['turnstile']['enabled']) {
            $token = $input['turnstile_token'] ?? '';
            if (!is_string($token) || $token === '' || strlen($token) > 2048 || $this->turnstileVerifier === null
                || !($this->turnstileVerifier)($token, $ipKey)) {
                return [403, ['error' => 'bot_check_failed']];
            }
        }
        $callId = bin2hex(random_bytes(16));
        $res = $this->limiter->startCall($this->sessionKey(), $ipKey, $callId);
        if (!$res['ok']) {
            return [429, ['error' => $res['reason']]];
        }
        $useGemini = $this->gemini->isConfigured() && $this->limiter->geminiAvailable();
        $this->session['call'] = [
            'id' => $callId,
            'industry' => $industry,
            'started_at' => $this->limiter->now(),
            'turns' => 0,
            'engine' => $useGemini ? 'gemini' : 'rules',
            'history' => [],
            'ticket' => self::emptyTicket($this->config->industry($industry)),
            'ended' => false,
        ];
        return [200, [
            'call_id' => $callId,
            'engine' => $useGemini ? 'gemini' : 'rules',
            'reason' => $useGemini ? null : ($this->gemini->isConfigured() ? 'quota' : 'not_configured'),
            'remaining_calls' => $res['remaining'],
            'max_turns' => (int) $this->settings['limits']['max_turns_per_call'],
        ]];
    }

    /**
     * @param array<string,mixed> $input
     * @return array{0:int,1:array<string,mixed>}
     */
    public function message(array $input): array
    {
        $call = &$this->session['call'];
        $check = $this->checkCall($input);
        if ($check !== null) {
            return $check;
        }
        $text = $input['text'] ?? null;
        if (!is_string($text)) {
            return [400, ['error' => 'bad_request']];
        }
        $text = ResponseValidator::cleanText($text);
        $max = (int) $this->settings['limits']['max_user_text_chars'];
        if ($text === '') {
            return [400, ['error' => 'bad_request']];
        }
        if (mb_strlen($text) > $max) {
            $text = mb_substr($text, 0, $max);
        }
        $maxTurns = (int) $this->settings['limits']['max_turns_per_call'];
        if ((int) $call['turns'] >= $maxTurns) {
            return [429, ['error' => 'turn_limit']];
        }
        $call['turns'] = (int) $call['turns'] + 1;
        $turnsLeft = $maxTurns - (int) $call['turns'];

        if ($call['engine'] !== 'gemini') {
            return [200, ['engine' => 'rules', 'turns_left' => $turnsLeft]];
        }
        if (!$this->limiter->acquireGemini()) {
            return $this->switchToRules('quota', $turnsLeft);
        }

        $industry = $this->config->industry((string) $call['industry']);
        $call['history'][] = ['role' => 'user', 'text' => $text];
        try {
            $raw = $this->gemini->generateJson(
                PromptBuilder::turnInstruction($industry, $call['ticket'], (int) $call['turns'], $maxTurns),
                $call['history'],
                $this->validator()->jsonSchema(),
            );
        } catch (GeminiException $e) {
            $this->handleGeminiFailure($e->getMessage());
            return $this->switchToRules(self::publicReason($e->getMessage()), $turnsLeft);
        }

        $userText = implode("\n", array_map(
            static fn (array $t): string => $t['text'],
            array_filter($call['history'], static fn (array $t): bool => $t['role'] === 'user')
        ));
        $v = $this->validator()->validateTurn($raw, $call['ticket'], $userText);
        if (!$v['ok']) {
            error_log('[hs-voice-demo] gemini response rejected: ' . ($v['reason'] ?? 'unknown'));
            return $this->switchToRules('invalid', $turnsLeft);
        }
        $call['ticket'] = $v['ticket'];
        $call['history'][] = ['role' => 'model', 'text' => $v['reply']];
        $endCall = $v['end_call'] || $turnsLeft <= 0;
        if ($turnsLeft <= 0 && !$v['end_call'] && $call['ticket']['status'] === '受付中') {
            $call['ticket']['status'] = '受付未完了';
        }
        return [200, [
            'engine' => 'gemini',
            'reply' => $v['reply'],
            'ticket' => $call['ticket'],
            'end_call' => $endCall,
            'turns_left' => $turnsLeft,
        ]];
    }

    /**
     * @param array<string,mixed> $input
     * @return array{0:int,1:array<string,mixed>}
     */
    public function end(array $input): array
    {
        $call = &$this->session['call'];
        if (empty($call) || !is_string($input['call_id'] ?? null) || !hash_equals((string) $call['id'], $input['call_id'])) {
            return [409, ['error' => 'no_active_call']];
        }
        if (!empty($call['ended'])) {
            return [200, ['summary' => null, 'summary_source' => 'template']];
        }
        $summary = null;
        $source = 'template';
        $hasDialogue = count($call['history']) >= 2;
        if ($call['engine'] === 'gemini' && $hasDialogue && $this->limiter->acquireGemini()) {
            try {
                $industry = $this->config->industry((string) $call['industry']);
                $raw = $this->gemini->generateJson(
                    PromptBuilder::summaryInstruction($industry, $call['ticket']),
                    array_merge($call['history'], [['role' => 'user', 'text' => '（通話終了。上記の会話の要約をJSONで出力してください）']]),
                    $this->validator()->summarySchema(),
                );
                $v = $this->validator()->validateSummary($raw);
                if ($v['ok']) {
                    $summary = $v['summary'];
                    $source = 'gemini';
                }
            } catch (GeminiException $e) {
                $this->handleGeminiFailure($e->getMessage());
            }
        }
        $this->limiter->endCall((string) $call['id']);
        $ticket = $call['engine'] === 'gemini' ? $call['ticket'] : null;
        // 会話履歴はここで破棄（永続保存しない）
        $call['history'] = [];
        $call['ticket'] = [];
        $call['ended'] = true;
        return [200, ['summary' => $summary, 'summary_source' => $source, 'ticket' => $ticket]];
    }

    /** @return array{0:int,1:array<string,mixed>}|null */
    private function checkCall(array $input): ?array
    {
        $call = $this->session['call'] ?? null;
        if (empty($call) || !is_string($input['call_id'] ?? null) || !hash_equals((string) $call['id'], $input['call_id'])) {
            return [409, ['error' => 'no_active_call']];
        }
        if (!empty($call['ended'])) {
            return [409, ['error' => 'call_ended']];
        }
        $limit = (int) $this->settings['limits']['max_call_seconds'] + self::LATE_GRACE_SECONDS;
        if ($this->limiter->now() - (int) $call['started_at'] > $limit) {
            return [409, ['error' => 'time_limit']];
        }
        return null;
    }

    /** @return array{0:int,1:array<string,mixed>} */
    private function switchToRules(string $reason, int $turnsLeft): array
    {
        $this->session['call']['engine'] = 'rules';
        return [200, [
            'engine' => 'rules',
            'switched' => true,
            'reason' => $reason,
            'ticket' => $this->session['call']['ticket'],
            'turns_left' => $turnsLeft,
        ]];
    }

    private function handleGeminiFailure(string $code): void
    {
        error_log('[hs-voice-demo] gemini unavailable: ' . $code);
        $g = $this->settings['gemini'];
        match ($code) {
            'quota_daily' => $this->limiter->blockGemini(0, true),
            'quota' => $this->limiter->blockGemini((int) $g['cooldown_seconds_on_429']),
            'auth', 'bad_request' => $this->limiter->blockGemini((int) $g['cooldown_seconds_on_auth_error']),
            default => null,
        };
    }

    private static function publicReason(string $code): string
    {
        return match ($code) {
            'quota', 'quota_daily' => 'quota',
            'timeout' => 'timeout',
            'invalid_json', 'invalid_response', 'blocked' => 'invalid',
            'not_configured' => 'not_configured',
            default => 'unavailable',
        };
    }

    private ?ResponseValidator $validatorInstance = null;

    private function validator(): ResponseValidator
    {
        $industry = (string) ($this->session['call']['industry'] ?? 'plumbing');
        return $this->validatorInstance ??= new ResponseValidator(
            $this->config->categoryLabels($industry),
            $this->config->locationSynonyms(),
        );
    }

    /** @param array<string,mixed> $industry @return array<string,mixed> */
    public static function emptyTicket(array $industry): array
    {
        return [
            'industry' => $industry['id'],
            'industry_label' => $industry['label'],
            'category' => null,
            'inquiry' => null,
            'location' => null,
            'symptom' => null,
            'occurrence_time' => null,
            'area' => null,
            'property_name' => null,
            'desired_response' => null,
            'detail' => null,
            'other_requests' => [],
            'urgency' => '判定保留',
            'recommended_action' => null,
            'handling' => '判定保留',
            'transfer_required' => null,
            'status' => '受付中',
            'summary' => null,
        ];
    }
}
