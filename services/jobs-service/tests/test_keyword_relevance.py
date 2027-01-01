import base64
import json

import pytest
from elo_shared.runtime import Problem

from app.live import LiveJobs
from app.store import search_filter
from jobs_fixtures import GREENHOUSE, NOW, greenhouse_job

LISTINGS = [
    ('Data Analyst', 'Report on payments.', '2026-10-01T00:00:00+08:00'),
    ('Operations Manager', 'Work with the data team and each analyst.', '2026-11-03T00:00:00+08:00'),
    ('Senior Analyst', 'Mentor junior colleagues and review data.', '2026-11-04T00:00:00+08:00'),
    ('Marketing Manager', 'Plan campaigns.', '2026-11-02T00:00:00+08:00'),
    ('Software Engineer', 'Build services.', '2026-10-05T00:00:00+08:00'),
    ('Junior Software Engineer', 'Learn on the job.', '2026-10-02T00:00:00+08:00'),
]


def searcher(listings):
    board = {'jobs': [greenhouse_job(n, title, content=content, first_published=posted, departments=[])
                      for n, (title, content, posted) in enumerate(listings, 1)]}
    live = LiveJobs([GREENHOUSE], fetch=lambda _: board, clock=lambda: NOW)

    def run(q, role=None, **options):
        ranking = None if role is None else {'role': role, 'skills': []}
        return live.search(search_filter(q), ranking=ranking, **options)
    return run


@pytest.fixture
def search():
    return searcher(LISTINGS)


def titles(result):
    return [item['title'] for item in result['items']]


@pytest.mark.parametrize('q', ['Junior Data Analyst', 'junior data analyst jr', 'entry level data analyst', 'Data Analyst'])
def test_experience_level_words_do_not_hide_matching_jobs(search, q):
    expected = {'Data Analyst', 'Operations Manager', 'Senior Analyst'}
    recommended, newest = search(q, role='Junior Data Analyst'), search(q)
    assert set(titles(recommended)) == set(titles(newest)) == expected
    assert recommended['total'] == newest['total'] == 3
    assert titles(recommended)[0] == 'Data Analyst'
    assert titles(newest) == ['Senior Analyst', 'Operations Manager', 'Data Analyst']


def test_experience_level_counts_only_when_the_title_states_it(search):
    assert titles(search('junior software engineer', role='')) == ['Junior Software Engineer', 'Software Engineer']
    assert titles(search('senior software engineer', role='')) == ['Software Engineer', 'Junior Software Engineer']
    assert titles(search('junior', role=''))[0] == 'Junior Software Engineer'


def test_one_missing_word_is_allowed_only_when_most_of_the_title_matches(search):
    assert titles(search('graduate software engineer', role='')) == ['Software Engineer', 'Junior Software Engineer']
    for q in ('data scientist', 'nurse', 'junior nurse', 'graduate data engineer'):
        assert search(q, role='')['total'] == 0


def test_typed_keywords_rank_ahead_of_the_saved_goal(search):
    assert titles(search('manager data', role='Marketing Manager')) == ['Operations Manager']
    assert titles(search('analyst', role='Operations Manager'))[-1] == 'Operations Manager'
    assert titles(search('', role='Marketing Manager'))[0] == 'Marketing Manager'


def test_filler_words_do_not_count_as_matches():
    search = searcher([
        ('Head of Data', 'Lead the function.', '2026-10-01T00:00:00+08:00'),
        ('Head of Marketing', 'Lead the function.', '2026-11-04T00:00:00+08:00'),
        ('Internship in Marketing', 'Join the team.', '2026-11-03T00:00:00+08:00'),
    ])
    for role in (None, ''):
        assert titles(search('head of data', role=role)) == ['Head of Data']
        assert titles(search('internship in finance', role=role)) == []


def test_short_and_full_experience_words_are_equivalent():
    search = searcher([
        ('Data Analyst', 'Report.', '2026-11-04T00:00:00+08:00'),
        ('Senior Data Analyst', 'Report.', '2026-10-01T00:00:00+08:00'),
        ('Jr. Data Analyst', 'Report.', '2026-10-02T00:00:00+08:00'),
    ])
    for q in ('sr data analyst', 'senior data analyst'):
        assert titles(search(q, role=''))[0] == 'Senior Data Analyst'
    assert titles(search('junior data analyst', role=''))[0] == 'Jr. Data Analyst'
    assert titles(search('sr', role='')) == ['Senior Data Analyst']


def test_two_title_matches_outrank_one_title_match_with_every_word_listed():
    search = searcher([
        ('Software Engineer', 'Build services.', '2026-10-01T00:00:00+08:00'),
        ('Graduate Analyst', 'Support each software engineer.', '2026-11-04T00:00:00+08:00'),
    ])
    assert titles(search('graduate software engineer', role='')) == ['Software Engineer', 'Graduate Analyst']


@pytest.mark.parametrize('change', [
    {'v': 2, 'position': [6, '2026-10-01T00:00:00+00:00', 'a']}, {'v': 2}, {'position': [6, 1, 'a']},
    {'position': [6, '1', '2026-10-01T00:00:00+00:00', 'a']}, {'position': [True, 1, '2026-10-01T00:00:00+00:00', 'a']}, {'position': None},
])
def test_old_or_malformed_recommended_cursors_ask_for_a_new_search(search, change):
    cursor = search('data analyst', role='', limit=1)['next_cursor']
    payload = {**json.loads(base64.urlsafe_b64decode(cursor)), **change}
    with pytest.raises(Problem) as error:
        search('data analyst', role='', limit=1, cursor=base64.urlsafe_b64encode(json.dumps(payload).encode()).decode())
    assert (error.value.status, error.value.code) == (409, 'search_changed')


def test_keyword_ranking_pages_through_every_match_once(search):
    first = search('junior data analyst', role='Data Analyst', limit=1)
    second = search('junior data analyst', role='Data Analyst', limit=1, cursor=first['next_cursor'])
    third = search('junior data analyst', role='Data Analyst', limit=1, cursor=second['next_cursor'])
    assert [titles(page)[0] for page in (first, second, third)] == ['Data Analyst', 'Senior Analyst', 'Operations Manager']
    assert third['next_cursor'] is None
    with pytest.raises(Problem) as error:
        search('data analyst', role='Data Analyst', limit=1, cursor=first['next_cursor'])
    assert error.value.code == 'search_changed'
