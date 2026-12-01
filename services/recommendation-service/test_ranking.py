from ranking import recommend

PRODUCTS = [
    {"id": 1, "category": "books"},
    {"id": 2, "category": "books"},
    {"id": 3, "category": "books"},
    {"id": 4, "category": "home"},
    {"id": 5, "category": "home"},
]


def test_same_category_first_and_excludes_current():
    result = recommend(PRODUCTS, product_id=1, limit=3)
    ids = [p["id"] for p in result]
    assert 1 not in ids
    assert set(ids[:2]) == {2, 3}


def test_exclude_list_and_limit():
    result = recommend(PRODUCTS, product_id=4, exclude=[5], limit=10)
    assert {p["id"] for p in result} == {1, 2, 3}


def test_stable_for_same_product():
    assert recommend(PRODUCTS, product_id=2) == recommend(PRODUCTS, product_id=2)
