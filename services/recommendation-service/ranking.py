"""Recommendation rules. No I/O here so it is easy to unit test."""
import random


def recommend(products, product_id=None, exclude=(), limit=4):
    """Same-category products first, then a stable shuffle of everything else.

    The shuffle is seeded with the product id so the same page always shows the
    same suggestions (nicer for caching and for the UI).
    """
    excluded = set(exclude)
    if product_id is not None:
        excluded.add(product_id)
    candidates = [p for p in products if p["id"] not in excluded]

    current = next((p for p in products if p["id"] == product_id), None)
    rng = random.Random(product_id or 0)

    same = [p for p in candidates if current and p["category"] == current["category"]]
    others = [p for p in candidates if p not in same]
    rng.shuffle(same)
    rng.shuffle(others)
    return (same + others)[:limit]
