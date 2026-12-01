<?php
declare(strict_types=1);

namespace NileMart\Reviews;

use PDO;
use PDOException;

final class Reviews
{
    public function __construct(private PDO $pdo)
    {
    }

    public function forProduct(int $productId): array
    {
        $stmt = $this->pdo->prepare(
            'SELECT id, product_id, author, rating, comment, created_at FROM reviews
             WHERE product_id = ? ORDER BY created_at DESC LIMIT 100'
        );
        $stmt->execute([$productId]);
        $items = array_map([self::class, 'present'], $stmt->fetchAll());

        $agg = $this->pdo->prepare('SELECT COUNT(*) AS c, COALESCE(AVG(rating), 0) AS a FROM reviews WHERE product_id = ?');
        $agg->execute([$productId]);
        $row = $agg->fetch();

        return [
            'productId' => $productId,
            'count' => (int) $row['c'],
            'average' => round((float) $row['a'], 2),
            'items' => $items,
        ];
    }

    /** Returns null when this user already reviewed the product. */
    public function create(int $productId, string $userId, string $author, int $rating, string $comment): ?array
    {
        try {
            $stmt = $this->pdo->prepare(
                'INSERT INTO reviews (product_id, user_id, author, rating, comment) VALUES (?, ?, ?, ?, ?)'
            );
            $stmt->execute([$productId, $userId, $author, $rating, $comment]);
        } catch (PDOException $e) {
            if ($e->getCode() === '23000') {
                return null;
            }
            throw $e;
        }
        $stmt = $this->pdo->prepare('SELECT * FROM reviews WHERE id = ?');
        $stmt->execute([(int) $this->pdo->lastInsertId()]);
        return self::present($stmt->fetch());
    }

    public function delete(int $id, string $userId): bool
    {
        $stmt = $this->pdo->prepare('DELETE FROM reviews WHERE id = ? AND user_id = ?');
        $stmt->execute([$id, $userId]);
        return $stmt->rowCount() > 0;
    }

    /** "mona.ali@example.com" -> "mo***" so reviews never leak e-mail addresses. */
    public static function displayName(string $email): string
    {
        $local = explode('@', $email)[0] ?? '';
        return $local === '' ? 'Anonymous' : mb_substr($local, 0, 2) . '***';
    }

    private static function present(array $r): array
    {
        return [
            'id' => (int) $r['id'],
            'productId' => (int) $r['product_id'],
            'author' => $r['author'],
            'rating' => (int) $r['rating'],
            'comment' => $r['comment'],
            'createdAt' => $r['created_at'],
        ];
    }
}
