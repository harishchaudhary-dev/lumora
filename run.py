"""Start Lumora:  python run.py          (add --reload while developing)"""
import sys

import uvicorn

from app.config import config

if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=config.port, reload="--reload" in sys.argv,
                proxy_headers=True, forwarded_allow_ips="*", log_level="warning")
