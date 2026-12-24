import logging

import aiosmtplib
from email.message import EmailMessage

from app.config import settings

logger = logging.getLogger("applify.email")


async def send_otp_email(to_email: str, code: str, purpose: str) -> bool:
    if settings.email_mode != "smtp":
        logger.warning(
            "[DEV EMAIL] to=%s purpose=%s otp=%s", to_email, purpose, code
        )
        return False

    msg = EmailMessage()
    msg["From"] = settings.email_from
    msg["To"] = to_email
    msg["Subject"] = f"Applify verification code: {code}"
    msg.set_content(
        f"Your Applify verification code for {purpose} is:\n\n"
        f"    {code}\n\n"
        f"This code expires in {settings.twofa_code_ttl_minutes} minutes.\n"
        f"If you did not request this, ignore this email.\n"
    )

    try:
        await aiosmtplib.send(
            msg,
            hostname=settings.smtp_host,
            port=settings.smtp_port,
            username=settings.smtp_user or None,
            password=settings.smtp_password or None,
            start_tls=settings.smtp_start_tls,
        )
        return True
    except Exception as exc:
        logger.exception("Failed to send OTP email: %s", exc)
        return False