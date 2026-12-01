<?php
declare(strict_types=1);

namespace NileMart\Reviews;

final class Http
{
    /** Sends a JSON response and stops the request. */
    public static function json(int $status, array $body): never
    {
        http_response_code($status);
        header('Content-Type: application/json');
        echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        exit;
    }

    public static function body(): array
    {
        $data = json_decode(file_get_contents('php://input') ?: '', true);
        if (!is_array($data)) {
            self::json(400, ['error' => 'request body must be JSON']);
        }
        return $data;
    }

    public static function requireUser(): string
    {
        $id = $_SERVER['HTTP_X_USER_ID'] ?? '';
        if ($id === '') {
            self::json(401, ['error' => 'missing X-User-Id']);
        }
        return $id;
    }

    public static function log(string $level, array $fields): void
    {
        $line = json_encode(['time' => gmdate('c'), 'level' => $level] + $fields, JSON_UNESCAPED_SLASHES);
        file_put_contents('php://stderr', $line . PHP_EOL);
    }
}
