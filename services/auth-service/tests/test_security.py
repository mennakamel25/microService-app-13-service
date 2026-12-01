import time

import jwt
import pytest

from app.security import decode_token, hash_password, issue_token, verify_password

USER = {"id": "u-1", "email": "a@example.com", "name": "A", "role": "customer"}


def test_password_roundtrip():
    hashed = hash_password("correct horse")
    assert verify_password("correct horse", hashed)
    assert not verify_password("wrong", hashed)


def test_token_contains_identity():
    claims = decode_token(issue_token(USER, "secret", 5), "secret")
    assert claims["sub"] == "u-1"
    assert claims["email"] == "a@example.com"
    assert claims["exp"] - claims["iat"] == 300


def test_expired_token_rejected():
    token = issue_token(USER, "secret", 1, now=time.time() - 3600)
    with pytest.raises(jwt.ExpiredSignatureError):
        decode_token(token, "secret")
