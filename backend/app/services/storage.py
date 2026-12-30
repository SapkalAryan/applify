import os
from pathlib import Path
from uuid import uuid4

import boto3
from botocore.config import Config

from app.config import settings

LOCAL_DIR = Path("uploads")
LOCAL_DIR.mkdir(exist_ok=True)


def _use_r2() -> bool:
    def valid(val: str | None) -> bool:
        if not val:
            return False
        v = val.strip()
        if not v or v.startswith("placeholder") or "<" in v or ">" in v:
            return False
        return True

    return all(
        valid(v)
        for v in (
            settings.r2_access_key_id,
            settings.r2_secret_access_key,
            settings.r2_bucket_name,
            settings.r2_endpoint,
        )
    )


def _r2_client():
    return boto3.client(
        "s3",
        endpoint_url=settings.r2_endpoint,
        aws_access_key_id=settings.r2_access_key_id,
        aws_secret_access_key=settings.r2_secret_access_key,
        config=Config(signature_version="s3v4"),
        region_name="auto",
    )


def upload_bytes(data: bytes, filename: str, mime: str) -> tuple[str, str]:
    """Returns (storage_key, storage_url)."""
    ext = Path(filename).suffix or ".bin"
    key = f"attachments/{uuid4().hex}{ext}"

    if _use_r2():
        client = _r2_client()
        client.put_object(
            Bucket=settings.r2_bucket_name,
            Key=key,
            Body=data,
            ContentType=mime,
        )
        return key, ""

    local_path = LOCAL_DIR / key.replace("/", "_")
    local_path.write_bytes(data)
    return key, f"/attachments/local/{key}"


def get_bytes(storage_key: str) -> bytes | None:
    if _use_r2():
        client = _r2_client()
        try:
            obj = client.get_object(Bucket=settings.r2_bucket_name, Key=storage_key)
            return obj["Body"].read()
        except Exception:
            return None

    local_path = LOCAL_DIR / storage_key.replace("/", "_")
    if local_path.exists():
        return local_path.read_bytes()
    return None