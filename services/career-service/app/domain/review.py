"""Application-owned item identities and conservative, explicit skill mapping."""
import json
from pathlib import Path
from uuid import uuid4
from app.domain.skills import canonical_skill_id
from app.repositories.goals import GoalError
from app.schemas.jd import JDExtraction
from app.domain.competence import target_for, sub_skill_targets
from app.domain.sub_skills import settle, kept_sub_skills

REGISTRY = json.loads((Path(__file__).parents[1] / 'data' / 'skill-registry.json').read_text())
MAPPING_VERSION = REGISTRY['version']
ALIASES = {(category.casefold(), name.casefold()): skill['id'] for skill in REGISTRY['skills']
           for category in skill['categories'] for name in skill['names']}
METADATA = ('role', 'field', 'company', 'location', 'seniority_level', 'job_url', 'employment_type')


def prepare(content, previous=None, *, extracted=False, map_skills=True):
    data = content.model_dump(mode='json')
    old = {}
    if previous:
        old = {s.item_id: s.model_dump(mode='json') for s in previous.skills}
        old.update({r.requirement_id: r.model_dump(mode='json') for r in previous.non_skill_requirements})
    ids, groups, names, mapped_ids = set(), {}, set(), set()
    for kind in ('skills', 'non_skill_requirements'):
        for item in data[kind]:
            key = 'item_id' if kind == 'skills' else 'requirement_id'
            item[key] = str(uuid4()) if extracted or not item.get(key) else item[key]
            prior = old.get(item[key], {})
            if item[key] in ids:
                raise GoalError('Each skill or condition needs a distinct item identity.', 422)
            ids.add(item[key])
            item['source_urls'] = old[item[key]].get('source_urls',[]) if item[key] in old and not extracted else [data['job_url']] if data['job_url'] else []
            if item.get('group_id'):
                group = item['group_id']
                if group in groups and groups[group] != item['group_operator']:
                    raise GoalError('Items in one alternatives group must use the same AND/OR rule.', 422)
                groups[group] = item['group_operator']
            if kind == 'skills':
                name = (' '.join(item['name'].casefold().split()), ' '.join(item['category'].casefold().split()))
                if name in names:
                    raise GoalError('Combine duplicate skill entries before saving.', 422)
                names.add(name)
                if map_skills:
                    previous_item=old.get(item[key],{})
                    if previous_item.get('skill_id') and (item['name'],item['category']) == (previous_item.get('name'),previous_item.get('category')):
                        item['skill_id']=previous_item['skill_id']
                    else:
                        try: item['skill_id'] = canonical_skill_id(item['name'], item['category'], ALIASES)
                        except ValueError: item['skill_id'] = None
                if item.get('skill_id') in mapped_ids:
                    item['skill_id']=None
                if item.get('skill_id'): mapped_ids.add(item['skill_id'])
                if not extracted:
                    item['sub_skills'] = kept_sub_skills(prior, item['name'])
                    if item['centrality'] is None:
                        item['centrality'] = prior.get('centrality')
                if item['origin'] == 'employer' and item['priority'] == 'suggested':
                    raise GoalError('Label inferred skills as suggested guidance.', 422)
                if item['origin'] == 'generated_guidance' and (item['priority'] not in ('suggested', 'required') or item['evidence'] is not None):
                    raise GoalError('Guidance must be suggested or judged important and cannot claim employer evidence.', 422)
            elif item['origin'] == 'generated_guidance' and item['priority'] != 'suggested':
                raise GoalError('Exploration guidance is not an employer condition.', 422)
            if item['origin']=='market_research' and not extracted:
                prior=old.get(item[key],{})
                if prior.get('origin')!='market_research' or any(item.get(f)!=prior.get(f) for f in ('name','category','description','evidence')):
                    raise GoalError('Research evidence cannot be invented or rewritten. Remove an irrelevant item or refine the research scope.',422)
            comparable = {k: v for k, v in item.items() if k != 'correction'}
            original = {k: v for k, v in old.get(item[key], {}).items() if k != 'correction'}
            priority_changed = bool(previous) and (not prior or any(item.get(f) != prior.get(f) for f in ('priority','priority_evidence')))
            judged = extracted and kind == 'skills' and item.get('priority_origin') == 'generated_guidance'
            item['priority_origin'] = 'user_declaration' if priority_changed else prior.get('priority_origin') if prior else 'generated_guidance' if judged else item['origin']
            if item['priority_origin'] == 'generated_guidance' and item['priority'] not in ('suggested', 'required' if kind == 'skills' else 'suggested'):
                raise GoalError('AI planning importance can only mark a skill as suggested or important.', 422)
            if kind == 'skills' and item['origin'] == 'generated_guidance' and item['priority'] == 'required' and item['priority_origin'] != 'generated_guidance':
                raise GoalError('Guidance must be suggested and cannot claim employer evidence.', 422)
            item['correction'] = 'extracted' if extracted else old.get(item[key], {}).get('correction', 'user') if comparable == original else 'user'
    settle(data['skills'])
    result=JDExtraction.model_validate(data)
    role_same=previous is not None and all(getattr(previous,key)==getattr(result,key) for key in ('role','seniority_level','employment_type'))
    for skill in result.skills:
        prior=old.get(skill.item_id)
        unchanged=role_same and prior and all(getattr(skill,key)==prior.get(key) for key in
            ('name','evidence','context','origin','priority','priority_origin','required_proficiency','required_experience_months','centrality'))
        kept=prior.get('competence_target') if unchanged and not extracted else None
        skill.competence_target=kept or target_for(skill,goal=result)
        skill.sub_skills=sub_skill_targets(skill,skill.competence_target)
    result=JDExtraction.model_validate(result.model_dump(mode='json'))
    return result
