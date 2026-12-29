"""Opaque cookie sessions, bounded password hashing, and database-backed throttling."""
import hashlib
import hmac
import secrets
import threading
import time
from fastapi import HTTPException
from pydantic import BaseModel, Field

HASH_SLOTS = threading.BoundedSemaphore(2)
SESSION_AGE = 60 * 60 * 24 * 14
DUMMY_SALT = bytes.fromhex("9b22db5df806abfd4b53c271885097dc")

class Credentials(BaseModel):
    username: str = Field(min_length=3, max_length=32, pattern=r"^[A-Za-z0-9_-]+$")
    password: str = Field(min_length=12, max_length=128)

def digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()

def password_hash(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    if not HASH_SLOTS.acquire(blocking=False):
        raise HTTPException(429, "Authentication busy. Retry shortly.")
    try:
        derived = hashlib.scrypt(password.encode(), salt=salt, n=32768, r=8, p=1, maxmem=64*1024*1024, dklen=32)
        return salt.hex() + ":" + derived.hex()
    finally:
        HASH_SLOTS.release()

def verify_password(password: str, stored: str | None) -> bool:
    salt = bytes.fromhex(stored.split(":")[0]) if stored else DUMMY_SALT
    candidate = password_hash(password, salt)
    return hmac.compare_digest(candidate, stored or (DUMMY_SALT.hex() + ":" + "0"*64))

def throttle(c, subject: str, limit: int):
    """One atomic update per subject; a rejected attempt never extends the window."""
    now = time.time()
    c.execute("DELETE FROM auth_attempts WHERE window_start < ?", (now-3600,))
    c.execute("""INSERT INTO auth_attempts(subject,window_start,attempts) VALUES(?,?,1)
        ON CONFLICT(subject) DO UPDATE SET
        attempts=CASE WHEN auth_attempts.window_start<? THEN 1 ELSE auth_attempts.attempts+1 END,
        window_start=CASE WHEN auth_attempts.window_start<? THEN excluded.window_start ELSE auth_attempts.window_start END""",
        (subject,now,now-900,now-900))
    row = c.execute("SELECT attempts FROM auth_attempts WHERE subject=?", (subject,)).fetchone()
    return row["attempts"] <= limit

def issue_session(c, account_id: str):
    token = secrets.token_urlsafe(32)
    c.execute("DELETE FROM auth_sessions WHERE expires < ?", (time.time(),))
    c.execute("INSERT INTO auth_sessions VALUES(?,?,?)", (digest(token),account_id,time.time()+SESSION_AGE))
    return token
