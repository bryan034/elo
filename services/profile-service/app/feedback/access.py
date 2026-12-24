"""One-time unlock delivered through local docker exec. Only the digest crosses that channel."""
from hashlib import sha256
from pathlib import Path
from secrets import compare_digest, token_urlsafe
import sys
from threading import Lock
from time import monotonic, time

from app.feedback.intake import enabled

GRANT = Path('/tmp/elo-feedback-unlock')


class Operator:
    def __init__(self, grant=GRANT):
        self.grant = grant
        self.lock = Lock()
        self.sessions = {}

    def issue(self, digest):
        if len(digest) != 64 or any(c not in '0123456789abcdef' for c in digest):
            raise ValueError('Invalid grant.')
        self.grant.mkdir(mode=0o700, exist_ok=True)
        for path in self.grant.iterdir():
            try:
                if time() - path.stat().st_mtime > 90:
                    path.unlink()
            except FileNotFoundError:
                pass
        (self.grant / digest).touch(mode=0o600, exist_ok=False)

    def unlock(self, code):
        with self.lock:
            path = self.grant / sha256(code.encode()).hexdigest()
            try:
                age = time() - path.stat().st_mtime
                path.unlink()
            except FileNotFoundError:
                return None
            if age > 90:
                return None
            token, csrf = token_urlsafe(32), token_urlsafe(24)
            self.sessions = {k: v for k, v in self.sessions.items() if v[0] > monotonic()}
            self.sessions['Feedback ' + token] = (monotonic() + 1800, csrf)
            return {'token': token, 'csrf': csrf}

    def authorized(self, request):
        end, csrf = self.sessions.get(request.headers.get('authorization'), (0, ''))
        return end > monotonic() and (request.method == 'GET' or
                                     compare_digest(request.headers.get('x-feedback-csrf', '').encode(), csrf.encode()))

    def revoke(self, request):
        with self.lock:
            self.sessions.pop(request.headers.get('authorization'), None)


if __name__ == '__main__':
    if not enabled():
        sys.exit('Synthetic review is disabled.')
    Operator().issue(sys.stdin.readline(65).strip())
