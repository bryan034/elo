"""Tell Assessment that the owner's Profile evidence changed, without affecting the owner's write."""
import logging
import os
import requests

logger = logging.getLogger(__name__)


def notify_inputs_changed(authorization):
    base = os.getenv("ASSESSMENT_SERVICE_URL", "http://assessment-service:8000").rstrip("/")
    try:
        with requests.Session() as session:
            session.trust_env = False
            response = session.post(base + "/internal/v1/assessments/inputs-changed", json={"source": "profile"},
                                    headers={"Authorization": authorization}, timeout=2, allow_redirects=False)
        if response.status_code != 202:
            logger.warning("Assessment did not accept the Profile input change (HTTP %s).", response.status_code)
    except Exception as exc:
        logger.warning("Assessment input-change notification failed (%s).", type(exc).__name__)
