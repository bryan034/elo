import os
import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit


@dataclass(frozen=True)
class StripeSettings:
    secret_key: str = field(repr=False)
    webhook_secret: str = field(repr=False)
    price_id: str
    app_origin: str
    livemode: bool
    week_price_id: str | None = None

    @property
    def return_url(self) -> str:
        return f'{self.app_origin}/profile/billing'


def payments_enabled() -> bool:
    value = os.getenv('STRIPE_PAYMENTS_ENABLED', '').strip().lower() or 'true'
    if value not in {'true', 'false'}:
        raise RuntimeError('STRIPE_PAYMENTS_ENABLED must be true or false.')
    return value == 'true'


def stripe_settings(environment: str) -> StripeSettings | None:
    key, webhook, price, origin = (os.getenv(name, '').strip() for name in (
        'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PREMIUM_PRICE_ID', 'STRIPE_APP_ORIGIN',
    ))
    week_price = os.getenv('STRIPE_WEEK_PRICE_ID', '').strip()
    if week_price and not re.fullmatch(r'price_[A-Za-z0-9]+', week_price):
        raise RuntimeError('STRIPE_WEEK_PRICE_ID must be a Stripe Price ID.')
    if not any((key, webhook, price, origin)):
        return None
    if not all((key, webhook, price, origin)):
        raise RuntimeError('Set all four Stripe billing variables to enable Premium subscriptions.')
    if not re.fullmatch(r'(?:(?:sk|rk)_(?:test|live)|rkcs_test)_[A-Za-z0-9_]+', key) or not re.fullmatch(r'whsec_[A-Za-z0-9_]+', webhook):
        raise RuntimeError('Set a Stripe secret API key and webhook signing secret.')
    if not re.fullmatch(r'price_[A-Za-z0-9]+', price):
        raise RuntimeError('STRIPE_PREMIUM_PRICE_ID must be a Stripe Price ID.')
    livemode = key.startswith(('sk_live_', 'rk_live_'))
    try:
        url = urlsplit(origin)
        local_http = (environment == 'development' and not livemode and url.scheme == 'http'
                      and url.hostname in {'localhost', '127.0.0.1', '::1'})
        valid = ((url.scheme == 'https' or local_http) and url.hostname and url.username is None
                 and url.path in ('', '/') and url.port != 0 and not re.search(r'[\s\\?#]', origin))
    except ValueError:
        valid = False
    if not valid:
        raise RuntimeError('STRIPE_APP_ORIGIN must be an HTTPS origin or a loopback HTTP origin for local test billing.')
    return StripeSettings(key, webhook, price, origin.rstrip('/'), livemode, week_price or None)
