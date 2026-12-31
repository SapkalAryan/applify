import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.db import init_db
from app.routers import (
    attachments,
    auth,
    chat,
    credentials,
    events,
    health,
    push,
    vault,
)
from app.services.scheduler import scheduler_loop


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    task = asyncio.create_task(scheduler_loop(60))
    try:
        yield
    finally:
        task.cancel()


app = FastAPI(title="Applify API", lifespan=lifespan)

origins = ["http://localhost:3000", "http://127.0.0.1:3000"]
if settings.frontend_origin:
    origins.append(settings.frontend_origin.strip())

app.add_middleware(
    CORSMiddleware,
    allow_origins=origins,
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health.router)
app.include_router(auth.router)
app.include_router(events.router)
app.include_router(chat.router)
app.include_router(credentials.router)
app.include_router(attachments.router)
app.include_router(vault.router)
app.include_router(push.router)