import fcntl
import io
import json
import logging
import sys
import threading
import time
from types import SimpleNamespace
import pytest
from app.clients.public_url import URL_IMPORT_FAILED
from app.workers import browser_preview


@pytest.fixture
def lock_path(tmp_path, monkeypatch):
    path = str(tmp_path / 'preview.lock')
    monkeypatch.setattr(browser_preview, 'LOCK_PATH', path)
    monkeypatch.setattr(browser_preview, 'LOCK_POLL_SECONDS', 0.01)
    return path


def release_later(holder, delay):
    def release():
        time.sleep(delay)
        fcntl.flock(holder, fcntl.LOCK_UN)
    threading.Thread(target=release).start()


def test_second_preview_waits_for_the_lock_instead_of_failing(lock_path):
    with open(lock_path, 'a') as holder, open(lock_path, 'a') as waiter:
        fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
        release_later(holder, 0.2)
        started = time.monotonic()
        browser_preview.acquire_lock(waiter, started + 5)
        assert time.monotonic() - started >= 0.15


def test_lock_wait_gives_up_at_the_deadline_with_the_url_message(lock_path):
    with open(lock_path, 'a') as holder, open(lock_path, 'a') as waiter:
        fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(ValueError) as error:
            browser_preview.acquire_lock(waiter, time.monotonic() + 0.1)
        assert str(error.value) == URL_IMPORT_FAILED


def run_worker(monkeypatch, capsys, seconds, render):
    monkeypatch.setattr(sys, 'argv', ['browser_preview', str(seconds)])
    monkeypatch.setattr(sys, 'stdin', SimpleNamespace(buffer=io.BytesIO(b'https://example.test/job')))
    monkeypatch.setattr(browser_preview, 'render_url', render)
    monkeypatch.setattr(browser_preview.resource, 'setrlimit', lambda *args: None)
    try:
        browser_preview.main()
    finally:
        logging.disable(logging.NOTSET)
    return json.loads(capsys.readouterr().out)


def test_worker_renders_once_a_concurrent_preview_finishes(lock_path, monkeypatch, capsys):
    rendered = []
    def render(url, deadline):
        rendered.append(url)
        return {'text': 'Synthetic job'}
    with open(lock_path, 'a') as holder:
        fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
        release_later(holder, 0.2)
        payload = run_worker(monkeypatch, capsys, 5, render)
    assert payload == {'preview': {'text': 'Synthetic job'}}
    assert rendered == ['https://example.test/job']


def test_worker_reports_the_url_message_when_the_lock_never_frees(lock_path, monkeypatch, capsys):
    with open(lock_path, 'a') as holder:
        fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
        payload = run_worker(monkeypatch, capsys, 0.1, lambda url, deadline: pytest.fail('must not render'))
    assert payload == {'error': URL_IMPORT_FAILED}
