from app.matching import match_experts
from tests.test_bookings import DIRECTORY_ID, OWNER, expert, stack, workspace


def test_matching_prioritizes_the_target_role_then_distinct_shared_skills_then_field_and_availability():
    goal = {'role': ' Junior   Data Analyst ', 'field': 'Data',
            'skills': [{'canonical_skill_id': key} for key in ('tool.tableau', 'language.sql', 'language.sql')]}
    experts = [
        {'_id': 'unrelated', 'role': 'Researcher', 'field': 'Finance', 'skill_ids': ['unknown']},
        {'_id': 'role', 'role': 'LEAD data analyst', 'field': 'Finance'},
        {'_id': 'alias', 'role': 'Analyst', 'aliases': ['Sr. Data Analyst'], 'field': 'Finance'},
        {'_id': 'skills', 'role': 'Data Engineer', 'field': 'Data', 'skill_ids': ['language.sql', 'tool.tableau']},
        {'_id': 'field', 'role': 'Data Architect', 'field': 'Data', 'skill_ids': ['language.sql']},
    ]
    result = match_experts(experts, {'alias': 1, 'skills': 2, 'unrelated': 5}, goal)
    assert result.goal_role == 'Junior   Data Analyst'
    assert [item.expert_id for item in result.recommendations] == ['alias', 'role', 'skills']
    assert result.recommendations[0].role_match
    assert not result.recommendations[0].field_match
    assert result.recommendations[2].field_match
    assert [skill.name for skill in result.recommendations[2].matched_skills] == ['SQL', 'Tableau']
    assert result.recommendation.expert_id == 'skills'
    changed = match_experts(experts, {}, {'role': 'Researcher'})
    assert [item.expert_id for item in changed.recommendations] == ['unrelated']
    assert changed.recommendation is None
    assert not match_experts(experts, {}, {'role': 'Analyst intern', 'field': 'Insurance'}).recommendations
    assert not match_experts(experts, {}, {'role': ' ', 'field': 'Finance'}).recommendations


def test_matching_is_personal_works_without_slots_and_gracefully_handles_career_outages(stack):
    client, _, _, upstream = stack
    expert(client)
    result = workspace(client)
    assert result['recommendation'] is None
    assert result['goal_available'] and result['goal_role'] == 'Developer'
    assert result['recommendations'] == [
        {'expert_id': DIRECTORY_ID, 'role_match': True, 'field_match': False, 'matched_skills': []},
    ]
    upstream.goal_available = False
    offline = workspace(client)
    assert not offline['goal_available'] and not offline['recommendations']
    assert offline['experts'] == result['experts']
    upstream.premium.remove(OWNER)
    upstream.goal_available = True
    locked = workspace(client)
    assert locked['goal_role'] is None and locked['recommendations'] == [] and locked['experts'] == []
    assert match_experts([], {}, {}).goal_available
