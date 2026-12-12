<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * 利用制限用の小さなファイルストア（排他ロック付き）。
 * 保存するのはハッシュ化した識別子と回数のみ。会話内容・音声は保存しない。
 */
final class JsonStore
{
    public function __construct(private readonly string $dir)
    {
        if (!is_dir($this->dir) && !@mkdir($this->dir, 0700, true) && !is_dir($this->dir)) {
            throw new \RuntimeException('storage not writable');
        }
    }

    /**
     * ファイルをロックしたまま読み書きする。
     * @template T
     * @param callable(array<string,mixed>):array{0:array<string,mixed>,1:T} $fn 新しいデータと戻り値を返す
     * @return T
     */
    public function transaction(string $name, callable $fn): mixed
    {
        if (!preg_match('/^[a-z0-9_-]+$/', $name)) {
            throw new \InvalidArgumentException('bad store name');
        }
        $path = $this->dir . '/' . $name . '.json';
        $fh = fopen($path, 'c+');
        if ($fh === false) {
            throw new \RuntimeException('storage not writable');
        }
        try {
            flock($fh, LOCK_EX);
            $raw = stream_get_contents($fh);
            $data = [];
            if (is_string($raw) && $raw !== '') {
                $decoded = json_decode($raw, true);
                $data = is_array($decoded) ? $decoded : [];
            }
            [$newData, $result] = $fn($data);
            ftruncate($fh, 0);
            rewind($fh);
            fwrite($fh, json_encode($newData, JSON_UNESCAPED_UNICODE) ?: '{}');
            fflush($fh);
            @chmod($path, 0600);
            return $result;
        } finally {
            flock($fh, LOCK_UN);
            fclose($fh);
        }
    }

    /** 秘密のソルト（.env の APP_SECRET が無い場合に自動生成して保存） */
    public function secret(): string
    {
        $env = Env::get('APP_SECRET');
        if (strlen($env) >= 16) {
            return $env;
        }
        $path = $this->dir . '/.app_secret';
        if (is_file($path)) {
            $s = trim((string) file_get_contents($path));
            if (strlen($s) >= 32) {
                return $s;
            }
        }
        $s = bin2hex(random_bytes(32));
        file_put_contents($path, $s, LOCK_EX);
        @chmod($path, 0600);
        return $s;
    }
}
