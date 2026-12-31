#!/usr/bin/env bash
set -e
export PLAYWRIGHT_BROWSERS_PATH=0
uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}