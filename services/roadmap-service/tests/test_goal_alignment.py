from copy import deepcopy

from planner_fixtures import assignment, assessment, draft, outcome
from test_planner_flow import H, PREFIX, Scripted, Sources, accepted, client_for, finish, read, request

from app.planning.session_refresh import SessionRewrites


class GoalSources(Sources):
    def __init__(self):
        super().__init__()
        self.inputs = {'goal_id': 'goal1', 'goal_target_revision': 1,
                       'goal_skill_versions': {'job:python': 1, 'job:sql': 1}}
        self.planning_hash = 'plan1'
        self.assessment_changes = []
        self.save_assessment()

    def save_assessment(self):
        self.result = {**assessment(self.hash), 'inputs': deepcopy(self.inputs), 'planning_hash': self.planning_hash}

    async def read(self, service, path, token, params=None):
        result = await super().read(service, path, token, params)
        if path.endswith('/context'):
            skills = [{'item_id': ref[4:], 'name': ref[4:].title()} for ref in self.inputs['goal_skill_versions']]
            result.update(inputs=self.inputs, planning_hash=self.planning_hash,
                          goal={**result['goal'], '_id': self.inputs['goal_id'], 'skills': skills},
                          evaluation={'freshness': 'current', 'goal_changes': self.assessment_changes})
        return result


class RefreshModel(Scripted):
    def __init__(self, *plans):
        super().__init__(plans)
        self.rewrites = []

    async def generate(self, schema, instructions, context):
        if schema is SessionRewrites:
            self.rewrites.extend(context['sessions'])
            return schema(sessions=[{'task_id': session['task_id'], 'title': 'Practise ' + session['skill'],
                                     'instructions': 'Write a small working example.', 'description': 'Run the example locally.',
                                     'completion_outcome': 'The example runs.'} for session in context['sessions']])
        return await super().generate(schema, instructions, context)


def test_whole_goal_replacement_locks_existing_sessions_but_history_stays_readable():
    source = GoalSources()
    with client_for(Scripted([draft(), draft()]), source) as client:
        state = accepted(client)
        active = state['planner']['active']
        task = active['editable_tasks'][0]
        source.inputs['goal_target_revision'] = 2
        source.hash = 'hash2'
        source.planning_hash = 'plan2'
        workspace = read(client)
        assert workspace['planner']['goal_alignment']['status'] == 'misaligned'
        response = request(client, '/tasks/status', workspace, task_id=task['id'], status='completed')
        assert response.status_code == 409 and response.json()['code'] == 'roadmap_goal_changed'
        assert read(client)['planner']['active'] == active
        response = request(client, '/sessions/add', workspace, session={
            'title': 'Own practice', 'date': '2030-01-13', 'start_time': None, 'duration_minutes': 30, 'skills': []})
        assert response.status_code == 200, response.text
        workspace = response.json()
        assert any(item['title'] == 'Own practice' for item in workspace['planner']['active']['editable_tasks'])
        active = workspace['planner']['active']
        assert client.get('/api/v1/roadmaps/history/' + active['id'], headers=H).status_code == 200
        source.save_assessment()
        response = request(client, '/outlines/generate', workspace, auto_accept=True)
        assert response.status_code == 202, response.text
        replacement = finish(client)
        assert replacement['operation']['status'] == 'succeeded', replacement['operation']
        assert replacement['planner']['goal_alignment']['status'] == 'aligned'
        assert task['id'] not in {task['id'] for task in replacement['planner']['active']['editable_tasks']}


def test_refined_sessions_use_saved_expectations_and_keep_unrelated_sessions():
    source = GoalSources()
    model = RefreshModel(draft(assignments=[assignment('python', gap_id='python', duration_minutes=55),
                                          assignment('other', title='Sketch API routes', task='Sketch the routes on paper.', duration_minutes=25, brief_item_id=None)]))
    with client_for(model, source) as client:
        state = accepted(client)
        original = {task['generated_key']: task for task in state['planner']['active']['editable_tasks']}
        changed_task = original['python']
        source.hash = 'hash2'
        source.inputs['goal_skill_versions']['job:python'] = 2
        source.inputs['goal_skill_versions']['job:git'] = 1
        source.assessment_changes = [{'ref': 'job:python'}]
        state = read(client)
        assert state['planner']['goal_alignment']['status'] == 'refined'
        tasks = client.get(PREFIX + '/tasks', headers=H).json()
        assert not tasks['stale']
        assert next(task for task in tasks['tasks'] if task['id'] == changed_task['id'])['stale_requirement_refs'] == ['job:python']
        assert request(client, '/sessions/refresh-goal-skills', state).json()['code'] == 'assessment_required'
        source.assessment_changes = []
        source.save_assessment()
        expectation = {'depth': 'Compare query plans.', 'examples': [{'name': 'EXPLAIN'}]}
        source.result['job_skill_gaps'][0]['expectation'] = expectation
        source.result['job_skill_gaps'][2] = outcome('job:git', 'uncertain')
        response = request(client, '/sessions/refresh-goal-skills', state)
        assert response.status_code == 200, response.text
        planner = response.json()['planner']
        tasks = {task['generated_key']: task for task in planner['active']['editable_tasks']}
        assert tasks['other'] == original['other']
        assert tasks['python']['id'] == changed_task['id'] and tasks['python']['schedule'] == changed_task['schedule']
        assert tasks['python']['title'] == 'Practise Python' and model.rewrites[0]['expectation'] == expectation
        assert tasks[None]['requirement_refs'] == ['job:git'] and tasks[None]['title'] == 'Practise Git'
        assert planner['refreshable_sessions'] == 0


def test_removing_a_goal_skill_retires_its_untouched_sessions_without_a_model_call():
    source = GoalSources()
    model = RefreshModel(draft(assignments=[assignment('python', gap_id='python')]))
    with client_for(model, source) as client:
        state = accepted(client)
        task = state['planner']['active']['editable_tasks'][0]
        source.hash = 'hash2'
        del source.inputs['goal_skill_versions']['job:python']
        source.save_assessment()
        response = request(client, '/sessions/refresh-goal-skills', state)
        assert response.status_code == 200, response.text
        planner = response.json()['planner']
        saved = planner['active']['editable_tasks'][0]
        assert saved['id'] == task['id'] and saved['removed']
        assert not planner['active_sessions'] and not model.rewrites
