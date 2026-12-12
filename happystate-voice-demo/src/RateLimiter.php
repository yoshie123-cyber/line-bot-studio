<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * サーバー側の利用制限。
 *  - 1日の通話回数：セッション単位＋IP単位（IPは共有があり得るため緩め）
 *  - 同時通話数
 *  - 1分あたりのリクエスト数（セッション／IP）
 *  - Gemini API の全利用者合計の1日上限・1分上限・429受信時の停止
 * 識別子はソルト付きハッシュで保存し、日付が変わると回数はリセットされる。
 */
final class RateLimiter
{
    private const STORE = 'limits';

    /** @var callable():int */
    private $clock;

    /**
     * @param array<string,mixed> $limits settings['limits']
     * @param array<string,mixed> $gemini settings['gemini']
     */
    public function __construct(
        private readonly JsonStore $store,
        private readonly array $limits,
        private readonly array $gemini,
        ?callable $clock = null,
    ) {
        $this->clock = $clock ?? static fn (): int => time();
    }

    public function now(): int
    {
        return ($this->clock)();
    }

    public function key(string $kind, string $raw): string
    {
        return substr(hash_hmac('sha256', $kind . '|' . $raw, $this->store->secret()), 0, 32);
    }

    /** @param array<string,mixed> $d @return array<string,mixed> */
    private function rollover(array $d): array
    {
        $today = date('Ymd', $this->now());
        if (($d['date'] ?? '') !== $today) {
            $d['date'] = $today;
            $d['sessions'] = [];
            $d['ips'] = [];
            $d['gemini_day'] = 0;
        }
        $d['active'] = array_filter(
            (array) ($d['active'] ?? []),
            fn ($exp): bool => (int) $exp > $this->now()
        );
        $d['rpm'] = array_filter(
            (array) ($d['rpm'] ?? []),
            fn ($v): bool => is_array($v) && (int) ($v['t'] ?? 0) > $this->now() - 60
        );
        $d['gemini_minute'] = array_values(array_filter(
            (array) ($d['gemini_minute'] ?? []),
            fn ($t): bool => (int) $t > $this->now() - 60
        ));
        return $d;
    }

    /**
     * 通話開始の可否を判定し、可能なら回数を記録する。
     * @return array{ok:bool, reason?:string, remaining?:int}
     */
    public function startCall(string $sessionKey, string $ipKey, string $callId): array
    {
        $perSession = (int) $this->limits['daily_calls_per_session'];
        $perIp = (int) $this->limits['daily_calls_per_ip'];
        $maxConcurrent = (int) $this->limits['max_concurrent_calls'];
        $ttl = (int) $this->limits['max_call_seconds'] + 30;

        return $this->store->transaction(self::STORE, function (array $d) use ($sessionKey, $ipKey, $callId, $perSession, $perIp, $maxConcurrent, $ttl): array {
            $d = $this->rollover($d);
            $s = (int) ($d['sessions'][$sessionKey] ?? 0);
            $i = (int) ($d['ips'][$ipKey] ?? 0);
            if ($s >= $perSession) {
                return [$d, ['ok' => false, 'reason' => 'daily_session']];
            }
            if ($i >= $perIp) {
                return [$d, ['ok' => false, 'reason' => 'daily_ip']];
            }
            if (count($d['active']) >= $maxConcurrent) {
                return [$d, ['ok' => false, 'reason' => 'busy']];
            }
            $d['sessions'][$sessionKey] = $s + 1;
            $d['ips'][$ipKey] = $i + 1;
            $d['active'][$this->key('call', $callId)] = $this->now() + $ttl;
            return [$d, ['ok' => true, 'remaining' => max(0, $perSession - $s - 1)]];
        });
    }

    public function endCall(string $callId): void
    {
        $this->store->transaction(self::STORE, function (array $d) use ($callId): array {
            $d = $this->rollover($d);
            unset($d['active'][$this->key('call', $callId)]);
            return [$d, null];
        });
    }

    public function remainingCalls(string $sessionKey): int
    {
        $perSession = (int) $this->limits['daily_calls_per_session'];
        return $this->store->transaction(self::STORE, function (array $d) use ($sessionKey, $perSession): array {
            $d = $this->rollover($d);
            return [$d, max(0, $perSession - (int) ($d['sessions'][$sessionKey] ?? 0))];
        });
    }

    /** 1分あたりのリクエスト数制限。超過時 false */
    public function hitRequest(string $sessionKey, string $ipKey): bool
    {
        $perSession = (int) $this->limits['requests_per_minute_per_session'];
        $perIp = (int) $this->limits['requests_per_minute_per_ip'];
        return $this->store->transaction(self::STORE, function (array $d) use ($sessionKey, $ipKey, $perSession, $perIp): array {
            $d = $this->rollover($d);
            $now = $this->now();
            foreach ([['s:' . $sessionKey, $perSession], ['i:' . $ipKey, $perIp]] as [$k, $limit]) {
                $entry = $d['rpm'][$k] ?? null;
                if (!is_array($entry) || (int) $entry['t'] <= $now - 60) {
                    $entry = ['t' => $now, 'n' => 0];
                }
                if ((int) $entry['n'] >= $limit) {
                    return [$d, false];
                }
                $d['rpm'][$k] = $entry;
            }
            foreach (['s:' . $sessionKey, 'i:' . $ipKey] as $k) {
                $d['rpm'][$k]['n'] = (int) $d['rpm'][$k]['n'] + 1;
            }
            return [$d, true];
        });
    }

    /** Gemini API の利用枠を1回分確保する。確保できなければ false（簡易シナリオモードへ） */
    public function acquireGemini(): bool
    {
        $day = (int) $this->gemini['daily_request_cap'];
        $minute = (int) $this->gemini['per_minute_cap'];
        return $this->store->transaction(self::STORE, function (array $d) use ($day, $minute): array {
            $d = $this->rollover($d);
            if ((int) ($d['gemini_block_until'] ?? 0) > $this->now()) {
                return [$d, false];
            }
            if ((int) $d['gemini_day'] >= $day || count($d['gemini_minute']) >= $minute) {
                return [$d, false];
            }
            $d['gemini_day'] = (int) $d['gemini_day'] + 1;
            $d['gemini_minute'][] = $this->now();
            return [$d, true];
        });
    }

    public function geminiAvailable(): bool
    {
        $day = (int) $this->gemini['daily_request_cap'];
        return $this->store->transaction(self::STORE, function (array $d) use ($day): array {
            $d = $this->rollover($d);
            $ok = (int) ($d['gemini_block_until'] ?? 0) <= $this->now() && (int) $d['gemini_day'] < $day;
            return [$d, $ok];
        });
    }

    /** 429 等を受けたときに Gemini の利用を一時停止する。$untilTomorrow=true で翌日0時まで */
    public function blockGemini(int $seconds, bool $untilTomorrow = false): void
    {
        $until = $untilTomorrow ? strtotime('tomorrow', $this->now()) : $this->now() + $seconds;
        $this->store->transaction(self::STORE, function (array $d) use ($until): array {
            $d = $this->rollover($d);
            $d['gemini_block_until'] = max((int) ($d['gemini_block_until'] ?? 0), (int) $until);
            return [$d, null];
        });
    }
}
