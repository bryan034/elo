"""A roadmap is outdated only by a new career goal, a different CV or a newly added skill; skill ratings never outdate it."""
from planner_fixtures import OWNER, assignment
from test_planner_flow import accept_outline, published_week, H, Scripted, Sources, accepted, client_for, configure, generate, long_draft, plan_week, read, request, week_draft
from elo_shared.runtime import Problem
from app.planning.briefs import sub_skill_focus, unrated_as_zero
from app.planning.practice import known_levels, known_skills, unrated_skill_count

PYTHON={'name':'Python','canonical_skill_id':'language.python','level':4.0,'target':6.0}
SQL={'name':'SQL','canonical_skill_id':'language.sql','level':None,'target':5.0}


def rate(sources):
    sources.hash = 'hash-rated'
    sources.planning_hash = 'plan-rated'
    sources.skill_levels = [PYTHON, {**SQL, 'level': 3.0}]


def test_rating_or_adding_skills_does_not_outdate_the_roadmap():
    sources = Sources()
    with client_for(Scripted([long_draft()]), sources) as client:
        accepted(client)
        rate(sources)
        state = read(client)
        planner = state['planner']
        assert state['stale'] is False
        assert planner['outdated'] is None
        assert planner['goal_alignment']['status'] == 'aligned'
        assert 'evidence' not in {signal['kind'] for signal in planner['signals']}
        assert client.get('/api/v1/roadmaps/planner/tasks', headers=H).json()['freshness'] == 'current'


def test_a_different_cv_outdates_the_roadmap_but_a_new_goal_takes_precedence():
    sources = Sources()
    with client_for(Scripted([long_draft()]), sources) as client:
        accepted(client)
        assert read(client)['planner']['outdated'] is None
        sources.cv_id = 'cv2'
        state = read(client)
        assert state['planner']['outdated'] == 'cv'
        assert client.get('/api/v1/roadmaps/planner/tasks', headers=H).json()['freshness'] == 'stale'
        assert 'evidence' in {signal['kind'] for signal in state['planner']['signals']}
        sources.goal_id = 'goal2'
        assert read(client)['planner']['outdated'] == 'goal'


def skill_claim(name,identifier,kind='skill'):
    return {'kind':kind,'name':name,'canonical_skill_id':identifier,'text':'Synthetic.','attribution':'personal'}


def with_skills():
    sources = Sources()
    sources.skill_evidence = {'cv:py': skill_claim('Python', 'language.python'), 'cv:sql': skill_claim('SQL', 'language.sql')}
    sources.result = sources.evaluated()
    return sources


def test_a_skill_added_since_generation_outdates_the_roadmap_for_skills():
    sources = with_skills()
    with client_for(Scripted([long_draft()]), sources) as client:
        state = accepted(client)
        assert state['planner']['active']['assessment']['skill_ids'] == ['language.python', 'language.sql']
        assert read(client)['planner']['outdated'] is None
        sources.skill_evidence['declaration:go'] = skill_claim('Go', 'language.go', 'user_declaration')
        assert read(client)['planner']['outdated'] == 'skills'


def test_removing_or_rating_a_skill_does_not_outdate_the_roadmap():
    sources = with_skills()
    with client_for(Scripted([long_draft()]), sources) as client:
        accepted(client)
        del sources.skill_evidence['cv:sql']
        assert read(client)['planner']['outdated'] is None
        sources.skill_evidence['cv:sql'] = skill_claim('SQL', 'language.sql')
        rate(sources)
        assert read(client)['planner']['outdated'] is None


def test_goal_and_cv_changes_take_precedence_over_an_added_skill():
    sources = with_skills()
    with client_for(Scripted([long_draft()]), sources) as client:
        accepted(client)
        sources.skill_evidence['cv:go'] = skill_claim('Go', 'language.go')
        assert read(client)['planner']['outdated'] == 'skills'
        sources.cv_id = 'cv2'
        assert read(client)['planner']['outdated'] == 'cv'
        sources.goal_id = 'goal2'
        assert read(client)['planner']['outdated'] == 'goal'


def test_a_roadmap_saved_without_its_skills_is_never_outdated_for_skills():
    sources = with_skills()
    with client_for(Scripted([long_draft()]), sources) as client:
        accepted(client)
        planner = client.app.state.store.data[OWNER]['planner']
        for plan in (planner['active'], planner['outline_active']):
            plan['assessment'].pop('skill_ids')
        sources.skill_evidence['cv:go'] = skill_claim('Go', 'language.go')
        assert read(client)['planner']['outdated'] is None


def test_a_stored_outline_preview_does_not_hide_the_outdated_banner(legacy_previews):
    sources = with_skills()
    with client_for(Scripted([long_draft(), long_draft()]), sources) as client:
        state = accept_outline(client, generate(client, configure(client)))
        state = generate(client, state)
        assert state['planner']['outline_candidate'] is not None
        sources.cv_id = 'cv2'
        assert read(client)['planner']['outdated'] == 'cv'


def test_a_new_goal_target_revision_outdates_the_roadmap():
    sources = Sources()
    with client_for(Scripted([long_draft()]), sources) as client:
        accepted(client)
        sources.goal_revision = 2
        assert read(client)['planner']['outdated'] == 'goal'


def test_outdated_is_empty_without_a_roadmap_or_a_source():
    class Unavailable(Sources):
        down = False

        async def read(self, service, path, token, params=None):
            if self.down and path.endswith('/context'):
                raise Problem('Source temporarily unavailable.', 503, 'upstream')
            return await super().read(service, path, token, params)

    sources = Unavailable()
    with client_for(Scripted([long_draft()]), sources) as client:
        assert read(client)['planner']['outdated'] is None
        accepted(client)
        sources.cv_id = 'cv2'
        sources.down = True
        assert read(client)['planner']['outdated'] is None


def test_week_planning_is_allowed_after_a_rating_and_uses_the_latest_levels():
    failure = Problem('Provider unavailable.', 503, 'model_provider')
    sources = Sources()
    model = Scripted([long_draft()], weeks=[failure] * 4 + [week_draft([assignment()])])
    with client_for(model, sources) as client:
        state = generate(client, configure(client))
        rate(sources)
        state = plan_week(client, state, '2030-01-07')
        assert state['operation']['status'] == 'succeeded', state['operation']
        assert state['planner']['week_candidate'] is None and [b['week_start'] for b in state['planner']['week_blocks']]==['2030-01-07']
        levels = {item['name']: item['level'] for item in model.sent('WeekDraft')[-1]['skill_levels']}
        assert levels['Python'] == 4.0
        assert levels['Git'] == 0


def test_a_rating_during_week_planning_does_not_fail_it_but_a_cv_change_does():
    failure = Problem('Provider unavailable.', 503, 'model_provider')

    class Changing(Sources):
        flip = None

        async def read(self, service, path, token, params=None):
            result = await super().read(service, path, token, params)
            if self.flip and path.endswith('/context'):
                self.flip(self)
                self.flip = None
            return result

    for flip, expected in ((rate, 'succeeded'), (lambda sources: setattr(sources, 'cv_id', 'cv2'), 'failed')):
        sources = Changing()
        model = Scripted([long_draft()], weeks=[failure] * 4 + [week_draft([assignment()]), week_draft([assignment()])])
        with client_for(model, sources) as client:
            state = generate(client, configure(client))
            sources.flip = flip
            state = plan_week(client, state, '2030-01-07')
            assert state['operation']['status'] == expected, state['operation']
            if expected == 'failed':
                assert state['operation']['error']['code'] == 'inputs_changed'


def test_accepting_an_outline_preview_ignores_ratings_but_not_a_cv_change(legacy_previews):
    for change, status in ((rate, 200), (lambda sources: setattr(sources, 'cv_id', 'cv2'), 409)):
        sources = Sources()
        with client_for(Scripted([long_draft(), long_draft()]), sources) as client:
            accepted(client)
            state = generate(client, read(client))
            change(sources)
            response = request(client, '/outlines/' + state['planner']['outline_candidate']['id'] + '/accept', state)
            assert response.status_code == status, response.text


def test_unrated_goal_skills_are_counted_and_none_until_ready():
    sources = Sources()
    with client_for(Scripted([long_draft()]), sources) as client:
        sources.skill_levels = [PYTHON, SQL]
        assert read(client)['context']['unrated_skills'] == 1
        sources.skill_levels = [PYTHON]
        assert read(client)['context']['unrated_skills'] == 1
        sources.skill_levels = [{**PYTHON, 'level': None}, SQL]
        assert read(client)['context']['unrated_skills'] == 2
        sources.skill_levels = [PYTHON, {**SQL, 'level': 3.0}]
        assert read(client)['context']['unrated_skills'] == 0
        sources.ready = False
        assert read(client)['context']['unrated_skills'] is None


def test_unrated_skills_match_by_canonical_id_or_normalised_name():
    source = {'ready': True, 'goal': {'skills': [{'name': 'Python', 'category': None}, {'name': ' Data  Modelling '}, {'name': 'Python'}]},
              'skill_levels': [{'name': 'python programming', 'canonical_skill_id': 'language.python', 'level': 5.0}, {'name': 'data modelling', 'level': 2.0}]}
    assert unrated_skill_count({**source, 'skill_levels': source['skill_levels'][:1]}) == 1
    assert unrated_skill_count(source) == 0
    assert unrated_skill_count({**source, 'skill_levels': None}) is None
    assert unrated_skill_count({**source, 'ready': False}) is None


def test_unrated_skills_reach_the_week_agent_as_level_zero():
    plan = {'gaps': [{'id': 'g1', 'name': 'Python', 'requirement_ref': 'job:python'}, {'id': 'g2', 'name': 'SQL', 'requirement_ref': 'job:sql'},
                     {'id': 'g3', 'name': 'Git', 'requirement_ref': 'job:git'}], 'assessment': {}}
    catalog = known_skills(plan, {})
    levels = {item['name']: item for item in known_levels(catalog, {'skill_levels': [PYTHON, SQL]})}
    assert levels['Python']['level'] == 4.0
    assert levels['SQL'] == {'name': 'SQL', 'level': 0, 'target': 5.0}
    assert levels['Git'] == {'name': 'Git', 'level': 0, 'target': None}


def test_outline_prompts_show_an_unrated_baseline_as_zero():
    assert unrated_as_zero({'ref': 'a', 'baseline': {'level': None, 'summary': 'x'}})['baseline'] == {'level': 0, 'summary': 'x'}
    assert unrated_as_zero({'ref': 'a', 'baseline': {'level': 3.0}})['baseline']['level'] == 3.0
    assert unrated_as_zero({'ref': 'a'}) == {'ref': 'a'}
    focus = sub_skill_focus([{'name': 'Joins', 'importance': 2, 'weight': 1, 'demonstrated_score': None, 'required_score': 5, 'gap_priority': 5}])
    assert focus[0]['baseline_level'] == 0
