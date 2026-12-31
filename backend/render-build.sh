#!/usr/bin/env bash
set -e
pip install -r requirements.txt
export PLAYWRIGHT_BROWSERS_PATH=0
playwright install chromium