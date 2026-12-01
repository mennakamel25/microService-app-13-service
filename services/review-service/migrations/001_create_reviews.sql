CREATE TABLE IF NOT EXISTS reviews (
    id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    product_id  BIGINT UNSIGNED NOT NULL,
    user_id     VARCHAR(64)     NOT NULL,
    author      VARCHAR(64)     NOT NULL,
    rating      TINYINT         NOT NULL,
    comment     TEXT            NOT NULL,
    created_at  TIMESTAMP       NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_reviews_user_product (user_id, product_id),
    KEY idx_reviews_product (product_id, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
