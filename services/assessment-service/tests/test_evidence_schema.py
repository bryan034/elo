import asyncio
import json

import httpx
import pytest
from pydantic import ValidationError

from elo_shared.runtime import Model, Problem
from app.schemas import batch_schema, skill_batch_schema, skill_link_schema
from app.skills import evaluate_skills, profile_skills


EVIDENCE={'cv:item1:claim:0':{'ref':'cv:item1:claim:0','text':'I used Python.','attribution':'personal'}}
REQUIREMENTS=[{'ref':'job:req1','kind':'job_skill','name':'Python'}]


def output(refs):
    return {'outcomes':[{'requirement_ref':'job:req1','components':[{
        'dimension':'capability','status':'uncertain','explanation':'Needs review.',
        'evidence_refs':refs}], 'mapping_method':'unresolved','mapping_reason':'Needs review.'}]}


@pytest.mark.parametrize('ref',['item1','cv:item1','job:req1','language.python','invented'])
def test_batch_schema_rejects_ids_that_are_not_supplied_evidence_keys(ref):
    schema=batch_schema(REQUIREMENTS,EVIDENCE)
    with pytest.raises(ValidationError):
        schema.model_validate(output([ref]))
    assert schema.model_validate(output(list(EVIDENCE))).outcomes[0].components[0].evidence_refs==list(EVIDENCE)


def test_empty_evidence_allows_only_empty_references_and_scopes_requirement_ids():
    schema=batch_schema(REQUIREMENTS,{})
    assert schema.model_validate(output([])).outcomes[0].components[0].evidence_refs==[]
    with pytest.raises(ValidationError):
        schema.model_validate(output(['invented']))
    value=output([])
    value['outcomes'][0]['requirement_ref']='job:other-batch'
    with pytest.raises(ValidationError):
        schema.model_validate(value)


@pytest.mark.parametrize('repair_succeeds',[True,False])
def test_model_schema_repairs_unknown_refs_before_domain_validation(monkeypatch,repair_succeeds):
    monkeypatch.setenv('ASSESSMENT_LLM_API_KEY','synthetic')
    monkeypatch.setenv('ASSESSMENT_LLM_BASE_URL','https://synthetic.invalid/v1')
    requests=[]
    def handler(request):
        requests.append(json.loads(request.content))
        refs=list(EVIDENCE) if repair_succeeds and len(requests)>1 else ['item1']
        return httpx.Response(200,json={'choices':[{'finish_reason':'stop',
            'message':{'content':json.dumps(output(refs))}}]})
    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await Model(client,'ASSESSMENT').generate(batch_schema(REQUIREMENTS,EVIDENCE),
                'Assess.',{'requirements':REQUIREMENTS,'evidence':EVIDENCE})
    if repair_succeeds:
        assert asyncio.run(run()).outcomes[0].components[0].evidence_refs==list(EVIDENCE)
        assert len(requests)==2
    else:
        with pytest.raises(Problem) as error:
            asyncio.run(run())
        assert error.value.code=='model_output'
        assert len(requests)==2
    assert 'cv:item1:claim:0' in requests[0]['messages'][0]['content']
    assert 'failed local schema validation' in requests[1]['messages'][-1]['content']


def test_schemas_do_not_reuse_references_from_another_snapshot():
    first=batch_schema(REQUIREMENTS,EVIDENCE)
    second=batch_schema(REQUIREMENTS,{'declaration:manual1':{'text':'I used Python.'}})
    assert first.model_validate(output(list(EVIDENCE)))
    with pytest.raises(ValidationError):
        second.model_validate(output(list(EVIDENCE)))


SKILLS = [{'key': 's1', 'sources': [{'ref': 'cv:work:claim:0'}]}]
JUDGEMENT = {'skill_key': 's1', 'category': 'Technical coding', 'relevance': 'high',
             'evidence_refs': ['cv:work:claim:0'], 'requirement_refs': ['job:sql'],
             'sub_skill_refs': ['job:sql/joins'], 'explanation': 'Synthetic score.'}


@pytest.mark.parametrize('field,bad', [('skill_key', 's2'), ('evidence_refs', ['cv:work']),
                                      ('requirement_refs', ['job:other']), ('sub_skill_refs', ['job:sql/unknown'])])
def test_score_and_link_schemas_bind_each_reference_to_this_request(field, bad):
    score = skill_batch_schema(SKILLS, {'job:sql'}, {'job:sql/joins'})
    assert score.model_validate({'skills': [JUDGEMENT]}).skills[0].skill_key == 's1'
    with pytest.raises(ValidationError):
        score.model_validate({'skills': [{**JUDGEMENT, field: bad}]})
    if field != 'evidence_refs':
        link = skill_link_schema(SKILLS, {'job:sql'}, {'job:sql/joins'})
        row = {k: JUDGEMENT[k] for k in ('skill_key', 'relevance', 'requirement_refs', 'sub_skill_refs')}
        assert link.model_validate({'skills': [row]}).skills[0].requirement_refs == ['job:sql']
        with pytest.raises(ValidationError):
            link.model_validate({'skills': [{**row, field: bad}]})


def test_empty_goal_and_empty_evidence_allow_only_empty_ref_lists():
    schema = skill_batch_schema([{'key': 's2', 'sources': []}], set(), set())
    row = {'skill_key': 's2', 'category': 'Technical coding', 'relevance': 'none', 'explanation': 'Synthetic.'}
    assert schema.model_validate({'skills': [row]}).skills[0].evidence_refs == []
    for field in ('evidence_refs', 'requirement_refs', 'sub_skill_refs'):
        with pytest.raises(ValidationError):
            schema.model_validate({'skills': [{**row, field: JUDGEMENT[field]}]})


@pytest.mark.parametrize('defect', ['unknown_ref', 'invalid_score', 'duplicate_with_invalid_row', 'overfull_duplicate'])
def test_model_keeps_valid_siblings_after_the_schema_retry(monkeypatch, defect, caplog):
    monkeypatch.setenv('ASSESSMENT_LLM_API_KEY', 'synthetic')
    monkeypatch.setenv('ASSESSMENT_LLM_BASE_URL', 'https://synthetic.invalid/v1')
    names = ['Python', 'Excel', 'SQL']
    if defect == 'overfull_duplicate':
        names.extend(f'Tool {i}' for i in range(12))
    evidence = {f'declaration:{name}': {'kind': 'user_declaration', 'name': name, 'text': 'Used it.'} for name in names}
    snapshot = {'goal': {}, 'requirements': [], 'evidence': evidence}
    requests = []

    def handler(request):
        requests.append(json.loads(request.content))
        rows = [{**JUDGEMENT, 'skill_key': skill['key'], 'evidence_refs': [skill['sources'][0]['ref']],
                 'requirement_refs': [], 'sub_skill_refs': [], 'competence_score': 5}
                for skill in profile_skills(evidence)]
        if defect == 'invalid_score':
            rows[1]['competence_score'] = 98
        elif defect == 'duplicate_with_invalid_row':
            rows.append({**rows[1], 'category': 'private invalid category'})
        elif defect == 'overfull_duplicate':
            rows.append(rows[1])
        else:
            rows[1]['evidence_refs'] = ['private invented reference']
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop',
            'message': {'content': json.dumps({'skills': rows})}}]})

    async def update(*args, **kwargs):
        pass

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            return await evaluate_skills(Model(client, 'ASSESSMENT'), snapshot, [], {}, update)

    profile = asyncio.run(run())
    assert len(requests) == 2 and profile['status'] == 'partial'
    assert 'declaration:Python' in requests[0]['messages'][0]['content']
    assert [skill['name'] for skill in profile['skills']] == [name for name in names if name != 'Excel']
    assert 'invalid_skill_schema' in caplog.text and 'private' not in caplog.text
