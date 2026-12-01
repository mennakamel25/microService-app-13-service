<?php
declare(strict_types=1);

// review-service front controller. Every request is routed here
// (see public/.htaccess for Apache, or use `php -S ... public/index.php`).

require __DIR__ . '/../src/Http.php';
require __DIR__ . '/../src/Db.php';
require __DIR__ . '/../src/Catalog.php';
require __DIR__ . '/../src/Reviews.php';

use NileMart\Reviews\Catalog;
use NileMart\Reviews\Db;
use NileMart\Reviews\Http;
use NileMart\Reviews\Reviews;

$start = microtime(true);
$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH) ?: '/';

register_shutdown_function(static function () use ($start, $method, $path): void {
    if ($path === '/healthz' || $path === '/readyz') {
        return;
    }
    Http::log('info', [
        'method' => $method,
        'path' => $path,
        'status' => http_response_code(),
        'duration_ms' => (int) round((microtime(true) - $start) * 1000),
        'request_id' => $_SERVER['HTTP_X_REQUEST_ID'] ?? null,
    ]);
});

try {
    if ($method === 'GET' && $path === '/healthz') {
        Http::json(200, ['status' => 'ok']);
    }

    if ($method === 'GET' && $path === '/readyz') {
        try {
            Db::connection()->query('SELECT 1');
            Http::json(200, ['status' => 'ready']);
        } catch (Throwable $e) {
            Http::json(503, ['status' => 'not ready', 'error' => $e->getMessage()]);
        }
    }

    $reviews = new Reviews(Db::connection());

    if ($method === 'GET' && $path === '/reviews') {
        $productId = (int) ($_GET['productId'] ?? 0);
        if ($productId <= 0) {
            Http::json(400, ['error' => 'productId query parameter is required']);
        }
        Http::json(200, $reviews->forProduct($productId));
    }

    if ($method === 'POST' && $path === '/reviews') {
        $userId = Http::requireUser();
        $body = Http::body();
        $productId = (int) ($body['productId'] ?? 0);
        $rating = (int) ($body['rating'] ?? 0);
        $comment = trim((string) ($body['comment'] ?? ''));
        if ($productId <= 0 || $rating < 1 || $rating > 5 || $comment === '') {
            Http::json(400, ['error' => 'productId, rating (1-5) and comment are required']);
        }
        if (mb_strlen($comment) > 2000) {
            Http::json(400, ['error' => 'comment is too long']);
        }
        if (!(new Catalog())->productExists($productId)) {
            Http::json(404, ['error' => 'product not found']);
        }
        $author = Reviews::displayName($_SERVER['HTTP_X_USER_EMAIL'] ?? '');
        $review = $reviews->create($productId, $userId, $author, $rating, $comment);
        if ($review === null) {
            Http::json(409, ['error' => 'you already reviewed this product']);
        }
        Http::json(201, $review);
    }

    if ($method === 'DELETE' && preg_match('#^/reviews/(\d+)$#', $path, $m)) {
        $userId = Http::requireUser();
        if (!$reviews->delete((int) $m[1], $userId)) {
            Http::json(404, ['error' => 'review not found']);
        }
        http_response_code(204);
        exit;
    }

    Http::json(404, ['error' => 'not found']);
} catch (Throwable $e) {
    Http::log('error', ['msg' => 'unhandled error', 'error' => $e->getMessage()]);
    Http::json(500, ['error' => 'internal error']);
}
