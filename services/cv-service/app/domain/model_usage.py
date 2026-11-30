"""Fair bounded provider admission, held inside the synchronous provider call."""
import fcntl
import hashlib
import os
from pathlib import Path
class ModelAdmissionError(ValueError):
    pass


UNAVAILABLE = 'CV model usage could not be reserved. Your saved inputs are safe; retry shortly.'
OWNER_BUSY = 'Another CV model request for your account is still running. Your saved inputs are safe; retry shortly.'
class ModelUsage:
    def __init__(self, directory, settings):
        self.settings = settings
        self.directory = Path(directory) / '.model-slots'
        self.directory.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.directory.chmod(0o700)

    def _slot(self, owner_hash):
        try:
            for index in range(self.settings.model_concurrent_per_owner):
                path = self.directory / f'{owner_hash}-{index}'
                descriptor = os.open(path, os.O_RDWR | os.O_CREAT, 0o600)
                try:
                    fcntl.flock(descriptor, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    return descriptor
                except BlockingIOError:
                    os.close(descriptor)
                except OSError:
                    os.close(descriptor)
                    raise
        except OSError as exc:
            raise ModelAdmissionError(UNAVAILABLE) from exc
        raise ModelAdmissionError(OWNER_BUSY)

    def run(self, owner, callback, *args, configured=True):
        if configured is False:
            return callback(*args)
        if not isinstance(owner, str) or not 1 <= len(owner) <= 200: raise ModelAdmissionError(UNAVAILABLE)
        owner_hash = hashlib.sha256(owner.encode('utf-8')).hexdigest()
        descriptor = self._slot(owner_hash)
        try:
            return callback(*args)
        finally:
            fcntl.flock(descriptor, fcntl.LOCK_UN)
            os.close(descriptor)
