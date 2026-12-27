from datetime import date, timedelta
from uuid import uuid4

import pytest

from test_planner_flow import (
    H, Clock, Scripted, Sources, client_for, configure, draft, finish, generate, long_draft,
    milestone, read, request,
)


def deferred(client):
    days = [{'frequency': 'once', 'start_date': str(date(2030, 1, 9) + timedelta(days=n))} for n in range(14)]
    settings = configure(client, target_date='2030-02-03', blackouts=days)
    weeks = settings['planner']['runway']['weeks']
    assert weeks[0]['usable_minutes'] == weeks[1]['usable_minutes'] == 0 and weeks[2]['usable_minutes'] > 0
    return generate(client, settings)


def delayed_outline():
    return draft(milestones=[milestone(estimated_minutes=180, projected_start='2030-01-23', projected_end='2030-02-03')])


@pytest.mark.parametrize('balance', [0, 1])
def test_first_paid_window_waits_for_confirmation_and_replay_spends_at_most_once(balance):
    source = Sources('free')
    source.week_tokens = balance
    model = Scripted([delayed_outline()])
    with client_for(model, source) as client:
        state = deferred(client)
        assert state['planner']['outline_active'] and state['operation']['status'] == 'succeeded'
        assert state['planner']['first_week']['status'] == 'awaiting_confirmation'
        assert state['planner']['week_allowance']['needs_token']
        opened = state['planner']['week_planning']
        assert (opened['week_start'], opened['start_date']) == ('2030-01-21', '2030-01-23')
        assert read(client)['version'] == state['version']
        response = request(client, '/weeks/generate', state, week_start=opened['week_start'])
        assert response.status_code == (409 if balance else 429)
        if balance:
            assert response.json()['code'] == 'week_token_confirmation_required'
        assert model.schemas == ['OutlineDraft']
        assert source.spends == [] and source.week_tokens == balance
        if not balance:
            return
        url = '/api/v1/roadmaps/planner/weeks/generate'
        body = {'mutation_id': str(uuid4()), 'expected_version': state['version'],
                'week_start': opened['week_start'], 'confirm_token': True, 'confirmed_start_date': opened['start_date']}
        assert client.post(url, headers=H, json={**body, 'expected_version': state['version'] - 1}).status_code == 409
        assert source.spends == []
        assert client.post(url, headers=H, json=body).status_code == 202
        saved = finish(client)
        assert saved['operation']['status'] == 'succeeded', saved['operation']
        assert saved['planner']['first_week']['status'] == 'planned'
        assert client.post(url, headers=H, json=body).status_code == 202
        assert read(client)['version'] == saved['version']
        assert source.spend_starts == ['2030-01-23'] and source.week_tokens == 0


@pytest.mark.parametrize('advance', ['before_submission', 'during_planning'])
def test_old_start_date_cannot_confirm_a_shifted_window_with_the_same_week_key(advance):
    source, clock = Sources('free'), Clock()
    source.week_tokens = 1

    class NextDay(Scripted):
        async def generate(self, schema, instructions, context):
            value = await super().generate(schema, instructions, context)
            if schema.__name__ == 'WeekDraft' and clock.now.day == 9:
                clock.now += timedelta(days=1)
            return value

    model = NextDay([delayed_outline()])
    with client_for(model, source, clock) as client:
        state = deferred(client)
        week = state['planner']['week_planning']
        assert week['start_date'] == '2030-01-23'
        unbound = request(client, '/weeks/generate', state, week_start=week['week_start'], confirm_token=True)
        assert unbound.status_code == 409
        if advance == 'before_submission':
            clock.now += timedelta(days=1)
            current = read(client)
            assert current['version'] == state['version']
            assert current['planner']['week_planning']['week_start'] == week['week_start']
            assert current['planner']['week_planning']['start_date'] == '2030-01-24'
        response = request(client, '/weeks/generate', state, week_start=week['week_start'],
                           confirm_token=True, confirmed_start_date=week['start_date'])
        if advance == 'before_submission':
            assert response.status_code == 409 and response.json()['code'] == 'week_token_confirmation_required'
            assert model.schemas == ['OutlineDraft']
        else:
            assert response.status_code == 202 and finish(client)['operation']['status'] == 'failed'
        assert source.spends == [] and source.week_tokens == 1
        assert not read(client)['planner']['week_blocks']


@pytest.mark.parametrize('covered', [False, True])
def test_starter_and_already_covered_first_windows_are_automatic_and_free(covered):
    source = Sources('free')
    source.week_tokens = 1
    if covered:
        source.premium_acc_access = '2030-01-30'
    with client_for(Scripted([delayed_outline() if covered else long_draft()]), source) as client:
        state = deferred(client) if covered else generate(client, configure(client))
        assert state['planner']['first_week']['status'] == 'planned'
        assert source.spends == [] and source.week_tokens == 1


def test_a_fresh_choice_after_the_original_week_passes_plans_the_new_window():
    source, clock = Sources('free'), Clock()
    source.week_tokens = 1
    with client_for(Scripted([delayed_outline()]), source, clock) as client:
        deferred(client)
        clock.now += timedelta(days=20)
        state = read(client)
        offered = state['planner']['week_planning']
        assert (offered['week_start'], offered['start_date']) == ('2030-01-28', '2030-01-29')
        response = request(client, '/weeks/generate', state, week_start=offered['week_start'],
                           confirm_token=True, confirmed_start_date=offered['start_date'])
        assert response.status_code == 202
        saved = finish(client)
        assert saved['operation']['status'] == 'succeeded', saved['operation']
        first = saved['planner']['first_week']
        assert (first['status'], first['week_start']) == ('planned', offered['week_start'])
        assert source.spend_starts == ['2030-01-29']


def test_expiring_access_during_automatic_planning_requires_a_new_choice():
    source = Sources('free')
    source.week_tokens = 1
    source.premium_acc_access = '2030-01-30'

    class ExpiringAccess(Scripted):
        async def generate(self, schema, instructions, context):
            value = await super().generate(schema, instructions, context)
            if schema.__name__ == 'WeekDraft':
                source.premium_acc_access = None
            return value

    with client_for(ExpiringAccess([delayed_outline()]), source) as client:
        deferred(client)
        state = read(client)
        assert state['planner']['first_week']['status'] == 'awaiting_confirmation'
        assert not state['planner']['week_blocks'] and state['planner']['week_allowance']['needs_token']
        assert source.spends == [] and source.week_tokens == 1
