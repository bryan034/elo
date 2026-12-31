import hashlib
import os
from io import BytesIO
from zipfile import BadZipFile, ZipFile

import httpx
from elo_shared.runtime import Problem
from pydantic import ValidationError

from app.schemas import CvChoice, ReviewedCv

MAX_BYTES = 2 * 1024 * 1024
MIME = {'pdf': 'application/pdf', 'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}


def unavailable():
    return Problem('The original CV is unavailable. Choose another saved file or check Skills Profile.', 409, 'cv_unavailable')


def validate_file(file_type, data):
    valid = False
    if 0 < len(data) <= MAX_BYTES:
        if file_type == 'pdf':
            valid = data.startswith(b'%PDF-') and b'%%EOF' in data[-1024:]
        elif file_type == 'docx' and data.startswith(b'PK\x03\x04'):
            try:
                with ZipFile(BytesIO(data)) as archive:
                    valid = all(archive.getinfo(path).file_size > 0 for path in ('[Content_Types].xml', 'word/document.xml'))
            except (BadZipFile, KeyError, ValueError, OSError):
                pass
    if not valid:
        raise Problem('Choose an original PDF or Word CV up to 2 MiB.', 422, 'invalid_cv')


async def choices(upstream, token):
    params = {'limit': 100}
    cvs = []
    try:
        for _ in range(10):
            page = await upstream.read('cv', '/api/v1/cv', token, params=params)
            rows = page['cvs']
            if not isinstance(rows, list) or len(rows) > 100:
                raise ValueError
            cvs.extend(CvChoice.model_validate(row) for row in rows if row.get('status') == 'ready')
            cursor = page.get('next_cursor')
            if not cursor:
                return cvs
            if not isinstance(cursor, str) or len(cursor) > 256 or cursor == params.get('cursor'):
                raise ValueError
            params = {'limit': 100, 'cursor': cursor}
        raise ValueError
    except Problem as error:
        if error.status in (401, 403):
            raise
        raise Problem('Saved CVs could not be checked. Try again later.', 503, 'cv_service') from None
    except (ValidationError, ValueError, TypeError, KeyError, AttributeError):
        raise Problem('Saved CVs could not be checked. Open Skills Profile and try again.', 503, 'cv_service') from None


async def original(upstream, token, draft):
    available = await choices(upstream, token)
    cv = next((row for row in available if row.id == draft.cv_id), None)
    if not cv or not cv.source_available:
        raise unavailable()
    if cv.version != draft.cv_version:
        raise Problem('Your CV changed. Check your saved CVs and select the latest file.', 409, 'cv_changed')
    base = os.getenv('CV_SERVICE_URL', 'http://cv-service:8000')
    url = f'{base}/api/v1/cv/{cv.id}/download'
    try:
        async with upstream.client.stream('GET', url, headers={'Authorization': token},
                                          follow_redirects=False, timeout=12) as response:
            if response.status_code in (401, 403):
                raise Problem('Sign in again to check your original CV.', response.status_code, 'session')
            if response.status_code in (404, 409, 410):
                raise unavailable()
            if response.status_code != 200:
                raise ValueError
            if response.headers.get('content-type') != MIME[cv.file_type]:
                raise Problem('The original does not match this CV. Check Skills Profile.', 422, 'invalid_cv')
            data = bytearray()
            async for part in response.aiter_bytes():
                if len(data) + len(part) > MAX_BYTES:
                    raise Problem('Choose a CV up to 2 MiB.', 413, 'invalid_cv')
                data.extend(part)
    except (httpx.HTTPError, ValueError):
        raise Problem('The CV service is unavailable. Try again later.', 503, 'cv_service') from None
    validate_file(cv.file_type, data)
    document = ReviewedCv(**cv.model_dump(), attachment_name=f'CV.{cv.file_type}', size=len(data),
                          sha256=hashlib.sha256(data).hexdigest())
    return document, bytes(data)
