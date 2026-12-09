"""Isolated renderer entry point; receives one public URL over stdin, never model keys."""
import json
import logging
import sys
import time
import resource
import fcntl
from app.clients.job_browser import render_url
from app.clients.public_url import URL_IMPORT_FAILED

LOCK_PATH='/tmp/elo-browser-preview.lock'
LOCK_POLL_SECONDS=0.1


def acquire_lock(lock,deadline):
    while True:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
            return
        except BlockingIOError:
            if time.monotonic()>=deadline:raise ValueError(URL_IMPORT_FAILED) from None
            time.sleep(LOCK_POLL_SECONDS)


def main():
    logging.disable(logging.CRITICAL)
    if sys.platform=='linux':
        resource.setrlimit(resource.RLIMIT_CPU,(12,12))
        resource.setrlimit(resource.RLIMIT_FSIZE,(8*1024*1024,8*1024*1024))
    try:
        deadline=time.monotonic()+float(sys.argv[1])
        url=sys.stdin.buffer.read(8193).decode('utf-8')
        with open(LOCK_PATH,'a') as lock:
            acquire_lock(lock,deadline)
            payload={'preview':render_url(url,deadline)}
    except ValueError as exc:payload={'error':str(exc)}
    sys.stdout.write(json.dumps(payload,ensure_ascii=True))


if __name__=='__main__':main()
