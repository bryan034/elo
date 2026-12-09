from elo_shared.runtime import digest
from elo_shared.skills import normalize, resolve
from app.planning.briefs import sub_skills_by_ref
from app.planning.tasks import ensure_tasks, gap_skill, linked_gaps

def identity(skill):
    return skill.get('canonical_skill_id') or normalize(skill['name'])

def known_skills(plan,source):
    found={}
    for gap in plan.get('gaps',[]):found.setdefault(normalize(gap['name']),gap_skill(plan,gap))
    sub_skills=sub_skills_by_ref(plan.get('assessment'))
    for gap in plan.get('gaps',[]):
        for skill in sub_skills.get(gap.get('requirement_ref'),()):
            found.setdefault(normalize(skill['name']),{
                'name':skill['name'],'canonical_skill_id':skill.get('canonical_skill_id'),'gap_id':gap['id']})
    def add(name,identifier=None):
        if name:found.setdefault(normalize(name),{'name':name[:160],'canonical_skill_id':identifier or resolve(name),'gap_id':None})
    for item in ((plan.get('assessment') or {}).get('skill_profile') or {}).get('skills') or []:add(item.get('name'),item.get('canonical_skill_id'))
    for record in ((source or {}).get('evidence') or {}).values():
        if record.get('kind') in ('skill','user_declaration'):add(record.get('name'),record.get('canonical_skill_id'))
    return found

def known_levels(catalog,source):
    reported={identity(skill):skill for skill in source.get('skill_levels') or []}
    rows=[(skill['name'],reported.get(identity(skill)) or {}) for skill in catalog.values()]
    return [{'name':name,'level':item.get('level') or 0,'target':item.get('target')} for name,item in rows]

def unrated_skill_count(source):
    """How many of the career goal's job skills have no level yet; None while the source is not ready."""
    levels=source.get('skill_levels')
    if not source.get('ready') or levels is None:return None
    rated=[skill for skill in levels if skill.get('level') is not None]
    rated_ids={skill['canonical_skill_id'] for skill in rated if skill.get('canonical_skill_id')}
    rated_names={normalize(skill['name']) for skill in rated}
    unrated=set()
    for skill in (source.get('goal') or {}).get('skills') or []:
        name=skill.get('name')
        if not isinstance(name,str) or not name.strip():continue
        identifier=skill.get('canonical_skill_id') or resolve(name,skill.get('category'))
        if identifier not in rated_ids and normalize(name) not in rated_names:unrated.add(identifier or normalize(name))
    return len(unrated)

def gain_errors(item,catalog):
    label=f"Task '{item.key}'"
    if item.kind=='diagnostic':
        return [f'{label} is a diagnostic, which adds no points, so return an empty skill_gains list for it.'] if item.skill_gains else []
    if not item.skill_gains:return [f'{label} needs skill_gains: name each skill from skills that it builds, with points from 0.01 to 1.0.']
    errors=[];seen=set()
    for gain in item.skill_gains:
        skill=catalog.get(normalize(gain.skill))
        if not skill:errors.append(f"{label} names the skill '{gain.skill}' in skill_gains, which is not in skills. Copy a name from skills exactly, or remove it.");continue
        if identity(skill) in seen:errors.append(f"{label} names the skill '{gain.skill}' more than once in skill_gains. Give it one entry with its total points.")
        seen.add(identity(skill))
    return errors

def saved_gains(gains,catalog):
    return [{**catalog[normalize(gain['skill'])],'points':round(gain['points'],2)} for gain in gains] or None

def effective_skills(plan,task):
    if task.get('skills') is not None:return task['skills']
    if task.get('skill_gains'):return [{key:gain.get(key) for key in ('name','canonical_skill_id','gap_id')} for gain in task['skill_gains']]
    gaps={gap['id']:gap for gap in plan.get('gaps',[])}
    return [gap_skill(plan,gaps[key]) for key in linked_gaps(plan,task) if key in gaps]

def default_points(minutes):
    return min(0.5,max(0.05,round(minutes/60*0.1,2)))

def task_gains(plan,task):
    if (task.get('source_assignment') or {}).get('kind')=='diagnostic':return []
    planned={identity(gain):gain['points'] for gain in task.get('skill_gains') or []}
    fallback=default_points(task['estimated_minutes']);gains={}
    for skill in effective_skills(plan,task):
        key=identity(skill)
        gains.setdefault(key,{**skill,'points':planned.get(key,fallback)})
    return [gain for gain in gains.values() if gain['points'] > 0]

def split_gains(task,minutes):
    first=[];rest=[]
    for gain in task['skill_gains']:
        total=round(gain['points']*100)
        share=round(total*minutes/task['estimated_minutes'])
        first.append({**gain,'points':share/100})
        rest.append({**gain,'points':(total-share)/100})
    return first,rest

def save_completed_legacy_gains(plan):
    for task in plan['editable_tasks']:
        if task['status']=='completed' and task.get('skills') is None and not task.get('skill_gains'):
            task['skill_gains']=task_gains(plan,task) or None

def practice_totals(plan):
    plan={**(plan or {})};totals={}
    for task in ensure_tasks(plan):
        if task['status']!='completed' or task.get('definition_review_required'):continue
        for gain in task_gains(plan,task):
            total=totals.setdefault(identity(gain),{'name':gain['name'].strip(),'canonical_skill_id':gain.get('canonical_skill_id'),'points':0.0,'completed_tasks':0})
            total['points']+=gain['points'];total['completed_tasks']+=1
    return [{**totals[key],'points':round(totals[key]['points'],2)} for key in sorted(totals)]

def practice_digest(skills):
    return digest(skills) if skills else None
