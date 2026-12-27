BROWSERS = (('Edg/', 'Edge'), ('OPR/', 'Opera'), ('SamsungBrowser/', 'Samsung Internet'), ('Firefox/', 'Firefox'),
            ('FxiOS/', 'Firefox'), ('CriOS/', 'Chrome'), ('Chrome/', 'Chrome'), ('Safari/', 'Safari'))
PLATFORMS = (('iPhone', 'iPhone'), ('iPad', 'iPad'), ('Android', 'Android'), ('CrOS', 'ChromeOS'),
             ('Macintosh', 'Mac'), ('Windows', 'Windows'), ('Linux', 'Linux'))


def device_label(agent):
    """A coarse 'Browser on platform' label from a User-Agent; the raw string is never stored."""
    agent = agent or ''
    browser = next((name for marker, name in BROWSERS if marker in agent), None)
    platform = next((name for marker, name in PLATFORMS if marker in agent), None)
    if browser and platform:
        return f'{browser} on {platform}'
    return browser or platform or 'Unknown device'
