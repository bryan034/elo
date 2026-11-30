from types import SimpleNamespace as NS
import pytest
from app.domain import planning_estimate
from app.competence import evidence_level,goal_score


def facts(*fields):
    return [{'field':field,'status':'supported','value':'Successful delivery.'} for field in fields]


@pytest.mark.parametrize('record,level',[
    ({'source_kind':'project','attribution':'unknown'},6),
    ({'source_kind':'experience','attribution':'personal','support_uncertain':True},6),
    ({'source_kind':'project','attribution':'shared','experience_months':240},6),
    ({'attribution':'personal','assistance':'independent'},3),
    ({'source_kind':'skill','attribution':'unknown','experience_months':240},3),
    ({'attribution':'personal','assistance':'assisted','review_facts':facts('outcome')},10),
    ({'attribution':'unknown','support_uncertain':True,'review_facts':facts('skill_use')},10),
    ({'kind':'user_declaration','attribution':'personal'},10),
    ({'source_kind':'project','attribution':'personal','review_facts':facts('self_rating','replication_confidence')},6),
    ({'source_kind':'project','attribution':'personal','unscoped_item':True,'review_facts':facts('outcome')},None),
    ({'source_kind':'project','attribution':'team','review_facts':facts('outcome')},None),
    ({'source_kind':'project','attribution':'observed'},None),
    ({'source_kind':'project','attribution':'denied'},None),
])
def test_both_scoring_paths_obey_the_evidence_ceiling(record,level):
    assert evidence_level([record],10)==level
    outcome=NS(mapping_method='canonical',components=[NS(evidence_refs=['e1'])],demonstrated_level=10,score_explanation=None)
    result=planning_estimate({'kind':'job_skill','priority':'required','competence_target':{'level':8}},outcome,{'e1':record})
    assert result['demonstrated_score']==level and result['required_score']==8
    assert result['competence_score']==(goal_score(level,8) if level is not None else None)
    assert result['scoring_rubric_version']=='evidence-role-v6'
    assert (result['score_status']=='estimated')==(level is not None)


def test_self_ratings_do_not_inflate_or_override_evidence():
    record={'attribution':'personal','assistance':'independent','source_kind':'project'}
    for rating in ('1','10'):
        record['review_facts']=[{'field':'self_rating','status':'supported','value':rating}]
        assert evidence_level([record],10)==6


def test_independence_and_outcomes_do_not_change_the_understanding_level():
    record={'attribution':'personal','assistance':'supervised','review_facts':[{'field':'outcome','status':'supported','value':'The deployment failed.'}]}
    assert evidence_level([record],7.5)==7.5


def test_conflicts_remove_the_level():
    record={'attribution':'personal','assistance':'independent'}
    record['review_facts']=[{'field':'skill_use','status':'conflicting','value':'Unclear use.'}]
    assert evidence_level([record],10)==None
    assert evidence_level([{**record,'source_kind':'project'}],10)==3


def test_only_reaching_the_role_target_scores_ten():
    assert goal_score(5,8)==6.2
    assert goal_score(3,8)==3.7
    assert goal_score(9,10)==9
    assert goal_score(2.3,10)==2.3
    assert goal_score(5.5,8)==6.8
    assert goal_score(8,8)==10
    assert goal_score(9,8)==10


def test_replication_confidence_does_not_limit_understanding():
    record={'attribution':'personal','assistance':'independent','review_facts':facts('outcome')+
        [{'field':'replication_confidence','status':'supported','value':'I am unsure and need help to repeat it.'}]}
    assert evidence_level([record],8)==8
