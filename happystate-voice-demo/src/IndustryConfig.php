<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * config/*.json（業種別の会話ルール）の読み込み。
 * 業種IDは固定のホワイトリストのみ受け付ける（外部から任意ファイルを読ませない）。
 */
final class IndustryConfig
{
    public const INDUSTRIES = [
        'real_estate' => 'real-estate.json',
        'plumbing' => 'plumbing.json',
    ];

    /** @var array<string,mixed>|null */
    private ?array $common = null;
    /** @var array<string,array<string,mixed>> */
    private array $industries = [];

    public function __construct(private readonly string $configDir)
    {
    }

    public static function isValidIndustry(mixed $id): bool
    {
        return is_string($id) && array_key_exists($id, self::INDUSTRIES);
    }

    /** @return array<string,mixed> */
    public function common(): array
    {
        return $this->common ??= $this->readJson('common.json');
    }

    /** @return array<string,mixed> */
    public function industry(string $id): array
    {
        if (!self::isValidIndustry($id)) {
            throw new \InvalidArgumentException('unknown industry');
        }
        return $this->industries[$id] ??= $this->readJson(self::INDUSTRIES[$id]);
    }

    /** @return list<string> */
    public function categoryLabels(string $id): array
    {
        return array_values(array_map(
            static fn (array $c): string => (string) $c['label'],
            $this->industry($id)['categories'] ?? []
        ));
    }

    /** @return array<string,mixed> 音声・波形などブラウザ側設定（秘密情報を含めないこと） */
    public function voice(): array
    {
        return $this->readJson('voice.json');
    }

    /** @return array<string,list<string>> 発生箇所の正規ラベル => 同義語 */
    public function locationSynonyms(): array
    {
        return $this->common()['locations'] ?? [];
    }

    /** @return array<string,mixed> */
    private function readJson(string $file): array
    {
        $path = $this->configDir . '/' . $file;
        $raw = is_file($path) ? file_get_contents($path) : false;
        if ($raw === false) {
            throw new \RuntimeException('config not found');
        }
        $data = json_decode($raw, true, 64, JSON_THROW_ON_ERROR);
        if (!is_array($data)) {
            throw new \RuntimeException('config invalid');
        }
        return $data;
    }
}
