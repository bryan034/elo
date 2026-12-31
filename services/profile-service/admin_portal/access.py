import os
from datetime import timedelta
from secrets import compare_digest, randbelow, token_urlsafe
from time import time

import pyotp
import qrcode
from fastapi import Depends, HTTPException, Request, Response
from pymongo import MongoClient, ReturnDocument
from pymongo.errors import DuplicateKeyError

from admin_portal.entry import DEVELOPMENT, PUBLIC, SESSION, allowed, configured_owner
from app.core.mail import mail_settings, normalize_email, SmtpMailer
from app.core.passwords import PASSWORD_RULES, hasher, meets_password_rules, password_matches
from app.core.security import digest, keyed, now
from app.schemas.accounts import Done
from app.schemas.admin import AuthenticatorProof, Credentials, Enrollment

SESSION_SECONDS = 3600


def connect():
    return MongoClient(os.environ['MONGODB_URI'], serverSelectionTimeoutMS=4000, tz_aware=True)


def audit(db, action, actor, target=''):
    db.audit.insert_one(dict(action=action, actor=digest(actor), target=target, at=now(),
                             expires=now() + timedelta(days=90)))


def invite(db, mailer, email, role, records=False):
    try:
        address = normalize_email(email)
    except ValueError as exc:
        raise HTTPException(422, 'Enter a valid email address.') from exc
    if not allowed({'_id': address, 'role': role}):
        raise HTTPException(409, 'The configured owner is reserved.')
    try:
        db.members.update_one({'_id': address, 'password': {'$exists': False}, 'role': role},
                              {'$set': {'records': records, 'until': now() + timedelta(minutes=30),
                                        'secret': pyotp.random_base32()}, '$unset': {'invite': ''}}, upsert=True)
    except DuplicateKeyError as exc:
        raise HTTPException(409, 'Already invited or enrolled. Check Team access to manage permissions.') from exc
    mailer.send_message(address, 'Your invitation to elo Admin',
                        f'Sign in at {PUBLIC} with this email. Open Admin to create your admin password and link your authenticator app.\n\n'
                        'This invitation expires in 30 minutes. Do not share it.')


def limited(db, bucket, limit):
    current = int(time()) // 300
    attempt = db.attempts.find_one_and_update(
        {'_id': f'{current}:{bucket}'}, {'$inc': {'count': 1}, '$setOnInsert': {'expires': now() + timedelta(minutes=10)}},
        upsert=True, return_document=ReturnDocument.AFTER)
    if attempt['count'] > limit:
        raise HTTPException(429, 'Try again in five minutes.')


def enrollment(request: Request) -> Enrollment:
    db = request.app.state.db
    address = request.state.email
    member = db.members.find_one({'_id': address})
    if not allowed(member):
        raise HTTPException(404)
    if 'password' in member:
        return Enrollment(email=address)
    if member['until'] <= now():
        raise HTTPException(404)
    limited(db, 'enroll:' + digest(address), 20)
    return setup_key(address, member['secret'])


def setup_key(address, secret):
    qr = qrcode.QRCode()
    qr.add_data(pyotp.TOTP(secret).provisioning_uri(name=address, issuer_name='elo Admin'))
    return Enrollment(email=address, secret=secret, qr=qr.get_matrix())


def reset_hash(request, purpose, code):
    return keyed(os.environ['ADMIN_INTERNAL_TOKEN'], 'admin-reset', purpose, request.state.session_id, code)


def send_reset(request, purpose):
    db = request.app.state.db
    address = request.state.email
    limited(db, 'reset:' + digest(address), 3)
    member = db.members.find_one({'_id': address, 'password': {'$exists': True}})
    if not allowed(member):
        raise HTTPException(404)
    code = f'{randbelow(1000000):06d}'
    request.app.state.mailer.send_code(address, code, subject=f'Your elo Admin {purpose} reset code',
                                       purpose=f'Admin {purpose} reset')
    reset = {'reset_hash': reset_hash(request, purpose, code), 'reset_until': now() + timedelta(minutes=10)}
    result = db.members.update_one({'_id': address, 'password': member['password'], 'secret': member['secret']},
                                   {'$set': reset, '$unset': {'replacement': ''}})
    if not result.matched_count:
        raise HTTPException(409, 'Admin access changed. Reload and try again.')
    audit(db, f'request {purpose} reset', address)
    return Done(ok=True)


def request_reset(request: Request) -> Done:
    return send_reset(request, 'password')


def request_authenticator(request: Request) -> Done:
    return send_reset(request, 'authenticator')


def replace_authenticator(data: AuthenticatorProof, request: Request) -> Enrollment:
    db = request.app.state.db
    address = request.state.email
    limited(db, 'replace:' + digest(address), 5)
    member = db.members.find_one({'_id': address})
    if not allowed(member) or not password_matches(member.get('password'), data.password.get_secret_value()):
        raise HTTPException(400, 'Check your admin password and email code.')
    proof = reset_hash(request, 'authenticator', data.email_code)
    secret = pyotp.random_base32()
    replacement = {'secret': secret, 'session': request.state.session_id, 'until': now() + timedelta(minutes=10)}
    result = db.members.update_one(
        {'_id': address, 'password': member['password'], 'reset_hash': proof, 'reset_until': {'$gt': now()}},
        {'$set': {'replacement': replacement}, '$unset': {'reset_hash': '', 'reset_until': ''}})
    if not result.modified_count:
        raise HTTPException(400, 'Check your admin password and email code.')
    return setup_key(address, secret)


def login(data: Credentials, request: Request, response: Response):
    db = request.app.state.db
    address = data.email.strip().casefold()
    limited(db, 'all', 100)
    limited(db, digest(address), 8)
    member = db.members.find_one({'_id': address})
    if not allowed(member) or address != request.state.email:
        member = None
    at = now()
    step = int(at.timestamp()) // 30
    guard = {'_id': address, 'last_step': {'$not': {'$gte': step}}}
    key = token_urlsafe(32)
    changes = {'session': digest(key), 'expires': now() + timedelta(seconds=SESSION_SECONDS), 'last_step': step}
    changes['elo_session'] = request.state.session_id
    password = data.password.get_secret_value()
    pending = member is not None and 'password' not in member
    secret = member and member['secret']
    action = 'login'
    if data.replace_authenticator:
        replacement = (member or {}).get('replacement')
        if not replacement or data.reset_code or pending:
            raise HTTPException(400, 'Request a new authenticator reset.')
        secret = replacement['secret']
        guard = {'_id': address, 'password': member['password'], 'replacement.secret': secret,
                 'replacement.session': request.state.session_id, 'replacement.until': {'$gt': at}}
        valid = password_matches(member['password'], password)
        changes['secret'] = secret
        action = 'replace authenticator'
    elif pending or data.reset_code:
        if not meets_password_rules(password):
            raise HTTPException(422, PASSWORD_RULES)
        if data.reset_code:
            action = 'reset password'
            proof = reset_hash(request, 'password', data.reset_code)
            valid = member and not pending and compare_digest(member.get('reset_hash', ''), proof)
            guard.update(reset_hash=proof, reset_until={'$gt': at}, password={'$exists': True})
        else:
            valid = pending
            guard.update(until={'$gt': at}, password={'$exists': False})
    else:
        guard['password'] = (member or {}).get('password')
        valid = password_matches(guard['password'], password)
    if valid and pyotp.TOTP(secret).verify(data.code, for_time=at):
        if pending or data.reset_code:
            changes['password'] = hasher.hash(password)
        guard['secret'] = member['secret']
        clear = {'invite': '', 'until': '', 'reset_hash': '', 'reset_until': '', 'replacement': ''}
        if db.members.update_one(guard, {'$set': changes, '$unset': clear}).modified_count:
            audit(db, action, address)
            response.set_cookie(SESSION, key, path='/admin', max_age=SESSION_SECONDS, secure=True, httponly=True, samesite='strict')
            return {'role': member['role']}
    audit(db, 'denied', address)
    raise HTTPException(401, 'Sign-in failed. Check your credentials and use a fresh code.')


def current(request: Request):
    key = request.cookies.get(SESSION)
    if key:
        member = request.app.state.db.members.find_one({'session': digest(key), 'expires': {'$gt': now()}},
                                                       {'role': 1, 'records': 1, 'elo_session': 1})
        if (allowed(member) and member['_id'] == request.state.email
                and member.get('elo_session') == request.state.session_id):
            return member
    raise HTTPException(401)


def manager(member=Depends(current)):
    if member['role'] not in {'manager', 'owner'}:
        raise HTTPException(403)
    return member


def analyst(member=Depends(current)):
    if member['role'] != 'owner' and not member.get('records'):
        raise HTTPException(403)
    return member


def owner(member=Depends(current)):
    if member['role'] != 'owner':
        raise HTTPException(403)
    return member


if __name__ == '__main__':
    if not configured_owner():
        raise SystemExit('Set ADMIN_OWNER_EMAIL before inviting the owner.')
    with connect() as client:
        invite(client.elo_portal, SmtpMailer(mail_settings('development' if DEVELOPMENT else 'production')), configured_owner(), 'owner')
