from datetime import datetime
from uuid import uuid4

from sqlalchemy import DateTime, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class CredentialProfile(Base):
    __tablename__ = "credential_profiles"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    user_id: Mapped[str] = mapped_column(String(36), index=True)

    label: Mapped[str] = mapped_column(String(255))
    kind: Mapped[str] = mapped_column(String(50))

    ciphertext: Mapped[str] = mapped_column(Text)
    encrypted_dek: Mapped[str] = mapped_column(Text)
    iv: Mapped[str] = mapped_column(String(64))
    auth_tag: Mapped[str] = mapped_column(String(64))
    dek_iv: Mapped[str | None] = mapped_column(String(64), nullable=True)
    dek_auth_tag: Mapped[str | None] = mapped_column(String(64), nullable=True)
    masked_hint: Mapped[str] = mapped_column(String(255))

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )