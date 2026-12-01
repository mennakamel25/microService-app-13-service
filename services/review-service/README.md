# review-service

Product reviews and ratings. **PHP 8.3 (no framework, no Composer dependencies), PDO MySQL, MySQL 8**.

## Run locally

```bash
export DB_HOST=127.0.0.1 DB_NAME=reviews DB_USER=reviews DB_PASSWORD=reviews CATALOG_SERVICE_URL=http://localhost:8081
php -S 0.0.0.0:8088 -t public public/index.php       # PHP built-in server - development only
```

## Serving it in production

PHP needs a web server / process manager in front of it. Either works:

- **Apache + mod_php** (`php:8.3-apache`): document root must be `public/`, `mod_rewrite` enabled and
  `AllowOverride All` so `public/.htaccess` routes every request to `index.php`. Apache listens on port 80 by default.
- **nginx + php-fpm** (`php:8.3-fpm`): `root …/public; try_files $uri /index.php$is_args$args;` and pass `.php` to fpm on 9000.

Required PHP extensions: **`pdo_mysql`** (⚠ not included in the official `php` images – install it with
`docker-php-ext-install pdo_mysql`) and `mbstring` (included).

Port in this doc/the gateway default is **8088**.

## Configuration

| Variable | Default | Notes |
|---|---|---|
| `DB_HOST` | `localhost` | |
| `DB_PORT` | `3306` | |
| `DB_NAME` | `reviews` | |
| `DB_USER` | `reviews` | |
| `DB_PASSWORD` | empty | Secret. |
| `AUTO_MIGRATE` | `true` | Runs `migrations/*.sql` on the first DB connection of each PHP process. Set `false` if migrations run as a separate step. |
| `CATALOG_SERVICE_URL` | `http://catalog-service:8081` | Used to check a product exists before accepting a review. |
| `HTTP_TIMEOUT_SECONDS` | `3` | |

⚠ With Apache/php-fpm, environment variables must actually reach PHP (`getenv`). With php-fpm set
`clear_env = no` in the pool config, otherwise the variables are dropped.

## Database

MySQL 8.x, schema in `migrations/001_create_reviews.sql` (idempotent). The DB user needs `CREATE` on the database if `AUTO_MIGRATE=true`.

## API

| Method | Path | Notes |
|---|---|---|
| GET | `/reviews?productId=N` | public → `{productId, count, average, items[]}` |
| POST | `/reviews` | `X-User-Id` + `X-User-Email`; `{productId, rating 1-5, comment}` → `201`, `409` if already reviewed |
| DELETE | `/reviews/{id}` | own reviews only |

## Operations

`GET /healthz`, `GET /readyz` (MySQL check). No metrics endpoint. Access log as JSON to **stderr**.
