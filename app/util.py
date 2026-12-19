from fastapi import Request


async def json_body(request: Request) -> dict:
    """The JSON object in the request body, or {} when it is missing or not an object."""
    try:
        b = await request.json()
    except Exception:
        return {}
    return b if isinstance(b, dict) else {}
