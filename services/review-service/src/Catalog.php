<?php
declare(strict_types=1);

namespace NileMart\Reviews;

use RuntimeException;

/** Thin client for catalog-service. */
final class Catalog
{
    private string $baseUrl;

    public function __construct(?string $baseUrl = null)
    {
        $this->baseUrl = rtrim($baseUrl ?? (getenv('CATALOG_SERVICE_URL') ?: 'http://catalog-service:8081'), '/');
    }

    public function productExists(int $productId): bool
    {
        $ctx = stream_context_create(['http' => [
            'method' => 'GET',
            'timeout' => (float) (getenv('HTTP_TIMEOUT_SECONDS') ?: 3),
            'ignore_errors' => true,
            'header' => 'X-Request-Id: ' . ($_SERVER['HTTP_X_REQUEST_ID'] ?? ''),
        ]]);
        $body = @file_get_contents("{$this->baseUrl}/products/{$productId}", false, $ctx);
        if ($body === false) {
            throw new RuntimeException('catalog-service unreachable');
        }
        $statusLine = $http_response_header[0] ?? '';
        if (str_contains($statusLine, ' 200')) {
            return true;
        }
        if (str_contains($statusLine, ' 404')) {
            return false;
        }
        throw new RuntimeException("catalog-service error: {$statusLine}");
    }
}
