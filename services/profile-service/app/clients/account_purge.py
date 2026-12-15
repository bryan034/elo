"""Ask every other data-owning service to erase the signed-in owner's data."""
import logging
import os
import requests

logger = logging.getLogger(__name__)
# Assessment goes last so no earlier deletion can leave it new state.
SERVICES = (('socials', 'socials'), ('jobs', 'jobs'), ('roadmap', 'roadmaps'), ('career', 'career'),
            ('cv', 'cv'), ('notification', 'notifications'), ('assessment', 'assessments'))


class PurgeFailed(Exception):
    pass


def purge_account(authorization):
    with requests.Session() as session:
        session.trust_env = False
        for name, path in SERVICES:
            base = os.getenv(f'{name.upper()}_SERVICE_URL', f'http://{name}-service:8000').rstrip('/')
            try:
                response = session.delete(f'{base}/internal/v1/{path}/account',
                                          headers={'Authorization': authorization}, timeout=15, allow_redirects=False)
            except requests.RequestException as exc:
                logger.warning('Account deletion could not reach %s (%s).', name, type(exc).__name__)
                raise PurgeFailed(name) from None
            if response.status_code != 204:
                logger.warning('Account deletion was refused by %s (HTTP %s).', name, response.status_code)
                raise PurgeFailed(name)
