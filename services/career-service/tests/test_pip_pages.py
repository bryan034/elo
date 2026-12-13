from datetime import date
from itertools import product
from urllib.parse import urlsplit
import pytest
from app.domain.pip_pages import PAGES, PipFacts, help_reply, offer_for, page_for
from app.schemas.pip import DESTINATIONS, PipRouteView, PipTarget

WORKSPACE_PATHS = ('/dashboard', '/calendar', '/career-goal', '/career-goal/chat', '/career-goal/discovery', '/career-goal/interview',
    '/career-goal/role', '/career-goal/job-description', '/cv', '/roadmap', '/jobs', '/chats-socials', '/chats-socials/apply', '/profile', '/profile/edit',
    '/profile/billing', '/profile/buy-week', '/settings', '/settings/roadmap', '/reviews', '/getting-started')

EMPTY = PipFacts(today=date(2026, 3, 2), has_goal=False, has_cv=False, cv_review_needed=False, unrated_skills=0,
    has_roadmap=False, open_sessions_today=0, missed_sessions=0, open_applications=0, is_premium=False)
BUSY = PipFacts(today=date(2026, 3, 2), has_goal=True, has_cv=True,
    cv_review_needed=True, unrated_skills=4, has_roadmap=True, open_sessions_today=2, next_session_today='19:00', missed_sessions=3,
    open_applications=5, is_premium=True)

FLAGS = (None, False, True)
FACTS = [PipFacts(), EMPTY, BUSY] + [
    PipFacts(has_goal=goal, has_cv=cv, cv_review_needed=review, unrated_skills=unrated, has_roadmap=roadmap, missed_sessions=missed,
             open_sessions_today=today, open_applications=applications, is_premium=premium)
    for goal, cv, review, unrated, roadmap, missed, today, applications, premium
    in product(FLAGS, FLAGS, FLAGS, (0, 2), FLAGS, (0, 1), (0, 1), (0, 1), FLAGS)]


def test_every_workspace_page_has_one_guide():
    assert sorted(path for page in PAGES.values() for path in page.paths) == sorted(WORKSPACE_PATHS)


@pytest.mark.parametrize('path', WORKSPACE_PATHS)
def test_paths_resolve_with_query_and_trailing_slash(path):
    page = page_for(path)
    assert page is not None and path in page.paths
    assert page_for(f'{path}/') is page
    assert page_for(f'{path}?view=day') is page


@pytest.mark.parametrize('page', PAGES.values(), ids=lambda page: page.id.value)
def test_help_reply_lists_only_on_page_suggestions(page):
    reply = help_reply(page)
    PipRouteView(reply=reply, destination=None)
    assert reply.startswith(page.explanation)
    assert all((f'• {suggestion.text}' in reply) == suggestion.listed for suggestion in page.suggestions)
    assert 1 <= sum(suggestion.listed for suggestion in page.suggestions) <= 6
    assert len({suggestion.id for suggestion in page.suggestions}) == len(page.suggestions)


@pytest.mark.parametrize('page', PAGES.values(), ids=lambda page: page.id.value)
def test_next_task_is_always_reachable_by_navigation(page):
    suggestions = {suggestion.id: suggestion for suggestion in page.suggestions}
    current = DESTINATIONS[page.id].href
    for facts in FACTS:
        chosen = page.next_task(facts)
        assert chosen in suggestions, (chosen, facts)
        action = offer_for(page, facts).action
        destination = action.destination
        assert action.handoff or destination.href != current, (chosen, facts)
        assert not action.handoff or destination.kind == 'chat' or destination.target == PipTarget.roadmap_adviser_chat, chosen


@pytest.mark.parametrize('page', PAGES.values(), ids=lambda page: page.id.value)
def test_suggestion_hrefs_stay_on_their_destination(page):
    for suggestion in page.suggestions:
        base = DESTINATIONS[suggestion.target].href
        for facts in (PipFacts(), BUSY):
            href = suggestion.href(facts) if suggestion.href else base
            assert urlsplit(href).path == urlsplit(base).path


def test_jobs_and_settings_are_not_offered_from_other_pages():
    hidden = {'/jobs': 'jobs', '/settings': 'settings', '/settings/roadmap': 'settings'}
    for page in PAGES.values():
        for suggestion in page.suggestions:
            area = hidden.get(urlsplit(DESTINATIONS[suggestion.target].href).path)
            assert area is None or hidden.get(page.paths[0]) == area, (page.id, suggestion.id)


def test_the_open_today_offer_names_the_next_session():
    offer = offer_for(page_for('/calendar'), PipFacts(today=date(2026, 3, 2), has_roadmap=True, missed_sessions=0,
        open_sessions_today=2, next_session_today='Practise SQL joins'))
    assert offer.text == 'Would you like me to open today’s sessions in your Roadmap, starting with “Practise SQL joins”?'
    assert offer.action.destination.href == '/roadmap?view=day&date=2026-03-02'


@pytest.mark.parametrize('page', PAGES.values(), ids=lambda page: page.id.value)
def test_help_reply_fits_the_reply_limit(page):
    assert len(help_reply(page)) <= PipRouteView.model_fields['reply'].metadata[1].max_length
