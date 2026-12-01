// cart-service: shopping carts per customer, stored as Redis hashes.
//   key:   cart:<userId>
//   field: productId  -> quantity
using System.Diagnostics;
using System.Text.Json;
using StackExchange.Redis;

var builder = WebApplication.CreateBuilder(args);

var port = Environment.GetEnvironmentVariable("PORT") ?? "8083";
// NOTE: StackExchange.Redis format, e.g. "redis:6379,password=secret" (NOT a redis:// URL).
var redisConfig = Environment.GetEnvironmentVariable("REDIS_CONNECTION") ?? "localhost:6379";
var ttl = TimeSpan.FromHours(double.Parse(Environment.GetEnvironmentVariable("CART_TTL_HOURS") ?? "72"));
var maxQty = int.Parse(Environment.GetEnvironmentVariable("MAX_QTY_PER_ITEM") ?? "10");

builder.WebHost.UseUrls($"http://0.0.0.0:{port}");
builder.Logging.ClearProviders();
builder.Logging.AddJsonConsole(o => o.UseUtcTimestamp = true);
builder.Services.ConfigureHttpJsonOptions(o => o.SerializerOptions.PropertyNamingPolicy = JsonNamingPolicy.CamelCase);

var options = ConfigurationOptions.Parse(redisConfig);
options.AbortOnConnectFail = false; // keep retrying in the background if Redis is not up yet
var redis = ConnectionMultiplexer.Connect(options);
builder.Services.AddSingleton<IConnectionMultiplexer>(redis);

var app = builder.Build();
var log = app.Logger;

// Access log
app.Use(async (ctx, next) =>
{
    var sw = Stopwatch.StartNew();
    await next();
    if (ctx.Request.Path != "/healthz" && ctx.Request.Path != "/readyz")
    {
        log.LogInformation("{Method} {Path} {Status} {DurationMs}ms request_id={RequestId}",
            ctx.Request.Method, ctx.Request.Path, ctx.Response.StatusCode, sw.ElapsedMilliseconds,
            ctx.Request.Headers["X-Request-Id"].ToString());
    }
});

string? UserId(HttpContext ctx)
{
    var id = ctx.Request.Headers["X-User-Id"].ToString();
    return string.IsNullOrWhiteSpace(id) ? null : id;
}

static RedisKey CartKey(string userId) => $"cart:{userId}";

async Task<object> ReadCart(string userId)
{
    var entries = await redis.GetDatabase().HashGetAllAsync(CartKey(userId));
    var items = entries
        .Select(e => new CartItem(long.Parse(e.Name!), (int)e.Value))
        .OrderBy(i => i.ProductId)
        .ToList();
    return new { userId, items, totalItems = items.Sum(i => i.Quantity) };
}

app.MapGet("/healthz", () => Results.Ok(new { status = "ok" }));

app.MapGet("/readyz", async () =>
{
    try
    {
        await redis.GetDatabase().PingAsync();
        return Results.Ok(new { status = "ready" });
    }
    catch (Exception ex)
    {
        return Results.Json(new { status = "not ready", error = ex.Message }, statusCode: 503);
    }
});

app.MapGet("/cart", async (HttpContext ctx) =>
{
    var user = UserId(ctx);
    return user is null ? Results.Unauthorized() : Results.Ok(await ReadCart(user));
});

app.MapPost("/cart/items", async (HttpContext ctx, AddItem body) =>
{
    var user = UserId(ctx);
    if (user is null) return Results.Unauthorized();
    if (body.ProductId <= 0 || body.Quantity <= 0)
        return Results.BadRequest(new { error = "productId and quantity must be positive" });

    var db = redis.GetDatabase();
    var newQty = await db.HashIncrementAsync(CartKey(user), body.ProductId.ToString(), body.Quantity);
    if (newQty > maxQty)
        await db.HashSetAsync(CartKey(user), body.ProductId.ToString(), maxQty);
    await db.KeyExpireAsync(CartKey(user), ttl);
    return Results.Ok(await ReadCart(user));
});

app.MapPut("/cart/items/{productId:long}", async (HttpContext ctx, long productId, SetQuantity body) =>
{
    var user = UserId(ctx);
    if (user is null) return Results.Unauthorized();
    var db = redis.GetDatabase();
    if (body.Quantity <= 0)
        await db.HashDeleteAsync(CartKey(user), productId.ToString());
    else
        await db.HashSetAsync(CartKey(user), productId.ToString(), Math.Min(body.Quantity, maxQty));
    await db.KeyExpireAsync(CartKey(user), ttl);
    return Results.Ok(await ReadCart(user));
});

app.MapDelete("/cart/items/{productId:long}", async (HttpContext ctx, long productId) =>
{
    var user = UserId(ctx);
    if (user is null) return Results.Unauthorized();
    await redis.GetDatabase().HashDeleteAsync(CartKey(user), productId.ToString());
    return Results.Ok(await ReadCart(user));
});

app.MapDelete("/cart", async (HttpContext ctx) =>
{
    var user = UserId(ctx);
    if (user is null) return Results.Unauthorized();
    await redis.GetDatabase().KeyDeleteAsync(CartKey(user));
    return Results.NoContent();
});

log.LogInformation("cart-service listening on port {Port}", port);
app.Run();

record AddItem(long ProductId, int Quantity);
record SetQuantity(int Quantity);
record CartItem(long ProductId, int Quantity);
