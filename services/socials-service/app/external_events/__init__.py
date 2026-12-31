import os

from elo_shared.dev_reset import dev_reset_enabled


def discovery_enabled():
    return dev_reset_enabled() and os.getenv('ELO_EVENT_DISCOVERY') == 'true'
