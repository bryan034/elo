"""The free calendar-month goal allowance reported with the current goal."""
import pytest
from elo_shared.plans import singapore_month, singapore_month_start
from app.repositories.goals import following_month, now
from tests.test_discovery import flow, headers, start, wait

GOAL = '/api/v1/career/goals/current'


def allowance(client):
    response = client.get(GOAL, headers=headers())
    assert response.status_code == 200, response.text
    return response.json()['goal_allowance']


def expected(used):
    resets_at = singapore_month_start(following_month(singapore_month(now())))
    return {'monthly_limit': 1, 'used': used, 'resets_at': resets_at.isoformat()}


def test_following_month_rolls_over_the_year():
    assert following_month('2026-11') == '2026-12'
    assert following_month('2026-12') == '2027-01'


@pytest.mark.parametrize('flow', ['free'], indirect=True)
def test_a_free_account_uses_its_allowance_when_it_sets_a_goal_and_keeps_it_used_after_deleting(flow):
    client = flow[0]
    assert allowance(client) == expected(0)
    wait(flow, start(flow))
    assert allowance(client) == expected(1)
    goal = client.get(GOAL, headers=headers()).json()
    deleted = client.request('DELETE', GOAL, headers=headers(),
        json={'goal_id': goal['goal']['_id'], 'expected_selection_version': goal['selection_version']})
    assert deleted.status_code == 200, deleted.text
    assert allowance(client) == expected(1)


@pytest.mark.parametrize('flow', ['premium'], indirect=True)
def test_a_premium_account_has_no_goal_allowance(flow):
    client = flow[0]
    assert allowance(client) is None
    wait(flow, start(flow))
    assert allowance(client) is None
