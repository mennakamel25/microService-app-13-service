<?php
declare(strict_types=1);

namespace NileMart\Reviews;

use PDO;

final class Db
{
    private static ?PDO $pdo = null;

    public static function connection(): PDO
    {
        if (self::$pdo !== null) {
            return self::$pdo;
        }
        $dsn = sprintf(
            'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',
            getenv('DB_HOST') ?: 'localhost',
            getenv('DB_PORT') ?: '3306',
            getenv('DB_NAME') ?: 'reviews'
        );
        self::$pdo = new PDO($dsn, getenv('DB_USER') ?: 'reviews', getenv('DB_PASSWORD') ?: '', [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_TIMEOUT => 3,
        ]);
        if ((getenv('AUTO_MIGRATE') ?: 'true') === 'true') {
            self::migrate(self::$pdo);
        }
        return self::$pdo;
    }

    /** Applies migrations/*.sql in order. Every file must be idempotent. */
    public static function migrate(PDO $pdo): void
    {
        $files = glob(__DIR__ . '/../migrations/*.sql') ?: [];
        sort($files);
        foreach ($files as $file) {
            $pdo->exec((string) file_get_contents($file));
        }
    }
}
