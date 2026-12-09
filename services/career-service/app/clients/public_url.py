"""Public-URL safety checks and readable text from job page markup."""
import ipaddress
import re
import socket
from urllib.parse import urlsplit
from bs4 import BeautifulSoup

UNSAFE_URL_CHARACTERS = frozenset(map(chr, [*range(33), 127]))

URL_IMPORT_FAILED = 'Oops! URL does not work, try pasting the job description or uploading it as a document!'
URL_MULTIPLE_JOBS = 'This link shows more than one job. Open a single job listing, or paste the job description instead.'
URL_JOB_GONE = 'This job is no longer listed. Try pasting the job description or uploading it as a document.'
URL_PREVIEW_CHECK = 'Check this looks like one full job description.'
URL_PREVIEW_CHECK_PAGE = 'Check this looks like one full job description — you may need to remove extra website text.'
URL_PREVIEW_TEMPORARY = 'This is a temporary preview; no role or skills have been interpreted.'
# Job aggregators whose terms forbid automated reading of their listings.
BLOCKED_HOSTS = frozenset({'linkedin.com', 'indeed.com', 'glassdoor.com', 'glassdoor.sg', 'jobstreet.com', 'jobstreet.com.sg'})


class AccessBlocked(ValueError):
    """The site refused automated reading; the user should paste the description."""
    def __init__(self):
        super().__init__(URL_IMPORT_FAILED)


def blocked_host(host):
    host = (host or '').lower().rstrip('.')
    return any(host == name or host.endswith('.' + name) for name in BLOCKED_HOSTS)


def destination(url):
    try:
        if any(c in UNSAFE_URL_CHARACTERS for c in url) or '\\' in url:
            raise ValueError
        parsed = urlsplit(url)
        if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.username is not None or parsed.password is not None:
            raise ValueError
        if parsed.port not in (None, 80 if parsed.scheme == 'http' else 443):
            raise ValueError
        host = parsed.hostname.encode('idna').decode('ascii')
        port = parsed.port or (443 if parsed.scheme == 'https' else 80)
    except (ValueError, UnicodeError) as exc:
        raise ValueError(URL_IMPORT_FAILED) from exc
    if blocked_host(host):
        raise AccessBlocked()
    try:
        addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
            raise ValueError(URL_IMPORT_FAILED)
    except socket.gaierror as exc:
        raise ValueError(URL_IMPORT_FAILED) from exc
    return parsed, host, port, addresses[0][4][0]


def html_text(markup):
    soup = BeautifulSoup(markup, 'html.parser')
    for node in soup.select('script,style,nav,footer,header,aside,form,noscript,svg'):
        node.decompose()
    for node in soup.find_all('br'): node.replace_with('\n')
    for node in soup.find_all('li'): node.insert(0, '• ')
    container = soup.select_one('[itemprop="description"]') or soup.find('main') or soup.find('article') or soup.body or soup
    for node in container.find_all(['p','div','section','li','h1','h2','h3','h4','tr']): node.append('\n')
    text = container.get_text('')
    return re.sub(r'\n[ \t]*\n(?:[ \t]*\n)+', '\n\n', text).strip()
