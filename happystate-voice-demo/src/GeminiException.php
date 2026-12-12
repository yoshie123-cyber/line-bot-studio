<?php

declare(strict_types=1);

namespace HappyState\VoiceDemo;

/**
 * Gemini 呼び出し失敗。message は内部用の理由コード
 * （not_configured / timeout / network / quota / quota_daily / auth / bad_request /
 *   unavailable / blocked / invalid_response / invalid_json）。
 * 利用者向け画面には理由コードの詳細やAPIの応答本文を出さない。
 */
final class GeminiException extends \RuntimeException
{
}
