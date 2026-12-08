"""About the role digest: the model condenses the goal's requirements and duties into cited bullets."""
import json
import re
from fastapi.encoders import jsonable_encoder
from starlette.concurrency import run_in_threadpool as thread
from app.ai.adapter import Operation
from app.ai.errors import AIError
from app.ai.contracts import AIInput
from app.ai.routing import chat_models
from app.repositories.goals import now
from app.schemas.role_summary import FORMAT,Bullet,CardDigest,RoleSummary,markup_issue
from app.workflows.structured import structured_node

NUMBER=re.compile(r'\d+(?:[.,]\d+)*')


def build_cards(goal):
    """Cards in page order; item refs name the goal's requirements and duties."""
    requirements=[{'ref':f'req:{r.requirement_id}','text':str(r.description),'priority':str(r.priority)} for r in (goal.non_skill_requirements or [])]
    duties=[{'ref':f'resp:{i}','text':str(t)} for i,t in enumerate(goal.responsibilities or [])]
    cards=(('eligibility','Eligibility and commitment',requirements),('work','What you would work on',duties))
    return [{'card_id':card_id,'title':title,'items':items} for card_id,title,items in cards if items]


def numbers(text):return set(NUMBER.findall(text))


def markup_error(path,text):
    issue=markup_issue(text)
    return AIError('invalid_output',True,reason='format',fields=(path.split('.')[0],),violations=({'field':path,'issue':issue},)) if issue else None


def validator(cards):
    by_id={c['card_id']:c for c in cards}
    def validate(output):
        seen=set()
        for index,card in enumerate(output.cards):
            source=by_id.get(card.card_id)
            if source is None or card.card_id in seen:
                raise AIError('invalid_output',True,reason='provenance',fields=('cards',),
                    violations=({'field':f'cards.{index}.card_id','issue':'unknown_or_repeated_card'},))
            seen.add(card.card_id)
            refs={item['ref'] for item in source['items']}
            allowed=numbers(' '.join(item['text'] for item in source['items']))
            for b,bullet in enumerate(card.bullets):
                if error:=markup_error(f'cards.{index}.bullets.{b}.text',bullet.text):raise error
                if not set(bullet.refs)<=refs:
                    raise AIError('invalid_output',True,reason='provenance',fields=('cards',),
                        violations=({'field':f'cards.{index}.bullets.{b}.refs','issue':'ref_outside_card'},))
                if numbers(bullet.text)-allowed:
                    raise AIError('invalid_output',True,reason='provenance',fields=('cards',),
                        violations=({'field':f'cards.{index}.bullets.{b}.text','issue':'unsupported_number'},))
    return validate


def collection(request):
    return request.app.state.goal_store.goals.database['role_summaries']


def key_for(account,goal):return f'{account}:{goal.id}'


async def read_saved(request,account,goal):
    row=await thread(collection(request).find_one,{'_id':key_for(account,goal)})
    if not row or row.get('summary',{}).get('format')!=FORMAT or row.get('goal_version')!=goal.version:return None
    return RoleSummary.model_validate(row['summary'])


async def generate(request,account,goal):
    cards=build_cards(goal)
    summary=RoleSummary(goal_id=goal.id,goal_version=goal.version,generated_at=now())
    if cards:
        context=jsonable_encoder({'role':goal.role,'company':goal.company,'field':goal.field,'location':goal.location,
            'employment_type':goal.employment_type,'seniority_level':goal.seniority_level,'cards':cards})
        encoded=json.dumps(context,separators=(',',':'),ensure_ascii=False)
        revision=f'{goal.id}:{goal.version}'
        async def current():
            state=await thread(request.app.state.goal_store.current,account)
            saved=state['goal']
            if not saved or saved.id!=goal.id or saved.version!=goal.version:raise AIError('stale_input',True)
            return revision
        validate=validator(context['cards'])
        @structured_node
        async def present(state):
            result=await chat_models(request.app.state).generate(AIInput(stage='role_summary',context=encoded),
                Operation(account,revision,'role_summary'),current_revision=current,validate_output=validate)
            validate(result.data)
            return result.data
        output=await present({})
        summary.cards=[CardDigest(card_id=c.card_id,bullets=[Bullet(text=b.text,refs=list(dict.fromkeys(b.refs))) for b in c.bullets]) for c in output.cards]
    await thread(collection(request).replace_one,{'_id':key_for(account,goal)},
        {'_id':key_for(account,goal),'goal_version':goal.version,'summary':jsonable_encoder(summary)},True)
    return summary
