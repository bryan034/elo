"""Development-only sample Career goal, saved as if extracted from a pasted job description."""
import re
from bson import ObjectId
from elo_shared.skills import resolve
from app.repositories.goals import now
from app.schemas.analysis import CareerGoal

SKILLS = [
    ('Python', 'Programming languages', 'required', 'Write Python scripts to clean and analyse operational data.'),
    ('SQL', 'Databases', 'required', 'Query relational databases with SQL to build weekly reports.'),
    ('Tableau', 'Data visualisation', 'required', 'Build Tableau dashboards for business stakeholders.'),
    ('Statistics', 'Data analysis', 'required', 'Apply basic statistics to explain trends and test simple hypotheses.'),
    ('Excel', 'Productivity tools', 'preferred', 'Comfortable with Excel pivot tables and lookups.'),
    ('Stakeholder communication', 'Communication', 'preferred', 'Present findings clearly to non-technical teams.'),
]
CONDITIONS = [
    ('qualification', 'required', 'Degree or diploma in a quantitative field such as statistics, computing or business analytics.'),
    ('eligibility', 'required', 'Eligible to work in Singapore.'),
]


def _skill_id(name, category):
    return resolve(name, category) or 'sample.' + re.sub(r'[^a-z0-9]+', '_', name.casefold()).strip('_')


def sample_goal(owner):
    stamp = now()
    skills = [{'skill_id': _skill_id(name, category), 'item_id': f'sample-skill-{index}', 'name': name, 'category': category,
               'priority': priority, 'origin': 'employer', 'evidence': evidence, 'priority_evidence': evidence, 'priority_origin': 'employer'}
              for index, (name, category, priority, evidence) in enumerate(SKILLS)]
    conditions = [{'requirement_id': f'sample-condition-{index}', 'category': category, 'description': text, 'priority': priority,
                   'evidence': text, 'origin': 'employer'} for index, (category, priority, text) in enumerate(CONDITIONS)]
    return CareerGoal.model_validate({
        '_id': str(ObjectId()), 'user_id': owner, 'version': 1, 'created_at': stamp, 'updated_at': stamp,
        'target_type': 'specific_job', 'role': 'Junior Data Analyst', 'field': 'Data and analytics', 'company': 'Sample Logistics Pte Ltd',
        'location': 'Singapore', 'employment_type': 'full_time', 'seniority_level': 'Entry level',
        'summary': 'Turn operational data into clear reports and dashboards for the logistics team.',
        'responsibilities': ['Clean and analyse delivery data each week.', 'Maintain dashboards used by operations managers.',
                             'Explain trends and recommendations to non-technical colleagues.'],
        'skills': skills, 'non_skill_requirements': conditions, 'requirements_source': 'pasted_jd', 'readiness': 'ready',
        'skill_mapping_version': 'sample-data-v1', 'generation_version': 'sample-data-v1',
        'generation': {'provider': 'sample', 'model': 'sample-data', 'prompt_version': 'sample-data-v1', 'schema_version': 'analysis-v1', 'generated_at': stamp}})


def save_sample_goal(store, owner):
    """Replace the owner's selected goal with the sample goal and return the store's current view."""
    payload, _ = store.persist_target(sample_goal(owner), 'sample', kind='new_target')
    store.state.update_one({'_id': owner}, {
        '$set': {'goal_id': ObjectId(payload['_id']), 'dependent_results_need_review': False},
        '$setOnInsert': {'receipts': []},
        '$unset': {'workspace': '', 'selected_review': '', 'cv_confirmation': '', 'active_discovery': '', 'incoming': ''},
        '$inc': {'version': 1}}, upsert=True)
    return store.current(owner)
