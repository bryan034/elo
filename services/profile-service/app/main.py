import logging
import os
from anyio import CapacityLimiter, create_task_group, sleep, to_thread
from contextlib import asynccontextmanager
from typing import Annotated
from fastapi import BackgroundTasks, Depends, FastAPI, HTTPException, Request
from elo_shared.dev_reset import dev_reset_enabled
from fastapi.responses import JSONResponse
from fastapi.exceptions import RequestValidationError
from pymongo import MongoClient
from pymongo.errors import PyMongoError
from stripe import StripeError
from app.api.v1.profile import router
from app.api.v1.analytics import router as analytics_router
from app.repositories.analytics import Analytics
from app.core.auth import auth_settings, current_owner
from app.api.v1.accounts import router as account_router
from app.api.v1.billing import router as billing_router
from app.api.v1.expert_email import router as expert_email_router
from app.api.v1.week_tokens import router as week_token_router
from app.api.v1.account_deletion import router as account_deletion_router
from app.api.v1.product_feedback import router as feedback_router
from app.feedback.intake import enabled as feedback_enabled
from app.repositories.product_feedback import FeedbackRepository
from app.clients.assessment import notify_inputs_changed
from app.clients.stripe_billing import BillingProviderError, StripeBilling
from app.core.billing import payments_enabled, stripe_settings
from app.domain.subscriptions import BillingService
from app.repositories.accounts import AccountRepository
from app.repositories.billing import BillingRepository
from app.repositories.profile import ProfileRepository
from app.core.mail import SmtpMailer, mail_settings
from app.api.v1.capabilities import router as capability_router
from app.repositories.capabilities import CapabilityRepository
from app.api.v1.skills_profile import router as skills_profile_router
from app.api.v1.privacy import router as privacy_router
from app.api.v1.legal import router as legal_router
from app.schemas.accounts import AccountTypeChange

logger = logging.getLogger(__name__)


async def retry_billing_cleanup(billing):
    while True:
        await to_thread.run_sync(billing.retry_cleanup)
        await sleep(60)


def create_app(repository=None, accounts=None, mailer=None, capabilities=None):
    @asynccontextmanager
    async def lifespan(app):
        app.state.auth_settings = auth_settings()
        app.state.capability_limiter = CapacityLimiter(8)
        app.state.payments_enabled = payments_enabled()
        stripe = stripe_settings(app.state.auth_settings.environment) if app.state.payments_enabled else None
        client = None
        if repository is None:
            uri = os.getenv("MONGODB_URI")
            if not uri:
                raise RuntimeError("Set MONGODB_URI before starting the profile service.")
            client = MongoClient(uri, serverSelectionTimeoutMS=5000)
            database = client[os.getenv("MONGODB_DATABASE", "elo_profile")]
            app.state.repository = ProfileRepository(database)
            app.state.accounts = AccountRepository(
                database, mailer or SmtpMailer(mail_settings(app.state.auth_settings.environment)),
                billing_livemode=stripe.livemode if stripe else None,
            )
            if len(os.getenv('ADMIN_INTERNAL_TOKEN', '')) >= 32:
                Analytics(app.state.accounts).indexes()
            app.state.capabilities = CapabilityRepository(database)
        else:
            app.state.repository = repository
            app.state.accounts = accounts
            app.state.capabilities = capabilities or (CapabilityRepository(accounts.accounts.database) if accounts is not None else None)
        try:
            app.state.feedback = (FeedbackRepository(app.state.accounts.accounts.database)
                                  if feedback_enabled() and app.state.accounts is not None else None)
            app.state.billing = (BillingService(BillingRepository(app.state.accounts.accounts), StripeBilling(stripe))
                                 if stripe else None)
            async with create_task_group() as workers:
                if app.state.billing:
                    workers.start_soon(retry_billing_cleanup, app.state.billing)
                try:
                    yield
                finally:
                    workers.cancel_scope.cancel()
        finally:
            if client is not None:
                client.close()

    app = FastAPI(title="elo profile API", version="0.1.0", description="Verified email/password accounts, optional Google and LinkedIn, and revocable owner-scoped sessions.", lifespan=lifespan)
    app.include_router(router)
    app.include_router(account_router)
    app.include_router(account_deletion_router)
    app.include_router(feedback_router)
    app.include_router(billing_router)
    app.include_router(analytics_router)
    app.include_router(week_token_router)
    app.include_router(expert_email_router)
    app.include_router(capability_router)
    app.include_router(skills_profile_router)
    app.include_router(privacy_router)
    app.include_router(legal_router)

    if dev_reset_enabled():
        @app.post("/api/v1/profile/dev/reset", include_in_schema=False)
        def dev_reset(request: Request, background: BackgroundTasks, owner: Annotated[str, Depends(current_owner)]):
            capabilities = request.app.state.capabilities
            if capabilities is None:
                raise HTTPException(503, "We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.")
            account = capabilities.account(owner)
            capabilities.accounts.update_one({"owner": owner}, {"$unset": {
                "capability_declarations": "", "declarations_version": "", "capability_last_mutation": "",
                "skills_profile": "", "skills_profile_last_mutation": ""}})
            deleted = capabilities.receipts.delete_many({"user_id": account["id"]}).deleted_count
            if account.get("capability_declarations") or account.get("declarations_version"):
                background.add_task(notify_inputs_changed, request.headers.get("Authorization", ""))
            return {"deleted": {"capability_mutations": deleted} if deleted else {}}

        @app.put("/api/v1/profile/dev/account-type", include_in_schema=False)
        def dev_account_type(request: Request, change: AccountTypeChange,
                             owner: Annotated[str, Depends(current_owner)]):
            capabilities = request.app.state.capabilities
            if capabilities is None:
                raise HTTPException(503, "We couldn’t reach your saved work just now. Nothing was lost — try again in a moment.")
            changed = capabilities.accounts.update_one(
                {"owner": owner}, {"$set": {"dev_account_type_override": change.account_type}},
            )
            if not changed.matched_count:
                raise HTTPException(401, "You’ve been signed out. Sign in again to continue.")
            return {"account_type": change.account_type}

    @app.middleware("http")
    async def private_responses(request, call_next):
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        response.headers["Pragma"] = "no-cache"
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError):
        if request.url.path == '/api/v1/profile/product-feedback':
            return JSONResponse(status_code=422, content={'detail': 'Check the area and enter 1 to 2,000 characters.'})
        return JSONResponse(status_code=422, content={"detail": [
            {"loc": list(error["loc"]), "msg": error["msg"], "type": error["type"]}
            for error in exc.errors()
        ]})

    @app.exception_handler(PyMongoError)
    async def database_error(request: Request, exc: PyMongoError):
        return JSONResponse(status_code=503, content={"detail": "We couldn’t reach your saved work just now. Nothing was lost — try again in a moment."})

    @app.exception_handler(StripeError)
    @app.exception_handler(BillingProviderError)
    async def billing_error(request: Request, exc):
        logger.warning('Stripe billing request failed (%s).', type(exc).__name__)
        return JSONResponse(status_code=503, content={"detail": "Payments aren’t available right now. Try again in a few minutes."})

    return app


app = create_app()
