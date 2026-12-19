from fastapi import APIRouter, Depends, Request

from ..auth import require_user
from ..settings import get_settings, save_settings
from ..util import json_body

router = APIRouter(dependencies=[Depends(require_user)])


@router.get("")
def read(request: Request):
    return get_settings(request.state.user["id"])


@router.put("")
async def write(request: Request):
    return save_settings(request.state.user["id"], await json_body(request))
