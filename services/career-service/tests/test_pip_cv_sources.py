from uuid import uuid4

import pytest

from app.repositories.pip_chats import PipChatNotFound
from tests.pip_upstreams import CV_ID, Services
from tests.test_pip_route import AUTH, OWNER, ROUTE, client

PIP = '/api/v1/career/pip'
CVS = {'cvs': [{'id': CV_ID, 'file_name': 'synthetic.docx', 'status': 'ready', 'version': 1,
                 'extraction_version': 1}], 'selection': {'cv_id': CV_ID}}
RECORD = {'kind': 'cv_review', 'subject': CV_ID, 'title': 'CV review',
          'messages': [{'role': 'user', 'content': 'I wrote a sample SQL report.'}]}


def test_record_accepts_twenty_long_unicode_turns_without_raising_other_request_limits():
    messages = [{'role': 'user', 'content': str(i) + '新' * 3998} for i in range(20)]
    with client(services=Services(cv=CVS)) as http:
        response = http.put(PIP + '/records', headers=AUTH, json={**RECORD, 'messages': messages})
        assert response.status_code == 200, response.text
        chat = PIP + '/chats/' + response.json()['id']
        saved = http.get(chat, headers=AUTH).json()['messages']
        assert [turn['content'] for turn in saved] == [turn['content'] for turn in messages]
        assert http.put(PIP + '/records', headers=AUTH, content=b'x' * (1024 * 1024 + 1)).status_code == 413
        assert http.post(ROUTE, headers=AUTH, content=b'x' * (16 * 1024 + 1)).status_code == 413


def test_private_cv_cleanup_is_idempotent_and_preserves_unrelated_chat():
    services = Services(cv=CVS)
    with client(services=services) as http:
        chat_id = http.put(PIP + '/records', headers=AUTH, json=RECORD).json()['id']
        manual = http.put(PIP + '/records', headers=AUTH, json={**RECORD, 'subject': None}).json()['id']
        chat = PIP + '/chats/' + chat_id
        private = '/internal/v1/career/pip/cv/'
        assert http.delete(private + CV_ID).status_code == 401
        assert http.delete(private + str(uuid4()), headers=AUTH).status_code == 204
        assert http.get(chat, headers=AUTH).json()['messages'][0]['content'] == RECORD['messages'][0]['content']
        services.bodies['cv'] = {'cvs': []}
        for _ in range(2):
            assert http.delete(private + CV_ID, headers=AUTH).status_code == 204
        with pytest.raises(PipChatNotFound):
            http.app.state.pip_chats.get(OWNER, chat_id)
        assert http.get(chat, headers=AUTH).status_code == 404
        assert http.put(PIP + '/records', headers=AUTH, json=RECORD).status_code == 404
        assert [c['id'] for c in http.get(PIP + '/chats', headers=AUTH).json()['chats']] == [manual]


def test_missing_delete_notice_and_unavailable_peer_cannot_expose_stale_cv_history():
    services = Services(cv=CVS)
    with client(services=services) as http:
        chat_id = http.put(PIP + '/records', headers=AUTH, json=RECORD).json()['id']
        chat = PIP + '/chats/' + chat_id
        services.bodies['cv'] = 503
        assert http.get(chat, headers=AUTH).status_code == 503
        assert http.get(PIP + '/chats', headers=AUTH).json()['chats'] == []
        services.bodies['cv'] = CVS
        assert http.get(chat, headers=AUTH).status_code == 200
        services.bodies['cv'] = {'cvs': []}
        assert http.post(ROUTE, headers=AUTH, json={'chat_id': chat_id, 'message': 'Continue'}).status_code == 404
        assert http.get(chat, headers=AUTH).status_code == 404


def test_cv_deleted_between_validation_and_mirror_write(monkeypatch):
    services = Services(cv=CVS)
    with client(services=services) as http:
        store = http.app.state.pip_chats
        record = store.record

        def late_write(*args):
            services.bodies['cv'] = {'cvs': []}
            return record(*args)

        monkeypatch.setattr(store, 'record', late_write)
        assert http.put(PIP + '/records', headers=AUTH, json=RECORD).status_code == 404
        assert store.recent(OWNER) == []
