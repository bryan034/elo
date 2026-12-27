"""Read-only, service-defined projections for the private owner portal."""
import os
from datetime import datetime, timezone
from secrets import compare_digest
from uuid import UUID

from fastapi import Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field


class RecordQuery(BaseModel):
    model_config = ConfigDict(extra='forbid')
    account_id: UUID
    offset: int = Field(default=0, ge=0, le=1000000)


class RecordPage(BaseModel):
    rows: list[dict[str, str | int | float | bool | list[str]]]
    total: int


def projected_page(collection, match, fields, offset, order='created_at'):
    def value(item, path):
        if isinstance(item, list):
            return [str(text) for element in item if isinstance(text := value(element, path), (str, int, float))]
        if path:
            if isinstance(item, dict):
                return value(item.get(path[0]), path[1:])
            return None
        if isinstance(item, datetime):
            return (item if item.tzinfo else item.replace(tzinfo=timezone.utc)).isoformat()
        if isinstance(item, (str, int, float, bool)):
            return item
        return None

    rows = []
    projection = {field: 1 for field in fields}
    cursor = collection.find(match, projection).sort([(order, -1), ('_id', -1)]).skip(offset).limit(10)
    for document in cursor:
        row = {key: result for key in fields if (result := value(document, key.split('.'))) is not None}
        row['record_id'] = str(document['_id'])
        rows.append(row)
    return RecordPage(rows=rows, total=collection.count_documents(match))


class PresenceQuery(BaseModel):
    account_ids: list[UUID] = Field(min_length=1, max_length=500)


def register_records(app, prefix, collection, fields, *, filters=None, presence=False):
    def authorize(x_records_token):
        secret = os.getenv('ADMIN_RECORDS_TOKEN', '')
        if len(secret) < 32 or not compare_digest(secret.encode(), x_records_token.encode()):
            raise HTTPException(404)

    @app.post(f'/internal/v1/{prefix}/admin/records')
    def admin_records(query: RecordQuery, x_records_token: str = Header(default='')) -> RecordPage:
        authorize(x_records_token)
        match = {'user_id': str(query.account_id), **(filters or {})}
        return projected_page(collection(app.state), match, fields, query.offset)

    if presence:
        @app.post(f'/internal/v1/{prefix}/admin/presence')
        def record_presence(query: PresenceQuery, x_records_token: str = Header(default='')) -> list[UUID]:
            authorize(x_records_token)
            match = {'user_id': {'$in': [str(key) for key in query.account_ids]}, **(filters or {})}
            return collection(app.state).distinct('user_id', match)
