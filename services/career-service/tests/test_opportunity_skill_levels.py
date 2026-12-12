"""The research request also sorts each goal skill into a tier; a missing rating never blocks research."""
from tests.test_opportunity import DEPTH, every_field, opportunity_flow, refresh, research, saved_levels  # noqa: F401 (fixture)
from tests.test_workspace import headers, ingest
from app.schemas.opportunity import CATEGORIES


def targets(workspace):
    return {s['name']: s['competence_target'] for s in workspace['current']['goal']['skills'] if s['origin'] != 'user_declaration'}


def without_ratings(body):
    return [line for line in every_field(body) if not line.startswith('S')]


def test_research_rates_every_goal_skill_and_sets_its_target(opportunity_flow):
    flow = opportunity_flow
    assert ingest(flow).status_code == 202
    workspace, result, _ = research(flow)
    cited = result['categories']['interview_intelligence']['findings'][0]
    assert [(r['skill'], r['tier'], r['finding_ids']) for r in saved_levels(flow)] == [('SQL', 'supporting', [cited['finding_id']])]
    target = targets(workspace)['SQL']
    assert target['level'] == 6 and 'weighing trade-offs' in target['explanation']
    assert (target['basis'], target['rating_reason']) == ('research', 'Interviews test this in practice.')
    assert target['source_urls'] == ['https://example.test/intern-guide']
    assert target['employer_demand'] == 'PRIVATE employer wording about daily SQL work.'
    assert target['reported_examples'] == [{'text': 'Example interns report recruitment stages details.', 'source_url': 'https://example.test/intern-guide'}]
    for endpoint in ('goals/current', 'assessment-input'):
        goal = flow[0].get(f'/api/v1/career/{endpoint}', headers=headers()).json()['goal']
        assert next(s['competence_target'] for s in goal['skills'] if s['name'] == 'SQL') == target


def test_a_full_run_writes_each_expectation_into_the_goal_without_a_new_goal_version(opportunity_flow):
    flow = opportunity_flow
    assert ingest(flow).status_code == 202
    before = flow[1].career_goals.find_one({'record_type': 'goal'})
    workspace, _, _ = research(flow)
    goal = workspace['current']['goal']
    sql = next(s for s in goal['skills'] if s['name'] == 'SQL')
    assert goal['version'] == before['version'] and sql['version'] == before['skills'][0]['version'] + 1
    assert sql['expectation']['depth'] == DEPTH and sql['expectation']['research_id'] == workspace['research_id']
    assert sql['expectation']['examples'] == [{'name': 'Window functions', 'source_url': 'https://example.test/intern-guide'},
                                              {'name': 'Query tuning', 'source_url': None}]
    assert goal['changes'][-1]['kind'] == 'research' and goal['changes'][-1]['skills'][0]['fields'] == ['expectation']
    assert saved_levels(flow)[0]['expectation']['examples'][1] == {'name': 'Query tuning', 'finding_id': None}
    refresh(flow, 'company_intelligence')
    again, _, _ = research(flow)
    assert [c['kind'] for c in again['current']['goal']['changes']].count('research') == 1


def test_a_missing_rating_keeps_the_research_and_the_weighted_reference_target(opportunity_flow):
    flow = opportunity_flow; flow[3].reply = without_ratings
    assert ingest(flow).status_code == 202
    workspace, result, _ = research(flow)
    assert result['status'] == 'completed' and len(flow[3].requests) == len(CATEGORIES) and saved_levels(flow) == []
    assert targets(workspace)['SQL']['basis'] in ('job_description', 'inferred')


def test_a_full_refresh_replaces_the_saved_levels(opportunity_flow):
    flow = opportunity_flow
    ingest(flow); research(flow)
    assert saved_levels(flow)
    flow[3].reply = lambda body: [line.replace('| supporting |', '| core |') for line in every_field(body)]
    assert refresh(flow).status_code == 202
    research(flow)
    assert [r['tier'] for r in saved_levels(flow)] == ['core']
    flow[3].reply = without_ratings
    assert refresh(flow).status_code == 202
    refreshed, _, _ = research(flow)
    assert saved_levels(flow) == [] and len(flow[3].requests) == 3 * len(CATEGORIES)
    assert targets(refreshed)['SQL']['level'] == 5
