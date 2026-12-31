import json
import logging

from pywebpush import webpush, WebPushException

from app.config import settings

logger = logging.getLogger("applify.push")


def send_web_push(
    subscription: dict,
    title: str,
    body: str,
    url: str = "/",
) -> bool:
    if not settings.vapid_private_key or not settings.vapid_public_key:
        logger.warning("VAPID keys missing; skipping push")
        return False

    payload = json.dumps({
        "title": title,
        "body": body,
        "url": url,
    })

    try:
        webpush(
            subscription_info={
                "endpoint": subscription["endpoint"],
                "keys": {
                    "p256dh": subscription["p256dh"],
                    "auth": subscription["auth"],
                },
            },
            data=payload,
            vapid_private_key=settings.vapid_private_key,
            vapid_claims={"sub": f"mailto:{settings.email_from}"},
        )
        return True
    except WebPushException as exc:
        logger.warning("WebPush failed: %s", exc)
        return False
    except Exception as exc:
        logger.exception("Unexpected push error: %s", exc)
        return False