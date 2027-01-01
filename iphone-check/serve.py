"""The real server code. While the file "slow" is there, saving an expense takes
a good while, as with a bad connection."""

import asyncio
import os

import uvicorn
from app.main import app as real

SLOW = os.path.join(os.environ["OUT"], "slow")


async def app(scope, receive, send):
    if (
        scope["type"] == "http"
        and scope["method"] == "POST"
        and scope["path"] == "/expenses"
        and os.path.exists(SLOW)
    ):
        await asyncio.sleep(11)
    await real(scope, receive, send)


uvicorn.run(app, host="127.0.0.1", port=8000)
