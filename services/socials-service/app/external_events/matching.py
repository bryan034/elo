import asyncio
import re
from urllib.parse import parse_qsl, urlsplit

from elo_shared.runtime import Problem
from elo_shared.skills import REGISTRY, normalize

from app.matching import base_role, goal_text

ALIASES = {entry['id']: entry['names'] for entry in REGISTRY['skills']}


def words(value):
    return ' '.join(re.findall(r'[^\W_]+[+#]*', normalize(value)))


def skills_from(items):
    skills = {}
    for item in items[:250] if isinstance(items, list) else ():
        if not isinstance(item, dict) or item.get('basis') == 'draft':
            continue
        key = item.get('canonical_skill_id')
        name = goal_text(item.get('name'))
        aliases = ALIASES.get(key) if isinstance(key, str) else None
        if aliases:
            skills[key] = (aliases[0], {words(alias) for alias in aliases})
        elif name:
            skills[words(name)] = (name, {words(name)})
    return skills


async def interests(upstream, token):
    async def read(service, path):
        try:
            return await asyncio.wait_for(upstream.read(service, path, token), 3)
        except Problem as error:
            if error.status in (401, 403):
                raise
        except TimeoutError:
            pass
        return None

    career, evidence = await asyncio.gather(
        read('career', '/api/v1/career/goals/current'),
        read('cv', '/api/v1/cv/skills'),
    )
    goal = (career or {}).get('goal')
    limited = career is None or evidence is None or bool(evidence.get('unavailable'))
    return goal if isinstance(goal, dict) else {}, (evidence or {}).get('skills'), limited


def recommend(items, goal, profile):
    role = goal_text(goal.get('role'))
    field = goal_text(goal.get('field'))
    target = skills_from(goal.get('skills'))
    existing = skills_from(profile)
    ranked = []
    for item in items:
        text = ' ' + words(' '.join([item.title, item.description, *item.industries, *getattr(item, 'skills', [])])) + ' '

        def contains(term):
            return len(term) > 1 and f' {term} ' in text

        def matched(skills):
            return {key: name for key, (name, terms) in skills.items() if any(contains(term) for term in terms)}

        wanted = matched(target)
        known = matched(existing)
        reasons = []
        score = 0
        if role and contains(words(base_role(role))):
            reasons.append(f'Matches your goal of {role}')
            score += 8
        if wanted:
            reasons.append('Your goal calls for ' + ', '.join(sorted(wanted.values())[:3]))
            score += 3 * min(len(wanted), 3)
        if known:
            reasons.append('Your Skills Profile includes ' + ', '.join(sorted(known.values())[:3]))
            score += 2 * min(len(known), 3)
        if field and contains(words(field)):
            reasons.append(f'In your field of {field}')
            score += 1
        ranked.append((score, item.model_copy(update={'match_reasons': reasons, 'match_score': score})))
    return [item for _, item in sorted(ranked, key=lambda pair: -pair[0])]


def event_keys(item):
    yield ('id', item.id)
    if item.starts_at:
        title = words(item.title)
        if title:
            yield ('session', title, item.starts_at)
        url = urlsplit(item.registration_url or item.official_url)
        host = url.hostname.removeprefix('www.')
        if host == 'lu.ma':
            host = 'luma.com'
        path = url.path.rstrip('/')
        if path and path not in ('/events', '/register', '/calendar'):
            query = tuple(sorted((key, value) for key, value in parse_qsl(url.query, keep_blank_values=True)
                                 if not key.lower().startswith('utm_')))
            yield ('url', host, path, query, item.starts_at)


def grouped(listings):
    lookup = {}
    groups = []
    for item in listings:
        keys = tuple(event_keys(item))
        matches = sorted({lookup[key] for key in keys if key in lookup})
        if not matches:
            matches.append(len(groups))
            groups.append([])
        first = matches[0]
        for index in matches[1:]:
            for existing in groups[index]:
                for key in event_keys(existing):
                    lookup[key] = first
            groups[first].extend(groups[index])
            groups[index].clear()
        groups[first].append(item)
        for key in keys:
            lookup[key] = first
    return [group for group in groups if group]


def merged(group):
    primary = group[0]
    for other in group[1:]:
        changes = {
            'description': primary.description or other.description,
            'organiser_name': primary.organiser_name or other.organiser_name,
            'location_label': primary.location_label or other.location_label,
            'format': other.format if primary.format == 'unknown' else primary.format,
            'price': other.price if primary.price == 'unknown' else primary.price,
            'industries': list(dict.fromkeys([*primary.industries, *other.industries])),
            'ends_at': primary.ends_at or other.ends_at,
            'sources': [*primary.sources, *(source for source in other.sources if source not in primary.sources)],
        }
        primary = primary.model_copy(update=changes)
    return primary
