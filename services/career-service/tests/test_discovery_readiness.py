"""Readiness is a backend decision grounded in this chat, not a model score."""
import pytest
from pydantic import ValidationError
from app.domain.discovery_readiness import profile_career_stage,grounded_understanding,missing_fields,ready_for_research,clarification_bundle,REQUIRED_FIELDS,QUESTIONS,places,search_places,filter_places
from app.schemas.discovery import DiscoveryAnswer,DiscoveryUnderstanding,Decision,Scope


def test_assistant_text_and_unseen_quotes_cannot_supply_user_answers():
    proposed=DiscoveryUnderstanding(work_preferences=DiscoveryAnswer(
        status='unsure',evidence='You can say unsure'))
    result=grounded_understanding(proposed,None,[{'role':'assistant','content':'You can say unsure'}],current_message='Finance')
    assert result.work_preferences.status=='unanswered'
    assert len(missing_fields(result.model_dump()))==len(REQUIRED_FIELDS)


@pytest.mark.parametrize('status',['unsure','skipped'])
def test_uncertainty_cannot_also_carry_an_answer(status):
    message='Not sure, maybe Finance'
    proposed=DiscoveryUnderstanding(location=DiscoveryAnswer(status=status,value='Finance',evidence=message))
    result=grounded_understanding(proposed,None,[],current_message=message)
    assert result.location.status=='unanswered'
    proposed.location.value=None
    result=grounded_understanding(proposed,None,[],current_message=message)
    assert result.location.status==status


def test_a_stated_answer_alone_cannot_mark_other_topics_unsure():
    proposed=DiscoveryUnderstanding(field=DiscoveryAnswer(status='known',value='Finance',evidence='Finance'),
                                    location=DiscoveryAnswer(status='unsure',evidence='Finance'))
    result=grounded_understanding(proposed,None,[],current_message='Finance')
    assert result.field.status=='known' and result.location.status=='unanswered'
    message='Finance, but I am unsure about location'
    proposed.field.evidence=proposed.location.evidence=message
    result=grounded_understanding(proposed,None,[],current_message=message)
    assert result.field.status=='known' and result.location.status=='unsure'


def test_old_explicit_answers_survive_an_omitted_model_update_and_long_transcript():
    previous=DiscoveryUnderstanding(location=DiscoveryAnswer(status='known',value='Singapore',evidence='Singapore'))
    transcript=[{'role':'user','content':'Singapore'}]+[{'role':'user','content':'A later message'}]*40
    result=grounded_understanding(DiscoveryUnderstanding(),previous.model_dump(),transcript,current_message='More detail')
    assert result.location==previous.location


def test_all_unsure_answers_cannot_invent_a_research_field():
    value=DiscoveryUnderstanding(**{name:DiscoveryAnswer(status='unsure',evidence='Unsure about all of it')
                                   for name in DiscoveryUnderstanding.model_fields})
    assert missing_fields(value.model_dump())==[]
    decision=Decision(action='START_RESEARCH',scope=Scope(field='Finance',area='Finance'),
        reply='A guessed field',question=None,understanding=value)
    assert not ready_for_research(decision)


def test_repeating_a_field_as_the_role_does_not_resolve_targeted_scope():
    value=DiscoveryUnderstanding(
        field=DiscoveryAnswer(status='known',value='Finance',evidence='Finance'),
        role_family_or_work=DiscoveryAnswer(status='known',value='Finance',evidence='Finance'),
    )
    assert 'role_family_or_work' in missing_fields(value.model_dump())


def test_initial_bundle_has_six_ordered_topics_and_no_preface_or_extra_questions():
    questions=clarification_bundle({})
    assert len(questions)==6
    assert 'field' in questions[0] and 'specific role' in questions[0]
    assert questions[0].endswith('You can keep it broad.')
    assert 'interests you about' in questions[1]
    assert 'other interests' in questions[2] and 'unrelated' in questions[2]
    assert 'strongly want to avoid' in questions[3]
    assert 'work preferences' in questions[4]
    assert questions[5]=='6. Where would you like to work? You can name more than one place, or say unsure.'
    assert all(question.endswith('You can say unsure.') for question in questions[1:5])
    assert all(question.startswith(f'{i}. ') for i,question in enumerate(questions,1))
    assert 'clarify the remaining' not in '\n'.join(questions)
    assert 'industry' not in '\n'.join(questions)


def answered(**overrides):
    values={name:DiscoveryAnswer(status='unsure',evidence='unsure') for name in REQUIRED_FIELDS}
    values['field']=DiscoveryAnswer(status='known',value='Finance',evidence='Finance')
    values['role_family_or_work']=DiscoveryAnswer(status='known',value='keep it broad',evidence='keep it broad')
    return DiscoveryUnderstanding(**{**values,**overrides})


def test_where_to_work_is_the_last_required_topic():
    assert REQUIRED_FIELDS[-1]=='location' and len(REQUIRED_FIELDS)==7
    value=answered(location=DiscoveryAnswer())
    assert missing_fields(value.model_dump())==['location']
    decision=Decision(action='SUGGEST_ROLES',scope=Scope(field='Finance',area='Finance'),reply='Directions',question=None,understanding=value)
    assert not ready_for_research(decision)
    assert clarification_bundle(value.model_dump())==['1. Where would you like to work? You can name more than one place, or say unsure.']
    for status in ('unsure','skipped'):
        decision.understanding=answered(location=DiscoveryAnswer(status=status,evidence='not sure'))
        assert ready_for_research(decision)


def test_bare_unsure_answers_the_discovery_question_even_if_the_model_omits_it():
    previous=answered(location=DiscoveryAnswer(),work_preferences=DiscoveryAnswer())
    messages=[{'role':'assistant','content':QUESTIONS['location']}]
    result=grounded_understanding(DiscoveryUnderstanding(),previous.model_dump(),messages,current_message='im not sure')
    assert result.location==DiscoveryAnswer(status='unsure',evidence='im not sure')
    assert missing_fields(result)==['work_preferences']


def test_blanket_unsure_covers_remaining_topics_and_allows_a_broad_role_search():
    previous=DiscoveryUnderstanding(
        field=DiscoveryAnswer(status='known',value='Finance',evidence='Finance'),
        skill_ambiguity=DiscoveryAnswer(status='known',value='material',evidence='Finance'),
    )
    result=grounded_understanding(DiscoveryUnderstanding(),previous.model_dump(),[],current_message='Unsure about the rest.')
    assert result.field==previous.field
    assert all(getattr(result,name).status=='unsure' for name in REQUIRED_FIELDS[1:])
    assert ready_for_research(Decision(action='SUGGEST_ROLES',scope=Scope(field='Finance',area='Finance'),
        reply='Directions',question=None,understanding=result))


def test_several_places_are_kept_distinct_and_unsure_searches_singapore():
    value=answered(location=DiscoveryAnswer(status='known',value='Singapore; Remote APAC;  singapore \nLondon',evidence='x'))
    assert places(value.model_dump())==['Singapore','Remote APAC','London']
    assert places(answered().model_dump())==[]
    assert search_places(Scope(field='Finance',area='Finance'))==['Singapore']
    assert filter_places(Scope(field='Finance',area='Finance'))==[]
    legacy=Scope(field='Finance',area='Finance',location='Hong Kong')
    assert search_places(legacy)==filter_places(legacy)==['Hong Kong']
    several=Scope(field='Finance',area='Finance',location='Singapore; London',locations=['Singapore','London'])
    assert search_places(several)==['Singapore','London']


def test_removed_dictionaries_are_not_in_schema_or_accepted():
    schema=DiscoveryUnderstanding.model_json_schema()['properties']
    assert 'broad_exploration' not in schema and 'industry' not in schema
    assert 'other_interests' in schema
    for removed in ('broad_exploration','industry'):
        with pytest.raises(ValidationError):
            DiscoveryUnderstanding.model_validate({removed:{'status':'known','value':'yes','evidence':'keep it broad'}})


def test_introduction_copy():
    from app.domain.discovery_conversation import INTRODUCTION
    assert 'Pip, your career coach' in INTRODUCTION
    assert len(INTRODUCTION)<=600
    assert 'ask about your interests, preferences and where you’d like to work' in INTRODUCTION
    assert 'suggest three directions' in INTRODUCTION
    assert 'Once you choose one, I’ll research it' in INTRODUCTION
    assert 'one focused question' not in INTRODUCTION


def test_career_stage_is_not_a_required_or_asked_topic():
    assert 'career_stage' not in REQUIRED_FIELDS
    assert 'career_stage' not in missing_fields({})
    assert not any('career stage' in question for question in clarification_bundle({}))
    complete=DiscoveryUnderstanding(**{name:DiscoveryAnswer(status='unsure',evidence='unsure') for name in REQUIRED_FIELDS})
    complete.field=DiscoveryAnswer(status='known',value='Finance',evidence='Finance')
    assert complete.career_stage.status=='unanswered' and missing_fields(complete.model_dump())==[]


@pytest.mark.parametrize('profile,stage',[
    ({'occupational_status':'student'},'internship'),
    ({'occupational_status':'national_service'},'entry_level'),
    ({'occupational_status':'employed'},'experienced'),
    ({'occupational_status':'employed','previously_employed':False},'experienced'),
    ({'occupational_status':'unemployed','previously_employed':True},'experienced'),
    ({'occupational_status':'unemployed','previously_employed':False},'entry_level'),
    ({'occupational_status':'unemployed','previously_employed':None},'entry_level'),
    ({'occupational_status':'unemployed'},'entry_level'),
    ({'occupational_status':'retired'},'unspecified'),
    ({'occupational_status':None},'unspecified'),
    ({},'unspecified'),
])
def test_career_stage_comes_from_the_onboarding_profile(profile,stage):
    assert profile_career_stage(profile)==stage
