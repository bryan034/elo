from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request

from app.core.auth import current_account
from app.feedback.intake import submit
from app.repositories.product_feedback import Conflict, Missing
from app.schemas.product_feedback import FeedbackReceipt, ProductFeedback

router = APIRouter(prefix='/api/v1/profile', tags=['Synthetic product feedback'])


def available(request: Request):
    if request.app.state.feedback is None:
        raise HTTPException(404, 'Product feedback is disabled.')
    origin = request.headers.get('origin')
    if (origin and origin != f'http://{request.headers.get("host")}'
            or request.headers.get('sec-fetch-site', 'same-origin') != 'same-origin'):
        raise HTTPException(403, 'Submit feedback from Settings.')
    return request.app.state.feedback


@router.post('/product-feedback', response_model=FeedbackReceipt, responses={
    401: {'description': 'A verified local test session is required.'},
    403: {'description': 'Same-origin request and current legal acceptance required.'},
    404: {'description': 'Synthetic feedback is disabled.'},
    409: {'description': 'Mutation ID already used for a different report.'},
    413: {'description': 'Request exceeds 24 KiB.'},
    429: {'description': 'Too many requests. Retry later.'},
    503: {'description': 'Storage unavailable. Retry with the same mutation ID.'},
})
def product_feedback(command: ProductFeedback, repo: Annotated[object, Depends(available)],
                     account: Annotated[dict, Depends(current_account)]):
    if account['provider'] != 'local_test' or account['legal_acceptance_required']:
        raise HTTPException(403, 'A verified tester must accept the current terms and privacy policy.')
    try:
        return submit(repo, account['id'], command)
    except Conflict:
        raise HTTPException(409, 'That submission ID is already in use.') from None
    except Missing:
        raise HTTPException(401, 'Sign in again to continue.') from None
