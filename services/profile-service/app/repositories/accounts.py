"""Server-owned account identities and revocable, attempt-bound sessions."""
from datetime import timedelta
from secrets import token_urlsafe
from uuid import uuid4
from fastapi import HTTPException
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from app.domain.billing import effective_account_type, premium_acc_access, week_token_balance
from app.domain.legal import OUTDATED_DOCUMENTS, acceptance, acceptance_required, is_current
from dataclasses import replace as replace_fields
from app.core.linkedin import for_browser_host, verify_linkedin
from app.core.mail import normalize_email
from app.core.passwords import PASSWORD_RULES, hasher, meets_password_rules, password_matches
from app.core.devices import device_label
from app.core.security import digest, keyed, now
from app.repositories.account_deletion import AccountDeletionRepository
from app.repositories.billing import PremiumInviteRepository, WeekTokenRepository, with_premium_rules
from app.repositories.expert_email import ExpertEmailRepository
from app.repositories.verification import VerificationRepository
from app.repositories.password_reset import PasswordResetRepository

CONSENT_REQUIRED = 'Accept the current Terms of Service and Privacy Policy to create an account.'


def public_session_id(key):
    return digest('device:' + key)[:24]


class AccountRepository:
    def __init__(self, database, mailer=None, *, billing_livemode: bool | None = None):
        self.accounts, self.flows, self.sessions = database.accounts, database.auth_flows, database.auth_sessions
        self.mailer = mailer
        self.billing_livemode = billing_livemode
        self.verification = VerificationRepository(database)
        self.password_reset = PasswordResetRepository(database, self.verification)
        self.expert_email = ExpertEmailRepository(database, self.verification)
        self.accounts.create_index('identity', unique=True)
        self.accounts.create_index('id')
        self.accounts.create_index('owner', unique=True, partialFilterExpression={'owner': {'$type': 'string'}})
        self.sessions.create_index('expires_at', expireAfterSeconds=0)
        self.sessions.create_index('account_id')
        self.flows.create_index('expires_at', expireAfterSeconds=0)
        database.purchase_interest.create_index('expires_at', expireAfterSeconds=0)
        AccountDeletionRepository(database).recover()

    def local_accounts(self):
        return list(self.accounts.find({'provider': 'local_test', 'email': {'$type': 'string'}},
            {'_id': 0, 'id': 1, 'name': 1, 'email': 1}).sort('created_at', 1))

    def begin(self, data, settings):
        key = digest(data.flow_id)
        for _ in range(5):
            existing = self.flows.find_one({'_id': key})
            if existing and existing['generation'] >= data.generation:
                if (existing['generation'] == data.generation and existing['attempt'] == digest(data.attempt_id)
                    and existing['status'] == 'pending' and existing['intent'] == data.intent and existing.get('auth_mode') == settings.mode
                    and existing['attempt_expires_at'].replace(tzinfo=now().tzinfo) > now()):
                    return {'nonce': existing['nonce']}
                raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
            record = {'_id': key, 'generation': data.generation, 'attempt': digest(data.attempt_id), 'intent': data.intent,
                      'auth_mode': settings.mode, 'nonce': token_urlsafe(32), 'status': 'pending',
                      'expires_at': now() + timedelta(minutes=10), 'attempt_expires_at': now() + timedelta(minutes=10), 'active_session': None}
            if existing:
                if self.flows.replace_one({'_id': key, 'generation': existing['generation']}, record).modified_count:
                    return {'nonce': record['nonce']}
            else:
                try:
                    self.flows.insert_one(record)
                    return {'nonce': record['nonce']}
                except DuplicateKeyError:
                    pass
        raise HTTPException(409, 'That sign-in attempt has expired. Start again.')

    def attempt(self, data, settings):
        flow = self.flows.find_one({'_id': digest(data.flow_id), 'attempt': digest(data.attempt_id)})
        if (not flow or flow['status'] not in ('pending', 'completed') or flow.get('auth_mode') != settings.mode
            or flow['attempt_expires_at'].replace(tzinfo=now().tzinfo) <= now()):
            raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        return flow

    def start_linkedin(self, data, settings, host=None):
        if not settings.linkedin:
            raise HTTPException(404, 'LinkedIn sign-in is disabled.')
        flow = self.attempt(data, settings)
        state = token_urlsafe(32)
        linkedin = for_browser_host(settings.linkedin, settings.environment, host)
        saved = {'linkedin_state': digest(state), 'linkedin_redirect': linkedin.redirect_uri}
        result = self.flows.update_one(
            {'_id': flow['_id'], 'attempt': flow['attempt'], 'status': 'pending', 'fingerprint': {'$exists': False}},
            {'$set': saved})
        if not result.modified_count:
            raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        return {'url': linkedin.authorization_url(state), 'state': state}

    def linkedin_claims(self, callback, flow, settings):
        if not settings.linkedin:
            raise HTTPException(401, 'LinkedIn sign-in is disabled.')
        pending = self.flows.update_one(
            {'_id': flow['_id'], 'attempt': flow['attempt'], 'status': 'pending', 'fingerprint': {'$exists': False},
             'linkedin_state': digest(callback.state), 'attempt_expires_at': {'$gt': now()}},
            {'$unset': {'linkedin_state': ''}})
        if not pending.modified_count:
            raise HTTPException(409, 'That LinkedIn attempt has expired. Start again.')
        linkedin = settings.linkedin
        if flow.get('linkedin_redirect') and flow['linkedin_redirect'] != linkedin.redirect_uri:
            linkedin = replace_fields(linkedin, redirect_uri=flow['linkedin_redirect'])
        return verify_linkedin(callback.code, linkedin)

    def confirm_name(self, account, name):
        result = self.accounts.update_one(
            {'id': account['id'], 'provider': {'$in': ['google', 'linkedin']}, 'name_confirmation_required': True},
            {'$set': {'name': name}, '$unset': {'name_confirmation_required': ''}})
        if not result.matched_count and not self.accounts.find_one(
                {'id': account['id'], 'provider': {'$in': ['google', 'linkedin']}, 'name': name}):
            raise HTTPException(409, 'Your name was already saved. Reload to see it.')

    def change_name(self, account, name):
        self.accounts.update_one({'id': account['id']}, {'$set': {'name': name}, '$unset': {'name_confirmation_required': ''}})

    def finish(self, data, settings, verify, source):
        flow = self.attempt(data, settings)
        consent = data.legal if flow['intent'] == 'register' else None
        fingerprint = keyed(settings.otp_secret, flow['intent'], data.name, data.email, data.password,
                            data.credential, digest(data.session_token),
                            *((data.linkedin.model_dump(),) if data.linkedin else ()),
                            *((consent.terms_version, consent.privacy_version, consent.marketing_emails) if consent else ()))
        if flow.get('fingerprint'):
            if flow['fingerprint'] != fingerprint:
                raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        else:
            account, registration, replaces, step_up = self.authenticate(data, flow, settings, verify, source)
            changes = {'fingerprint': fingerprint, 'account_id': account['id'], 'session_hash': digest(data.session_token)}
            if step_up:
                changes['password_step_up'] = True
            if account.get('password_hash'):
                changes['credential_hash'] = account['password_hash']
            if registration:
                changes.update(registration_candidate=account, registration_replaces=replaces)
            claim = self.flows.update_one({'_id': flow['_id'], 'attempt': flow['attempt'], 'status': 'pending', 'fingerprint': {'$exists': False}},
                {'$set': changes})
            if not claim.modified_count:
                current = self.flows.find_one({'_id': flow['_id'], 'attempt': flow['attempt']})
                if not current or current.get('fingerprint') != fingerprint or current['status'] not in ('pending', 'completed'):
                    raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
            flow = self.attempt(data, settings)
        account = self.bound_account(flow)
        if flow.get('registration_candidate') and flow.get('otp_verified'):
            account = self.activate_registration(flow)
        if not account.get('email_verified') or (flow.get('password_step_up') and not flow.get('otp_verified')):
            return self.verification.send(flow, account, settings, self.mailer)
        return self.publish(data, flow, account, settings)

    def authenticate(self, data, flow, settings, verify, source):
        federated = data.credential is not None or data.linkedin is not None
        if flow['intent'] == 'register':
            if not data.legal and not federated:
                raise HTTPException(422, CONSENT_REQUIRED)
            if data.legal and not is_current(data.legal.terms_version, data.legal.privacy_version):
                raise HTTPException(422, OUTDATED_DOCUMENTS)
        if federated:
            if data.email is not None or data.password is not None or data.name is not None:
                raise HTTPException(422, 'Choose one sign-in method.')
            if data.linkedin:
                if data.credential is not None:
                    raise HTTPException(422, 'Choose one sign-in method.')
                claims = self.linkedin_claims(data.linkedin, flow, settings)
                provider = 'linkedin'
            else:
                if settings.mode != 'google' and not settings.google_client_id:
                    raise HTTPException(401, 'Google sign-in didn’t work. Try again.')
                claims = verify(data.credential, settings.google_client_id, flow['nonce'])
                provider = 'google'
            subject = claims.get('sub')
            if not isinstance(subject, str) or not subject.strip() or len(subject) > 255 or not subject.isprintable():
                raise HTTPException(401, 'We couldn’t verify your account. Try again.')
            try:
                if claims.get('email_verified') is not True or not isinstance(claims.get('email'), str):
                    raise ValueError
                email = normalize_email(claims['email'])
            except ValueError as exc:
                raise HTTPException(401, 'Your account needs a verified email. Verify it with your provider, or sign up with email.') from exc
            identity = provider + ':' + subject
            supplied = claims.get('name')
            name = (supplied.strip() if isinstance(supplied, str) and supplied.isprintable() else '')[:80] or email.split('@')[0]
        else:
            if not data.email or not data.password:
                raise HTTPException(422, 'Enter your email address and password.')
            email = data.email
            provider = 'local_test' if settings.mode == 'local_test' else 'email'
            identity = provider + ':' + email
            name = (data.name or '').strip() or email.split('@')[0]
            if flow['intent'] == 'register':
                if not meets_password_rules(data.password):
                    raise HTTPException(422, PASSWORD_RULES)
                self.verification.limit(settings.otp_secret, 'registration-source', source, 100)
                self.verification.limit(settings.otp_secret, 'registration-account-source', [identity, source], 10)
        account = self.accounts.find_one({'identity': identity})
        if provider == 'google' and account and not account.get('email'):
            self.accounts.update_one({'id': account['id'], 'email': {'$exists': False}},
                                     {'$set': {'email': email, 'email_verified': False}})
            account = self.accounts.find_one({'id': account['id']})
        if flow['intent'] == 'login':
            if federated:
                if not account:
                    raise HTTPException(404, 'We couldn’t find an account with that email. Create one to get started.')
                return account, False, None, False
            buckets = self.verification.password_buckets(settings.otp_secret, identity, source)
            self.verification.check_password_source(buckets)
            if not password_matches((account or {}).get('password_hash'), data.password):
                self.verification.failed_password(buckets)
                if not account:
                    raise HTTPException(404, 'No account was found for this email address. Create a new account to get started.')
                raise HTTPException(401, 'Email or password is incorrect.')
            step_up = account.get('email_verified') and self.verification.password_needs_mailbox(buckets[0])
            return account, False, None, step_up
        if account:
            if federated and not account.get('email_verified') and account.get('created_by') == digest(data.attempt_id):
                return account, False, None, False
            if federated:
                raise HTTPException(409, 'An account already exists. Sign in with the same provider instead.')
            if not self.reclaimable_reservation(account):
                raise HTTPException(409, 'An account already exists for this email address. Sign in or use Forgot password.')
        identifier = str(uuid4())
        candidate = {'id': identifier, 'identity': identity, 'provider': provider, 'email': email,
                     'name': name, 'owner': identity if federated else provider + ':' + identifier,
                     'created_at': now(), 'created_by': digest(data.attempt_id), 'email_verified': False,
                     'account_type': 'free'}
        if data.legal:
            candidate['marketing_emails'] = data.legal.marketing_emails
            candidate['legal'] = acceptance(data.legal.terms_version, data.legal.privacy_version, now())
        if federated:
            candidate['name_confirmation_required'] = True
        else:
            candidate['password_hash'] = hasher.hash(data.password)
        return candidate, True, account['id'] if account else None, False

    def bound_account(self, flow):
        account = flow.get('registration_candidate') or self.accounts.find_one({'id': flow.get('account_id')})
        if not account:
            raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        if flow.get('credential_hash') != account.get('password_hash'):
            raise HTTPException(409, 'You’ve been signed out. Sign in again to continue.')
        return account

    def reclaimable_reservation(self, account):
        """Only the old, empty email-signup record may be replaced after OTP proof."""
        allowed = {'_id', 'id', 'identity', 'provider', 'email', 'name', 'owner',
                   'created_at', 'created_by', 'email_verified', 'password_hash', 'account_type'}
        provider = account.get('provider')
        if (provider not in ('email', 'local_test') or account.get('email_verified') is not False
            or set(account) - allowed
            or any(not isinstance(account.get(key), str) or not account[key]
                   for key in ('id', 'email', 'password_hash', 'created_by'))
            or account.get('identity') != provider + ':' + account.get('email', '')
            or account.get('owner') != provider + ':' + account.get('id', '')):
            return False
        database = self.accounts.database
        return not any((database.profile_versions.find_one({'owner': account['owner']}, {'_id': 1}),
                        database.profile_mutations.find_one({'owner': account['owner']}, {'_id': 1}),
                        database.capability_mutations.find_one({'user_id': account['id']}, {'_id': 1}),
                        self.sessions.find_one({'account_id': account['id']}, {'_id': 1})))

    def activate_registration(self, flow):
        if not flow.get('otp_verified'):
            raise HTTPException(409, 'Verify your email before creating an account.')
        candidate = flow['registration_candidate']
        marker = {'flow': flow['_id'], 'attempt': flow['attempt'], 'fingerprint': flow['fingerprint']}
        activated = {**candidate, 'email_verified': True, 'email_verified_at': now(), 'registration_attempt': marker}
        current = self.accounts.find_one({'identity': candidate['identity']})
        if current and current.get('id') == candidate['id'] and current.get('registration_attempt') == marker:
            activated = current
        elif current:
            if current.get('id') != flow.get('registration_replaces') or not self.reclaimable_reservation(current):
                raise HTTPException(409, 'An account already exists for this email address. Sign in or use Forgot password.')
            activated = self.accounts.find_one_and_replace(
                {'_id': current['_id'], '$expr': {'$eq': ['$$ROOT', {'$literal': current}]}},
                activated, return_document=ReturnDocument.AFTER)
            if activated is None:
                activated = self.accounts.find_one({'identity': candidate['identity']})
        else:
            try:
                self.accounts.insert_one(activated)
            except DuplicateKeyError:
                activated = self.accounts.find_one({'identity': candidate['identity']})
        if (not activated or activated.get('id') != candidate['id']
            or activated.get('registration_attempt') != marker):
            raise HTTPException(409, 'An account already exists for this email address. Sign in or use Forgot password.')
        if flow.get('registration_replaces'):
            self.flows.update_many({'account_id': flow['registration_replaces']},
                                   {'$set': {'status': 'cancelled', 'active_session': None}})
            self.sessions.update_many({'account_id': flow['registration_replaces']}, {'$set': {'revoked': True}})
        return activated

    def publish(self, data, flow, account, settings):
        session_hash = digest(data.session_token)
        if flow.get('session_hash') != session_hash:
            raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        self.sessions.update_one({'_id': session_hash}, {'$setOnInsert': {
            'account_id': account['id'], 'flow': flow['_id'], 'auth_mode': settings.mode,
            'credential_hash': account.get('password_hash'),
            'expires_at': now() + timedelta(hours=24), 'revoked': False}}, upsert=True)
        updated = self.flows.update_one({'_id': flow['_id'], 'attempt': flow['attempt'], 'status': 'pending',
                                        'fingerprint': flow['fingerprint']},
            {'$set': {'status': 'completed', 'active_session': session_hash, 'expires_at': now() + timedelta(days=2)},
             '$unset': {'registration_candidate': '', 'registration_replaces': ''}})
        if not updated.modified_count:
            latest = self.flows.find_one({'_id': flow['_id']})
            if not latest or latest.get('status') != 'completed' or latest.get('fingerprint') != flow['fingerprint']:
                raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        return self.session(data.session_token, settings)

    def verify_email(self, data, settings):
        flow = self.attempt(data, settings)
        if flow.get('session_hash') != digest(data.session_token) or not flow.get('account_id'):
            raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        account = self.bound_account(flow)
        verified = self.verification.consume(data, flow, account, settings)
        if verified.get('registration_candidate'):
            account = self.activate_registration(verified)
        elif not verified.get('password_step_up'):
            updated = self.accounts.update_one({'id': account['id'], 'identity': account['identity'], 'email': account['email']},
                                              {'$set': {'email_verified': True, 'email_verified_at': now()}})
            if not updated.matched_count:
                raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        return self.publish(data, verified, account, settings)

    def resend(self, data, settings):
        flow = self.attempt(data, settings)
        if flow['status'] != 'pending' or flow.get('session_hash') != digest(data.session_token) or not flow.get('account_id'):
            raise HTTPException(409, 'That sign-in attempt has expired. Start again.')
        return self.verification.send(flow, self.bound_account(flow), settings, self.mailer, resend=True)

    def session_identity(self, session_id, settings):
        session = self.sessions.find_one({'_id': session_id, 'revoked': False, 'expires_at': {'$gt': now()}})
        if (not session or (settings and session.get('auth_mode') != settings.mode)
            or not self.flows.find_one({'_id': session['flow'], 'active_session': session['_id'], 'status': 'completed'}, {'_id': 1})):
            raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        account = self.accounts.find_one({'id': session['account_id'], 'email_verified': True, 'deletion': {'$exists': False}})
        if not account:
            raise HTTPException(401, 'Verify your email and sign in again.')
        if settings and account['provider'] == 'linkedin' and not settings.linkedin:
            raise HTTPException(401, 'LinkedIn sign-in is disabled.')
        if session.get('credential_hash') != account.get('password_hash'):
            raise HTTPException(401, 'You’ve been signed out. Sign in again to continue.')
        return session, account

    def session(self, token, settings=None):
        session, account = self.session_identity(digest(token), settings)
        account = with_premium_rules(self.accounts, PremiumInviteRepository(self.accounts).claim(account))
        account = WeekTokenRepository(self.accounts).grant_monthly(account, self.billing_livemode)
        plan = effective_account_type(account, self.billing_livemode)
        return {**account, 'account_type': plan,
                'premium_welcome': (account.get('premium_welcome_version')
                                    if plan == 'premium' and account.get('premium_welcome') == 'pending' else None),
                'week_tokens': week_token_balance(account), 'premium_acc_access': premium_acc_access(account),
                'legal_acceptance_required': acceptance_required(account),
                'expires_at': session['expires_at'].replace(tzinfo=now().tzinfo)}

    def logout(self, token):
        self.revoke(digest(token))

    def revoke(self, key):
        session = self.sessions.find_one_and_update({'_id': key}, {'$set': {'revoked': True}})
        if session:
            self.flows.update_one({'_id': session['flow'], 'active_session': key}, {'$set': {'active_session': None, 'status': 'cancelled'}})

    def describe_session(self, token, agent):
        self.sessions.update_one({'_id': digest(token), 'device': {'$exists': False}},
                                 {'$set': {'device': device_label(agent), 'signed_in_at': now()}})

    def live_sessions(self, token, settings):
        """The caller's account and every session that would still pass session(), current first."""
        account = self.session(token, settings)
        current = digest(token)
        candidates = self.sessions.find(
            {'account_id': account['id'], 'revoked': False, 'expires_at': {'$gt': now()}, 'auth_mode': settings.mode},
            {'flow': 1, 'credential_hash': 1, 'device': 1, 'signed_in_at': 1, 'expires_at': 1})
        rows = [row for row in candidates if row.get('credential_hash') == account.get('password_hash')]
        flows = self.flows.find({'_id': {'$in': [row['flow'] for row in rows]}, 'status': 'completed'}, {'active_session': 1})
        active = {flow['_id']: flow.get('active_session') for flow in flows}
        rows = [row for row in rows if active.get(row['flow']) == row['_id']]
        rows.sort(key=lambda row: (row['_id'] != current, -(row['signed_in_at'].timestamp() if row.get('signed_in_at') else 0)))
        return current, rows

    def signed_in_sessions(self, token, settings):
        current, rows = self.live_sessions(token, settings)
        zone = now().tzinfo
        return [{'id': public_session_id(row['_id']), 'device': row.get('device') or 'Unknown device',
                 'signed_in_at': row['signed_in_at'].replace(tzinfo=zone) if row.get('signed_in_at') else None,
                 'expires_at': row['expires_at'].replace(tzinfo=zone), 'current': row['_id'] == current} for row in rows]

    def sign_out_session(self, token, settings, session_id):
        current, rows = self.live_sessions(token, settings)
        row = next((row for row in rows if public_session_id(row['_id']) == session_id), None)
        if row is None:
            raise HTTPException(404, 'That device is already signed out.')
        if row['_id'] == current:
            raise HTTPException(409, 'Use Sign out to end the session on this device.')
        self.revoke(row['_id'])

    def sign_out_others(self, token, settings):
        current, rows = self.live_sessions(token, settings)
        for row in rows:
            if row['_id'] != current:
                self.revoke(row['_id'])

    def cancel(self, data):
        self.flows.update_one({'_id': digest(data.flow_id), 'attempt': digest(data.attempt_id)},
                             {'$set': {'active_session': None, 'status': 'cancelled'}})
