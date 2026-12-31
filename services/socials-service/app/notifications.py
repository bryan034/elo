"""Best-effort in-app notifications to the other party of a coffee chat or conversation."""
import logging
import os
from datetime import UTC
from zoneinfo import ZoneInfo

import httpx

logger = logging.getLogger(__name__)

PATH = '/internal/v1/notifications'
TIMEOUT_SECONDS = 2
PREVIEW_CHARS = 140
NAME_CHARS = 80
SINGAPORE = ZoneInfo('Asia/Singapore')


class Notifications:
    """Failures are logged and dropped. A blank token sends nothing."""

    def __init__(self, http, url=None, token=None):
        self.http = http
        base = url if url is not None else os.getenv('NOTIFICATION_SERVICE_URL', 'http://notification-service:8000')
        self.url = base.rstrip('/') + PATH
        self.token = (token if token is not None else os.getenv('NOTIFICATION_INTERNAL_TOKEN', '')).strip()

    async def send(self, notice):
        if not self.token:
            return
        try:
            response = await self.http.post(self.url, json=notice, headers={'X-Notification-Token': self.token},
                                            timeout=TIMEOUT_SECONDS, follow_redirects=False)
        except httpx.HTTPError as error:
            logger.warning('Notification not sent (%s).', type(error).__name__)
            return
        if response.status_code not in (200, 201, 204):
            logger.warning('Notification rejected with status %s.', response.status_code)


def when(moment):
    local = (moment if moment.tzinfo else moment.replace(tzinfo=UTC)).astimezone(SINGAPORE)
    return f"{local:%a} {local.day} {local:%b}, {local.hour % 12 or 12}:{local:%M} {'am' if local.hour < 12 else 'pm'}"


def short(text, limit):
    text = ' '.join(text.split())
    return text if len(text) <= limit else text[:limit - 1].rstrip() + '…'


def notice(account_id, kind, title, body, action_label, link, dedupe_key):
    return {'account_id': account_id, 'kind': kind, 'section': 'network', 'title': title, 'body': body,
            'action_label': action_label, 'link': link, 'dedupe_key': dedupe_key}


def chat_requested(booking):
    return notice(booking['expert_account_id'], 'chat_requested', 'New coffee chat request',
                  f"{short(booking['member_name'], NAME_CHARS)} asked for a {booking['duration_minutes']}-minute chat on "
                  f"{when(booking['starts_at'])} (Singapore time).",
                  'View booking', '/chats-socials?tab=expert', f"socials:booking-requested:{booking['id']}")


def event_notice(account_id, event, action, mutation_id, *, host=False):
    titles = {
        'register': 'New registration' if host else 'Registration confirmed',
        'withdraw': 'An attendee withdrew' if host else 'Registration withdrawn',
        'edit': 'Event details changed',
        'cancel': 'Event cancelled',
    }
    return notice(account_id, None, titles[action], short(event['title'], PREVIEW_CHARS),
                  'View event', f"/events/community/{event['_id']}",
                  f"socials:event:{event['_id']}:{action}:{mutation_id}")


def event_access_notice(account_id, event, action, mutation_id):
    title = {'deleted': 'Event cancelled', 'paused': 'Event temporarily unavailable',
             'restored': 'Event available again'}[action]
    body = f"Event scheduled for {when(event['starts_at'])} (Singapore time)."
    return notice(account_id, None, title, body, 'View my events', '/events/going',
                  f"socials:event:{event['_id']}:{action}:{mutation_id}")


def chat_accepted(member_id, booking):
    return notice(member_id, 'chat_accepted', 'Coffee chat confirmed',
                  f"{short(booking['expert_name'], NAME_CHARS)} accepted your chat on {when(booking['starts_at'])} (Singapore time).",
                  'View booking', f"/chats-socials?tab=coffee#booking-{booking['id']}",
                  f"socials:booking-accepted:{booking['id']}")


def message_sent(connection, viewer, sender, message):
    recipient = connection['expert_account_id'] if viewer == 'member' else connection['member_id']
    return notice(recipient, 'direct_message', f'New message from {short(sender, NAME_CHARS)}', short(message['text'], PREVIEW_CHARS),
                  'Open chat', f"/chats-socials?tab=messages&thread={connection['_id']}", f"socials:message:{message['_id']}")
