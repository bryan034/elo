"""Synthetic CV, Roadmap and Jobs services for Pip's live reads."""
from datetime import datetime
from zoneinfo import ZoneInfo
import httpx
from app.clients.cvs import CvClient
from app.clients.jobs import JobsClient
from app.clients.roadmap import RoadmapClient

CV_ID = '33333333-3333-4333-8333-333333333333'


def today():
    return datetime.now(ZoneInfo('Asia/Singapore')).date().isoformat()


def session(title, date, **values):
    return {'id': 'session-secret-id', 'task_id': 'task-secret-id', 'title': title, 'date': date, 'start_time': '19:00',
        'duration_minutes': 45, 'status': 'scheduled', 'missed': False, **values}


def workspace(sessions=None, active=True):
    if sessions is None:
        sessions = [session('Practise SQL joins', today()), session('Read about indexing', '2000-01-01', missed=True)]
    return {'version': 7, 'context': {'unrated_skills': 2, 'skill_levels': [{'name': 'SQL', 'level': 2, 'target': 3}]},
        'planner': {'active': {'id': 'plan-secret-id'} if active else None, 'active_sessions': sessions,
            'config': {'target_date': '2027-03-01'}, 'runway': {'resolved': {'target_date': None}}}}


CVS = {'cvs': [{'id': CV_ID, 'status': 'ready', 'effective_version': 2, 'profile_reviewed_effective_version': 1}],
    'selection': {'selected_cv_id': CV_ID}}
APPLICATIONS = {'items': [
    {'id': 'application-secret-id', 'version': 3, 'status': 'applied', 'follow_up_at': '2027-01-05',
        'snapshot': {'title': 'Data Analyst', 'company': 'Synthetic Pte Ltd'}},
    {'id': 'closed-id', 'version': 1, 'status': 'rejected', 'snapshot': {'title': 'Closed role', 'company': 'Elsewhere'}}]}


class Services:
    """Replace a body with a status code, or an exception, to fail that read."""
    def __init__(self, **bodies):
        self.bodies = {'cv': CVS, 'roadmaps': workspace(), 'jobs': APPLICATIONS, **bodies}
        self.requests = []

    def handle(self, request):
        self.requests.append(request)
        body = self.bodies[request.url.path.split('/')[3]]
        if isinstance(body, Exception):
            raise body
        return httpx.Response(body) if isinstance(body, int) else httpx.Response(200, json=body)

    def clients(self):
        http = httpx.AsyncClient(base_url='http://upstream.test', transport=httpx.MockTransport(self.handle))
        return {'cv_client': CvClient(http), 'roadmap_client': RoadmapClient(http), 'jobs_client': JobsClient(http)}
