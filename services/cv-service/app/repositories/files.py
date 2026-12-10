"""Originals are private, finite-lived retry material, not public file URLs. MongoDB holds the bytes; local
lock files serialise the work on one CV."""
import os
import fcntl
import hashlib
from contextlib import contextmanager
from pathlib import Path
from threading import RLock, local
from uuid import UUID


class FileStore:
    def __init__(self, path, originals):
        self.originals = originals
        self.root = Path(path)
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.root.chmod(0o700)
        self.lock_root = self.root / '.locks'
        self.lock_root.mkdir(exist_ok=True, mode=0o700)
        self._locks = [RLock() for _ in range(256)]
        self._local = local()

    @contextmanager
    def lock(self, identifier, blocking=True):
        """Bounded stable lock files; collisions merely serialize unrelated CVs. Lock files are never unlinked."""
        UUID(identifier)
        stripe = int(hashlib.sha256(identifier.encode()).hexdigest()[:8], 16) % 256
        mutex = self._locks[stripe]
        acquired = mutex.acquire(blocking=blocking)
        if not acquired:
            yield False
            return
        held = getattr(self._local, 'held', {})
        self._local.held = held
        descriptor = None
        try:
            if stripe not in held:
                descriptor = os.open(self.lock_root / str(stripe), os.O_RDWR | os.O_CREAT, 0o600)
                try: fcntl.flock(descriptor, fcntl.LOCK_EX | (0 if blocking else fcntl.LOCK_NB))
                except BlockingIOError:
                    yield False
                    return
            held[stripe] = held.get(stripe, 0) + 1
            try: yield True
            finally:
                held[stripe] -= 1
                if not held[stripe]: del held[stripe]
        finally:
            if descriptor is not None:
                fcntl.flock(descriptor, fcntl.LOCK_UN)
                os.close(descriptor)
            mutex.release()

    def write(self, identifier, data):
        UUID(identifier)
        with self.lock(identifier):
            if not self.originals.insert(identifier, data) and self.originals.read(identifier) != data:
                raise FileExistsError('Saved original bytes differ.')

    def read(self, identifier):
        with self.lock(identifier): data = self.originals.read(identifier)
        if data is None: raise FileNotFoundError(identifier)
        return data

    def remove(self, identifier):
        with self.lock(identifier): self.originals.delete(identifier)

    def exists(self, identifier): return self.originals.describe(identifier) is not None

    def size(self, identifier):
        row = self.originals.describe(identifier)
        return row['size'] if row else 0

    def saved_at(self, identifier):
        row = self.originals.describe(identifier)
        return row['saved_at'] if row else None

    def stored(self, after=None, limit=0):
        return self.originals.listing(after, limit)
