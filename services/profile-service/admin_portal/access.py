import os
from datetime import timedelta
from secrets import token_urlsafe
from time import time

import pyotp
from fastapi import Depends, HTTPException, Request, Response
from app.schemas.admin import Credentials, Ticket
from pymongo import MongoClient, ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.core.mail import mail_settings, normalize_email, SmtpMailer
from app.core.passwords import hasher, password_matches
from app.core.security import digest, now

ORIGIN = 'https://admin.elocareers.com'
COOKIE = '__Host-elo_admin'
SESSION_SECONDS = 3600


def connect():
    return MongoClient(os.environ['MONGODB_URI'], serverSelectionTimeoutMS=4000, tz_aware=True)


def audit(db, action, actor, target=''):
    db.audit.insert_one(dict(action=action, actor=digest(actor), target=target, at=now(),
                             expires=now() + timedelta(days=90)))


def invite(db, mailer, email, role):
    try:
        address = normalize_email(email)
    except ValueError as exc:
        raise HTTPException(422, 'Enter a valid email address.') from exc
    key = token_urlsafe(32)
    try:
        db.members.update_one({'_id': address, 'password': {'$exists': False}, 'role': role},
                              {'$set': {'invite': digest(key), 'until': now() + timedelta(minutes=30),
                                        'secret': pyotp.random_base32()}}, upsert=True)
    except DuplicateKeyError as exc:
        raise HTTPException(409, 'Already invited or enrolled. Check Team access to manage permissions.') from exc
    mailer.send_message(address, 'Your invitation to elo Admin',
                        f'Connect to the private network and open {ORIGIN}/#invite={key}\n\n'
                        'This one-time link expires in 30 minutes. Do not share it.')


def limited(db, bucket, limit):
    current = int(time()) // 300
    attempt = db.attempts.find_one_and_update(
        {'_id': f'{current}:{bucket}'}, {'$inc': {'count': 1}, '$setOnInsert': {'expires': now() + timedelta(minutes=10)}},
        upsert=True, return_document=ReturnDocument.AFTER)
    if attempt['count'] > limit:
        raise HTTPException(429, 'Try again in five minutes.')


def enrollment(ticket: Ticket, request: Request):
    db = request.app.state.db
    limited(db, 'enroll', 50)
    member = db.members.find_one({'invite': digest(ticket.invitation), 'until': {'$gt': now()}})
    if not member:
        raise HTTPException(404)
    return {'email': member['_id'], 'secret': member['secret']}


def login(data: Credentials, request: Request, response: Response):
    db = request.app.state.db
    address = data.email.strip().casefold()
    limited(db, 'all', 100)
    limited(db, digest(address), 8)
    member = db.members.find_one({'_id': address})
    at = now()
    step = int(at.timestamp()) // 30
    guard = {'_id': address, 'last_step': {'$not': {'$gte': step}}}
    key = token_urlsafe(32)
    changes = {'session': digest(key), 'expires': now() + timedelta(seconds=SESSION_SECONDS), 'last_step': step}
    password = data.password.get_secret_value()
    if data.invitation:
        guard.update(invite=digest(data.invitation), until={'$gt': now()}, password={'$exists': False})
        valid = member and guard['invite'] == member.get('invite')
        if valid:
            changes['password'] = hasher.hash(password)
    else:
        guard['password'] = (member or {}).get('password')
        valid = password_matches(guard['password'], password)
    if valid and pyotp.TOTP(member['secret']).verify(data.code, for_time=at):
        guard['secret'] = member['secret']
        if db.members.update_one(guard, {'$set': changes, '$unset': {'invite': '', 'until': ''}}).modified_count:
            audit(db, 'login', address)
            response.set_cookie(COOKIE, key, max_age=SESSION_SECONDS, secure=True, httponly=True, samesite='strict')
            return {'role': member['role']}
    audit(db, 'denied', address)
    raise HTTPException(401, 'Sign-in failed. Check your credentials and use a fresh code.')


def current(request: Request):
    key = request.cookies.get(COOKIE)
    if key:
        member = request.app.state.db.members.find_one({'session': digest(key), 'expires': {'$gt': now()}},
                                                       {'role': 1})
        if member:
            return member
    raise HTTPException(401)


def manager(member=Depends(current)):
    if member['role'] not in {'manager', 'owner'}:
        raise HTTPException(403)
    return member


def owner(member=Depends(current)):
    if member['role'] != 'owner':
        raise HTTPException(403)
    return member


if __name__ == '__main__':
    with connect() as client:
        invite(client.elo_portal, SmtpMailer(mail_settings('production')), input('Owner email: '), 'owner')
