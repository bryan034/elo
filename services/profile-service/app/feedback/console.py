"""Private application. The public Profile API never mounts this router."""
from collections import Counter
from contextlib import asynccontextmanager
import os
from pathlib import Path
from typing import Literal, get_args
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pymongo.errors import PyMongoError

from app.feedback.access import Operator
from app.feedback.catalogue import MODE, PRESETS, SNAPSHOT, seed
from app.feedback.demo import storage
from app.feedback.intake import enabled, submit
from app.feedback.review import binding, decide, run_review
from app.feedback.tools import issues_from
from app.repositories.product_feedback import Conflict, FeedbackRepository, Missing, Unconfirmed
from app.schemas.feedback_review import StartRun, Unlock
from app.schemas.product_feedback import Area, ProductFeedback, ReviewCommand

STATIC = Path(__file__).parent / 'static'
Status = Literal['new', 'running', 'proposed', 'approved', 'rejected', 'failed', 'invalidated']


def detail(row):
    view = {key: row.get(key) for key in ('area', 'kind', 'text', 'source', 'created_at', 'revision', 'state', 'review')}
    view['receipt_id'] = row['_id']
    if (row['state'] == 'proposed' and row['review'].get('guard')
            and row['review'].get('schema') == 2 and row['review'].get('snapshot') == SNAPSHOT):
        view['command'] = binding(row)
    if row.get('decision'):
        view['decision'] = {key: row['decision'].get(key) for key in ('at', 'issue', 'outcome')}
    return view


def create_console(repo=None, operator=None):
    if not enabled():
        raise RuntimeError('Synthetic review is disabled.')
    host = '127.0.0.1:' + str(int(os.getenv('FEEDBACK_CONSOLE_PORT', '8787')))
    access = operator or Operator()

    @asynccontextmanager
    async def lifespan(app):
        if repo is not None:
            app.state.store = repo
            yield
            return
        with storage() as client:
            app.state.store = FeedbackRepository(client.elo_profile)
            seed(app.state.store)
            yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None, redirect_slashes=False)

    @app.middleware('http')
    async def boundary(request: Request, call_next):
        path, headers = request.url.path, request.headers
        origin = headers.get('origin')
        write = request.method != 'GET'
        length = headers.get('content-length', '')
        if (headers.get('host') != host or ((origin or write) and origin != 'http://' + host)
                or headers.get('sec-fetch-site') in ('cross-site', 'same-site')):
            response = JSONResponse({'detail': 'Local origin required.'}, 403)
        elif write and (request.method != 'POST' or headers.get('content-type') != 'application/json'
                        or not length.isascii() or not length.isdigit() or len(length) > 5 or int(length) > 24576):
            response = JSONResponse({'detail': 'Invalid local request.'}, 400)
        elif path not in ('/', '/health', '/unlock') and not path.startswith('/assets/') and not access.authorized(request):
            response = JSONResponse({'detail': 'Unlock the console with a fresh code.'}, 401)
        else:
            response = await call_next(request)
        response.headers.update({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
                                 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
                                 'Content-Security-Policy': "default-src 'self'; base-uri 'none'; object-src 'none'; "
                                                            "frame-ancestors 'none'; form-action 'none'"})
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid(request, exc):
        return JSONResponse({'detail': 'Check the inputs and try again.'}, 422)

    @app.exception_handler(Conflict)
    async def conflict(request, exc):
        return JSONResponse({'detail': 'Report or evidence changed. Refresh and review again.'}, 409)

    @app.exception_handler(Missing)
    async def missing(request, exc):
        return JSONResponse({'detail': 'Report no longer available. Refresh the inbox.'}, 404)

    @app.exception_handler(PyMongoError)
    @app.exception_handler(Unconfirmed)
    async def uncertain(request, exc):
        return JSONResponse({'detail': 'Storage unavailable. Outcome unconfirmed. Refresh before retrying.'}, 503)

    app.mount('/assets', StaticFiles(directory=STATIC), name='assets')

    @app.get('/')
    def home():
        return FileResponse(STATIC / 'index.html')

    @app.get('/health')
    def health():
        app.state.store.rows.database.command('ping')
        return {'mode': MODE, 'snapshot': SNAPSHOT, 'ready': True}

    @app.post('/unlock')
    def unlock(command: Unlock):
        session = access.unlock(command.code)
        if not session:
            raise HTTPException(401, 'Code expired or invalid. Run open again.')
        return session

    @app.post('/review/lock')
    def lock(request: Request):
        access.revoke(request)
        return {'locked': True}

    @app.get('/review/inbox')
    def inbox(area: Area | None = None, state: Status | None = None):
        store = app.state.store
        filters = {'state': state} if state else {}
        if area:
            filters['area'] = area
        reports = [{'receipt_id': row['_id'], 'area': row['area'], 'state': row['state'],
                    'source': row['source'], 'preview': row['text'][:110]} for row in store.inbox(filters)]
        events = list(store.events())
        links = Counter(row['decision']['issue'] for row in events if not row['decision'].get('created_topic'))
        issues = [{'id': issue.id, 'symptom': issue.symptom, 'state': issue.state, 'revision': issue.revision,
                   'source': 'local' if issue.creator else 'fixture', 'links': links[issue.id]}
                  for issue in issues_from(events).values()]
        return {'reports': reports, 'issues': issues, 'areas': get_args(Area), 'states': get_args(Status),
                'presets': PRESETS, 'mode': MODE, 'snapshot': SNAPSHOT}

    @app.post('/review/fixtures')
    def fixture(command: ProductFeedback):
        return submit(app.state.store, 'operator-fixture', command, source='fixture')

    @app.get('/review/{receipt}')
    def read(receipt: UUID):
        return detail(app.state.store.get(str(receipt)))

    @app.post('/review/{receipt}/investigate')
    def run(receipt: UUID, command: StartRun):
        return detail(run_review(app.state.store, str(receipt), command.revision))

    @app.post('/review/{receipt}/approve')
    def approve(receipt: UUID, command: ReviewCommand):
        return detail(decide(app.state.store, str(receipt), command, True))

    @app.post('/review/{receipt}/reject')
    def reject(receipt: UUID, command: ReviewCommand):
        return detail(decide(app.state.store, str(receipt), command, False))

    return app
