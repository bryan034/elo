from pathlib import PurePosixPath
from uuid import UUID
import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Query, Response
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from app.core.auth import bearer, current_account
from app.domain.errors import Conflict, CvError
from app.domain.service import detail, summary, selection_view
from app.domain.pagination import decode_cursor, encode_cursor
from app.schemas.cv import NetworkExperienceList, Mutation, RenameMutation, SelectionMutation, ItemMutation, AnswerMutation, PrepareMutation
from app.schemas.cv import CvDetail, CvList, Selection, QuestionEnvelope, Policy, ApiError, ConfirmedContext, CvDeletionResult
from app.clarification.service import answer, prepare, envelope, context_identity, retry_interpretation
from app.domain import reconciliation
from app.schemas.reconciliation import ReconcileMutation, ReconciliationView, CompareSourceMutation
from app.schemas.handoff import AnalysisInput, SourceSnapshot, DeclarationLinks
from app.domain.attachments import assess_links, for_cv
from app.domain.network_experience import suggestions
from app.domain.skill_list import skill_list
from app.schemas.skill_list import SkillList
from app.conversation.intake import read_profile

CONTENT_TYPES = {'pdf': 'application/pdf', 'docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}
ERROR_DESCRIPTIONS = {401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict',
    413: 'Content Too Large', 415: 'Unsupported Media Type', 422: 'Unprocessable Content', 503: 'Service Unavailable'}
router = APIRouter(prefix='/api/v1/cv', responses={code: {'model': ApiError, 'description': description}
    for code, description in ERROR_DESCRIPTIONS.items()})


async def authenticated(request: Request, credentials=Depends(bearer)):
    return await current_account(request, credentials)


def service(request): return request.app.state.service


@router.post('/{cv_id}/profile-review', response_model=CvDetail)
async def save_profile_review(cv_id: str, mutation: Mutation, request: Request, account=Depends(authenticated)):
    async with request.app.state.conversations.skill_rating_lock(account['id'], cv_id):
        document = await run_in_threadpool(service(request).mark_profile_reviewed, account['id'], cv_id, mutation)
    return detail(document)


@router.get('/policy', response_model=Policy)
async def policy(request: Request, account=Depends(authenticated)):
    return {**request.app.state.settings.policy(), 'max_item_chars': 4000,
            'extraction_configured': request.app.state.extractor.configured,
            'upload_allowance': await run_in_threadpool(service(request).upload_allowance, account['id'], account['account_type'])}


@router.get('', response_model=CvList)
async def listing(request: Request, account=Depends(authenticated),
                  limit: int = Query(default=25, ge=1, le=100), cursor: str | None = Query(default=None, max_length=256)):
    repo = request.app.state.repository
    records = await run_in_threadpool(repo.page, account['id'], limit, decode_cursor(cursor))
    conversations = request.app.state.service.repository.conversations
    def with_progress(doc):
        value = summary(doc)
        latest = conversations.latest(account['id'], doc['_id']) if value['status'] == 'ready' else None
        progress = (latest or {}).get('interview_progress') or {}
        if progress.get('total_items'):
            value['review_progress'] = {'reviewed_topics': progress['reviewed_items'], 'total_topics': progress['total_items']}
        return value
    return {'cvs': [await run_in_threadpool(with_progress, doc) for doc in records[:limit]],
            'selection': selection_view(await run_in_threadpool(repo.selection, account['id'])),
            'next_cursor': encode_cursor(records[limit - 1]) if len(records) > limit else None}


@router.get('/declaration-links', response_model=DeclarationLinks)
async def declaration_links(request: Request, account=Depends(authenticated)):
    manual = await declarations(request, account)
    repo = request.app.state.repository
    selection = await run_in_threadpool(repo.selection, account['id'])
    links = await run_in_threadpool(assess_links, repo, account['id'], manual['declarations'], selection['selected_cv_id'])
    return {'declarations_version': manual['version'], 'links': links}


@router.get('/skills', response_model=SkillList)
async def skills(request: Request, cv_id: str | None = Query(default=None, max_length=100), account=Depends(authenticated)):
    """Skills from the given CV (default: the active CV), the chat-built Skills Profile and manual capabilities."""
    if cv_id is None:
        cv_id = (await run_in_threadpool(request.app.state.repository.selection, account['id']))['selected_cv_id']
    document = await run_in_threadpool(service(request).get, account['id'], cv_id) if cv_id else None
    cv = (CvDetail.model_validate(detail(document)).model_dump(mode='json')
          if document and document['operation']['status'] == 'ready' else None)
    if cv:
        await request.app.state.conversations.schedule_skill_levels(account, cv_id)
    unavailable = []
    try: profile = await read_profile(request.app, account)
    except CvError as exc:
        if exc.status == 401: raise
        profile = None
        unavailable.append('chat')
    try: manual = await declarations(request, account)
    except HTTPException as exc:
        if exc.status_code == 401: raise
        manual = None
        unavailable.append('declarations')
    return skill_list(cv, profile, manual, unavailable, cv_id)


@router.post('/uploads', status_code=202, response_model=CvDetail,
    responses={402: {'model': ApiError, 'description': 'Resupplying a saved CV file requires elo Premium.'},
               422: {'model': ApiError, 'description': 'The file is invalid, or its text contains an NRIC or FIN number (code identity_number). Nothing is stored.'},
               429: {'model': ApiError, 'description': 'The free calendar-month CV upload allowance has been used.'}},
    openapi_extra={'requestBody': {'required': True, 'content': {'multipart/form-data': {'schema': {'type': 'object', 'required': ['file', 'mutation_id'], 'properties': {'file': {'type': 'string', 'format': 'binary'}, 'mutation_id': {'type': 'string', 'format': 'uuid'}, 'cv_id': {'type': 'string', 'format': 'uuid'}, 'expected_version': {'type': 'integer', 'minimum': 0}}, 'additionalProperties': False}}}}})
async def upload(request: Request, account=Depends(authenticated)):
    maximum = request.app.state.settings.max_file_bytes
    if not request.headers.get('content-type', '').lower().startswith('multipart/form-data;'):
        raise HTTPException(415, 'Upload one PDF or Word document.')
    async with request.form(max_files=1, max_fields=3, max_part_size=1024) as form:
        file = form.get('file')
        allowed = {'file', 'mutation_id', 'cv_id', 'expected_version'}
        if not isinstance(file, UploadFile) or any(key not in allowed for key in form) or len(form.multi_items()) != len(form):
            raise HTTPException(422, 'Choose one file to upload.')
        try:
            mutation_id = str(UUID(str(form.get('mutation_id', ''))))
            cv_id = str(UUID(str(form['cv_id']))) if form.get('cv_id') else None
            expected = int(str(form['expected_version'])) if form.get('expected_version') is not None else None
            if (cv_id is None) != (expected is None) or (expected is not None and expected < 0): raise ValueError
        except (ValueError, TypeError):
            raise HTTPException(422, 'Something went wrong. Refresh the page and try again.')
        name = PurePosixPath((file.filename or '').replace('\\', '/')).name
        if not name or len(name) > 200 or any(ord(char) < 32 for char in name):
            raise HTTPException(422, 'Rename the file to something shorter and try again.')
        file_type = PurePosixPath(name).suffix.lower()[1:]
        if file_type not in CONTENT_TYPES or file.content_type not in {CONTENT_TYPES[file_type], 'application/octet-stream'}:
            raise HTTPException(422, 'This file’s type doesn’t match its name. Try exporting it again as PDF or Word.')
        data = await file.read(maximum + 1)
        if not data: raise HTTPException(422, 'This file is empty. Choose a PDF or Word document with your CV in it.')
        if len(data) > maximum: raise HTTPException(413, 'This file is too big. Choose one under 2 MB.')
        if file_type == 'pdf' and not data.startswith(b'%PDF-'):
            raise HTTPException(422, 'This file doesn’t look like a PDF. Try exporting it again.')
        if file_type == 'docx' and not data.startswith(b'PK\x03\x04'):
            raise HTTPException(422, 'This file doesn’t look like a Word document. Try saving it again as .docx or as a PDF.')
        result = await run_in_threadpool(service(request).upload, account['id'], account['profile_version'], name,
                                        file_type, data, mutation_id, cv_id, expected, plan=account['account_type'])
    return detail(result)


@router.get('/operations/{operation_id}', response_model=CvDetail)
async def operation(operation_id: str, request: Request, account=Depends(authenticated)):
    return detail(await run_in_threadpool(service(request).operation, account['id'], operation_id))


@router.post('/operations/{operation_id}/retry', response_model=CvDetail)
async def retry(operation_id: str, mutation: Mutation, request: Request, account=Depends(authenticated)):
    return detail(await run_in_threadpool(service(request).retry, account['id'], operation_id, mutation))


@router.put('/selection', response_model=Selection)
async def select(mutation: SelectionMutation, request: Request, account=Depends(authenticated)):
    return selection_view(await run_in_threadpool(service(request).select, account['id'], mutation))


@router.get('/network-experience', response_model=NetworkExperienceList)
async def network_experience(request: Request, account=Depends(authenticated)):
    return {'experiences': await run_in_threadpool(suggestions, request.app.state.repository, account['id'])}


@router.get('/{cv_id}/download', response_class=Response, responses={
    200: {'description': 'Private original CV attachment', 'content': {
        mime: {'schema': {'type': 'string', 'format': 'binary'}} for mime in CONTENT_TYPES.values()}}})
async def download(cv_id: UUID, request: Request, account=Depends(authenticated)):
    file_type, data = await run_in_threadpool(service(request).download, account['id'], str(cv_id))
    return Response(data, media_type=CONTENT_TYPES[file_type], headers={
        'Content-Disposition': f'attachment; filename="CV.{file_type}"',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "sandbox; default-src 'none'",
    })


@router.get('/{cv_id}', response_model=CvDetail)
async def read(cv_id: str, request: Request, account=Depends(authenticated)):
    document = await run_in_threadpool(service(request).get, account['id'], cv_id)
    await request.app.state.conversations.schedule_skill_levels(account, cv_id)
    return detail(document)


@router.patch('/{cv_id}/title', response_model=CvDetail)
async def rename(cv_id: UUID, mutation: RenameMutation, request: Request, account=Depends(authenticated)):
    return detail(await run_in_threadpool(service(request).rename, account['id'], str(cv_id), mutation))


@router.delete('/{cv_id}', response_model=CvDeletionResult)
async def delete(cv_id: UUID, mutation: Mutation, request: Request, account=Depends(authenticated)):
    try:
        result = await run_in_threadpool(service(request).deletion.delete, account['id'], str(cv_id), mutation)
    except OSError:
        raise CvError('Part of elo isn’t responding right now. Try again in a moment.', 503) from None
    await request.app.state.target_provider.delete_cv_chat(account['authorization'], str(cv_id))
    return {**result, 'selection': selection_view(result['selection'])}


@router.patch('/{cv_id}/items/{item_id}', response_model=CvDetail)
async def edit(cv_id: str, item_id: str, mutation: ItemMutation, request: Request, account=Depends(authenticated)):
    return detail(await run_in_threadpool(service(request).edit, account['id'], cv_id, item_id, mutation))


@router.get('/{cv_id}/clarifications', response_model=QuestionEnvelope)
async def clarifications(cv_id: str, request: Request, account=Depends(authenticated)):
    await run_in_threadpool(service(request).get, account['id'], cv_id)
    context = await request.app.state.target_provider.selected_context(account['authorization'])
    doc = await run_in_threadpool(service(request).get, account['id'], cv_id)
    return envelope(doc, context, account.get('cv_review_policy'))


@router.post('/{cv_id}/clarifications/prepare', response_model=QuestionEnvelope)
async def prepare_questions(cv_id: str, mutation: PrepareMutation, request: Request, account=Depends(authenticated)):
    await run_in_threadpool(service(request).get, account['id'], cv_id)
    context = await request.app.state.target_provider.context(account['authorization'], mutation.career_target_id, mutation.career_target_version)
    result = await run_in_threadpool(prepare, service(request), account['id'], cv_id, mutation, context, account.get('cv_review_policy'))
    selected = await request.app.state.target_provider.selected_context(account['authorization'])
    before = ConfirmedContext.model_validate(context) if context is not None else None
    after = ConfirmedContext.model_validate(selected) if selected is not None else None
    if context_identity(before) != context_identity(after):
        raise Conflict('Your selected Career target changed while preparing questions. Refresh and prepare again.')
    return result


@router.put('/{cv_id}/clarifications/{question_id}', response_model=CvDetail)
async def save_answer(cv_id: str, question_id: str, mutation: AnswerMutation, request: Request, account=Depends(authenticated)):
    document = await run_in_threadpool(answer, service(request), account['id'], cv_id, question_id, mutation,
                                       request.app.state.interpreter)
    return detail(await request.app.state.conversations.finish_review_after_interpretation(account, document))


@router.post('/{cv_id}/clarifications/{question_id}/interpretation/retry', response_model=CvDetail)
async def reinterpret_answer(cv_id: str, question_id: str, mutation: Mutation, request: Request, account=Depends(authenticated)):
    document = await run_in_threadpool(retry_interpretation, service(request), account['id'], cv_id,
                                       question_id, mutation, request.app.state.interpreter)
    return detail(await request.app.state.conversations.finish_review_after_interpretation(account, document))


@router.get('/{cv_id}/reconciliation', response_model=ReconciliationView | None)
async def read_reconciliation(cv_id: str, request: Request, account=Depends(authenticated)):
    return reconciliation.view(await run_in_threadpool(service(request).get, account['id'], cv_id))


@router.post('/{cv_id}/reconciliation', response_model=CvDetail)
async def resolve_reconciliation(cv_id: str, mutation: ReconcileMutation, request: Request, account=Depends(authenticated)):
    return detail(await run_in_threadpool(reconciliation.resolve, service(request), account['id'], cv_id, mutation))


@router.post('/{cv_id}/reconciliation/compare', response_model=CvDetail)
async def compare_replacement(cv_id: str, mutation: CompareSourceMutation, request: Request, account=Depends(authenticated)):
    return detail(await run_in_threadpool(reconciliation.compare_source, service(request), account['id'], cv_id, mutation))


async def declarations(request, account):
    try:
        response = await request.app.state.profile_client.get('/api/v1/profile/capabilities',
            headers={'Authorization': account['authorization']})
        if response.status_code == 401: raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        if response.status_code != 200: raise ValueError
        result = response.json()
        if not isinstance(result, dict) or type(result.get('version')) is not int or not isinstance(result.get('declarations'), list): raise ValueError
        return result
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(503, 'Part of elo isn’t responding right now. Try again in a moment.') from exc


@router.get('/{cv_id}/capability-input', response_model=SourceSnapshot)
async def capability_input(cv_id: str, request: Request, expected_version: int = Query(ge=0),
        expected_selection_version: int = Query(ge=0), expected_declarations_version: int = Query(ge=0),
        account=Depends(authenticated)):
    repo = request.app.state.repository
    selected = await run_in_threadpool(repo.selection, account['id'])
    current = await run_in_threadpool(service(request).get, account['id'], cv_id)
    if selected['selected_cv_id'] != cv_id or selected['version'] != expected_selection_version:
        raise Conflict('This was updated somewhere else. Refresh to see the latest, then try again.')
    if current['version'] != expected_version or current['operation']['status'] != 'ready' or current.get('candidate'):
        raise Conflict('The selected CV changed or is not ready. Refresh its saved result.')
    manual = await declarations(request, account)
    if manual['version'] != expected_declarations_version: raise Conflict('Manual capabilities changed. Refresh before continuing.')
    again = await declarations(request, account)
    latest = await run_in_threadpool(service(request).get, account['id'], cv_id)
    current_selection = await run_in_threadpool(repo.selection, account['id'])
    if latest['version'] != expected_version or current_selection['version'] != expected_selection_version or again['version'] != manual['version']:
        raise Conflict('This was updated somewhere else. Refresh to see the latest, then try again.')
    result = detail(current)
    links = await run_in_threadpool(assess_links, repo, account['id'], manual['declarations'], cv_id)
    return {'cv_id': cv_id, 'cv_version': current['version'], 'upload_profile_version': current['profile_version'],
        'declaration_links': links, 'selection_version': selected['version'], 'extraction_version': result['extraction_version'],
        'effective_version': result['effective_version'], 'declarations_version': manual['version'],
        'profile_version': current['profile_version'], 'items': [item for item in result['items'] if not item['removed']],
        'skills': result['skills'], 'declarations': manual['declarations'], 'schema_version': '1', 'normalization_version': '1'}


@router.get('/{cv_id}/analysis-input', response_model=AnalysisInput)
async def analysis_input(cv_id: str, request: Request, expected_version: int = Query(ge=0),
        expected_selection_version: int = Query(ge=0), expected_declarations_version: int = Query(ge=0),
        expected_target_id: str = Query(min_length=1, max_length=100), expected_target_version: int = Query(ge=1),
        expected_target_selection_version: int = Query(ge=1), account=Depends(authenticated)):
    """Target-bound producer snapshot. This endpoint does not start an analysis."""
    await run_in_threadpool(service(request).get, account['id'], cv_id)
    raw = await request.app.state.target_provider.selected_context(account['authorization'])
    target = ConfirmedContext.model_validate(raw) if raw is not None else None
    if target is None or (target.id, target.version, target.selection_version) != (
            expected_target_id, expected_target_version, expected_target_selection_version):
        raise Conflict('Confirm and select the expected Career target before assembling these inputs.')
    snapshot = await capability_input(cv_id, request, expected_version, expected_selection_version,
                                      expected_declarations_version, account)
    document = await run_in_threadpool(service(request).get, account['id'], cv_id)
    if any(q.get('interpretation_status') in {'pending', 'failed'} and not q.get('reconciliation_required')
           for q in document['clarifications']):
        raise Conflict('A saved explanation still needs interpretation. Retry it before using these inputs.')
    current_raw = await request.app.state.target_provider.selected_context(account['authorization'])
    current_target = ConfirmedContext.model_validate(current_raw) if current_raw is not None else None
    latest = await run_in_threadpool(service(request).get, account['id'], cv_id)
    selection = await run_in_threadpool(request.app.state.repository.selection, account['id'])
    manual = await declarations(request, account)
    if (context_identity(current_target) != context_identity(target) or latest['version'] != expected_version
            or selection['version'] != expected_selection_version or manual['version'] != expected_declarations_version):
        raise Conflict('This was updated somewhere else. Refresh to see the latest, then try again.')
    return {'schema_version': '2', 'capabilities': snapshot, 'target': target.model_dump(mode='json'),
            'requires_consumer_revalidation': True}


@router.get('/{cv_id}/assessment-input', response_model=SourceSnapshot)
async def assessment_source(cv_id:str,request:Request,expected_version:int=Query(ge=0),
        expected_selection_version:int=Query(ge=0),expected_declarations_version:int=Query(ge=0),account=Depends(authenticated)):
    """Effective source snapshot; Assessment separately binds the full Career goal."""
    snapshot=await capability_input(cv_id,request,expected_version,expected_selection_version,expected_declarations_version,account)
    document=await run_in_threadpool(service(request).get,account['id'],cv_id)
    if any(q.get('interpretation_status') in {'pending','failed'} and not q.get('reconciliation_required') for q in document['clarifications']):
        raise Conflict('A saved explanation still needs interpretation. Retry it before assessment.')
    if document['version']!=expected_version: raise Conflict('This was updated somewhere else. Refresh to see the latest, then try again.')
    kept={d['id'] for d in for_cv(snapshot['declarations'],cv_id)}
    return {**snapshot,'declarations':[d for d in snapshot['declarations'] if d['id'] in kept],
        'declaration_links':[link for link in snapshot['declaration_links'] if link['declaration_id'] in kept]}
