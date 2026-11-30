"""The research request also rates the level the role needs in each goal skill; a missing rating never blocks research."""
from tests.test_opportunity import every_field, opportunity_flow, refresh, research, saved_levels  # noqa: F401 (fixture)
from tests.test_workspace import ingest


def targets(workspace):
    return {s['name']: s['competence_target'] for s in workspace['current']['goal']['skills'] if s['origin'] != 'user_declaration'}


def without_ratings(body):
    return [line for line in every_field(body) if not line.startswith('S')]


def test_research_rates_every_goal_skill_and_sets_its_target(opportunity_flow):
    flow = opportunity_flow
    assert ingest(flow).status_code == 202
    workspace, result, _ = research(flow)
    cited = result['categories']['interview_intelligence']['findings'][0]
    assert [(r['skill'], r['level'], r['finding_ids']) for r in saved_levels(flow)] == [('SQL', 4, [cited['finding_id']])]
    target = targets(workspace)['SQL']
    assert (target['level'], target['basis'], target['rating_reason']) == (4, 'research', 'Interviews test this in practice.')
    assert target['source_urls'] == ['https://example.test/intern-guide']
    assert target['employer_demand'] == 'PRIVATE employer wording about daily SQL work.'
    assert target['reported_examples'] == [{'text': 'Example interns report recruitment stages details.', 'source_url': 'https://example.test/intern-guide'}]


def test_a_missing_rating_keeps_the_research_and_the_weighted_reference_target(opportunity_flow):
    flow = opportunity_flow; flow[3].reply = without_ratings
    assert ingest(flow).status_code == 202
    workspace, result, _ = research(flow)
    assert result['status'] == 'completed' and len(flow[3].requests) == 1 and saved_levels(flow) == []
    assert targets(workspace)['SQL']['basis'] in ('job_description', 'inferred')


def test_a_full_refresh_replaces_the_saved_levels(opportunity_flow):
    flow = opportunity_flow
    ingest(flow); research(flow)
    assert saved_levels(flow)
    flow[3].reply = lambda body: [line.replace('| 4 |', '| 8 |') for line in every_field(body)]
    assert refresh(flow).status_code == 202
    research(flow)
    assert [r['level'] for r in saved_levels(flow)] == [8]
    flow[3].reply = without_ratings
    assert refresh(flow).status_code == 202
    research(flow)
    assert saved_levels(flow) == [] and len(flow[3].requests) == 3
