"""JD extraction uses its full native schema and retains backend validation."""
import asyncio
import json
import httpx
import pytest
from app.ai.adapter import AIAdapter, Operation
from app.ai.errors import AIError
from app.ai.config import AISettings
from app.ai.contracts import AIInput
from app.ai.recovery import recover_responses
from app.domain.extraction import validate_extraction
from app.workflows.structured import structured_node

SOURCE='ExampleCo is hiring a Software Engineer Intern. Python is required. Git is preferred.'


def settings(**values):
    return AISettings(**{'enabled':True,'model':'synthetic','api_key':'synthetic',
        'base_url':'https://example.test/v1','response_mode':'json_schema_strict',
        'context_tokens':16384,**values})


def test_extraction_constrains_the_complete_nested_contract():
    payload=AIAdapter(settings(),None)._payload(AIInput(stage='jd_extraction',source_text=SOURCE))
    response=payload['response_format']
    assert response['type']=='json_schema' and response['json_schema']['strict']
    schema=response['json_schema']['schema']
    assert 'skills' in schema['properties'] and 'text' not in schema['properties']
    assert set(schema['required'])==set(schema['properties'])
    assert schema['additionalProperties'] is False
    job_date=schema['$defs']['ExtractedJobDate']
    assert set(job_date['properties'])=={'kind','text','evidence'}
    assert 'exact date wording' in job_date['properties']['text']['description']
    assert 'contains text verbatim' in job_date['properties']['evidence']['description']
    assert set(job_date['required'])==set(job_date['properties'])
    skill=schema['$defs']['ExtractedSkill']
    assert skill['additionalProperties'] is False
    assert set(skill['required'])==set(skill['properties'])
    assert 'priority' in skill['properties'] and 'evidence' in skill['properties']
    assert 'temperature' not in payload
    assert json.loads(payload['messages'][1]['content'])['source_text']==SOURCE


def test_json_object_extraction_retains_its_configured_mode():
    payload=AIAdapter(settings(response_mode='json_object'),None)._payload(AIInput(stage='jd_extraction',source_text=SOURCE))
    assert payload['response_format']=={'type':'json_object'}
    schema=json.loads(payload['messages'][0]['content'].split('JSON schema: ',1)[1])
    job_date=schema['$defs']['ExtractedJobDate']
    assert set(job_date['properties'])=={'kind','text','evidence'}
    assert 'contains text verbatim' in job_date['properties']['evidence']['description']


@pytest.mark.parametrize('defect',[None,'flat_shape','bad_priority','all_wrong_origin'])
def test_extraction_still_rejects_bad_provider_output(defect):
    async def run():
        output={'role':'Software Engineer Intern','field':'Software','company':'ExampleCo',
            'employment_type':'internship','skills':[
                {'name':'Python','category':'Technical','priority':'required','origin':'employer','evidence':'Python is required.'},
                {'name':'Git','category':'Technical','priority':'preferred','origin':'employer','evidence':'Git is preferred.'}]}
        if defect=='flat_shape':output={'text':'PRIVATE output','category':'Technical','priority':'required','origin':'employer','field':'Software'}
        if defect=='bad_priority':output['skills'][0]['priority']='PRIVATE invalid enum'
        if defect=='all_wrong_origin':
            for skill in output['skills']:
                skill['origin']='generated_guidance'
        calls=[]
        def handler(request):
            calls.append(json.loads(request.content))
            return httpx.Response(200,json={'choices':[{'finish_reason':'stop','message':{'content':json.dumps(output)}}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            adapter=AIAdapter(settings(),client)
            invoke=lambda:adapter.generate(AIInput(stage='jd_extraction',source_text=SOURCE),
                Operation('synthetic-owner','transient','jd_extraction'),current_revision=lambda:'transient',
                validate_output=lambda value:validate_extraction(value,None))
            if defect:
                with pytest.raises(AIError) as caught:await invoke()
                expected_reason='unexpected_origin' if defect=='all_wrong_origin' else 'schema_validation'
                assert caught.value.reason==expected_reason
                assert 'PRIVATE' not in str(caught.value.violations)
            else:
                result=await invoke()
                assert [(s.name,s.priority) for s in result.data.skills]==[('Python','required'),('Git','preferred')]
                assert result.data.employment_type=='internship'
        assert all(call['response_format']['type']=='json_schema' for call in calls)
        assert 'PRIVATE' not in json.dumps(calls)
    asyncio.run(run())


@pytest.mark.parametrize('repair_in_workflow', [False, True])
def test_extraction_keeps_valid_skills_when_the_repaired_output_still_has_invalid_entries(repair_in_workflow):
    python = {'name': 'Python', 'category': 'Technical', 'priority': 'required',
              'origin': 'employer', 'evidence': 'Python is required.'}
    git = {**python, 'name': 'Git', 'priority': 'preferred', 'evidence': 'Git is preferred.',
           'sub_skills': [{'name': 'Branching', 'importance': 'essential'}]}
    output = {'role': 'Software Engineer Intern', 'field': 'Software', 'company': 'ExampleCo', 'skills': [
        python,
        {**python, 'name': 'python', 'priority': 'preferred'},
        {**python, 'name': 'Java', 'priority': 'suggested'},
        {**python, 'name': 'SQL', 'origin': 'user_declaration'},
        {**python, 'name': 'Branching', 'origin': 'generated_guidance'},
        {**git, 'origin': 'generated_guidance', 'evidence': None},
        git,
    ]}
    calls = []

    def provider(request):
        calls.append(json.loads(request.content))
        return httpx.Response(200, json={'choices': [{'finish_reason': 'stop', 'message': {'content': json.dumps(output)}}]})

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
            adapter = AIAdapter(settings(), client)

            async def extract(_):
                return await adapter.generate(AIInput(stage='jd_extraction', source_text=SOURCE),
                    Operation('synthetic-owner', 'transient', 'jd_extraction'), current_revision=lambda: 'transient',
                    validate_output=lambda value: validate_extraction(value, None))

            token = recover_responses.set(repair_in_workflow)
            try:
                return await structured_node(extract)({})
            finally:
                recover_responses.reset(token)

    result = asyncio.run(run())
    assert len(calls) == 2
    assert 'duplicate_skill' in json.dumps(calls[1])
    assert [(skill.name, skill.priority) for skill in result.data.skills] == [('Python', 'required'), ('Git', 'preferred')]
    assert [sub.name for sub in result.data.skills[1].sub_skills] == ['Branching']


def test_extraction_repairs_job_date_evidence_and_derives_normalized_date():
    async def run():
        source='Start date: 1 April 2030. Python is required.'
        output={'job_dates':[{'kind':'job_start','text':'1 April 2030','evidence':'Start date:'}],
            'role':'Software Engineer Intern','field':'Software','employment_type':'internship',
            'company':'ExampleCo','location':None,'seniority_level':None,'summary':None,
            'responsibilities':[],'non_skill_requirements':[],'skills':[]}
        calls=[]
        def handler(request):
            calls.append(json.loads(request.content))
            if len(calls)>1:
                output['job_dates'][0]['evidence']='Start date: 1 April 2030.'
            return httpx.Response(200,json={'choices':[{'finish_reason':'stop',
                'message':{'content':json.dumps(output)}}]})
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            adapter=AIAdapter(settings(),client)
            result=await adapter.generate(AIInput(stage='jd_extraction',source_text=source),
                Operation('synthetic-owner','transient','jd_extraction'),
                current_revision=lambda:'transient')
        assert len(calls)==2
        assert 'must contain text verbatim' in calls[0]['messages'][0]['content']
        assert result.data.job_dates[0].text=='1 April 2030'
        assert result.data.job_dates[0].date=='2030-04-01'
    asyncio.run(run())
