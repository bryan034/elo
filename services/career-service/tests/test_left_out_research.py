"""Research categories that still fail after retrying are left out of a finished run and listed."""
from types import SimpleNamespace
from app.schemas.opportunity import CATEGORIES
from app.workflows.setup_tasks import workspace_tasks
from app.workflows.unretrieved import research_sections

GOAL = SimpleNamespace(requirements_source='job_description', skills=[object()])


def finished(**statuses):
    categories = {key: {'status': 'completed', 'outcome': 'found'} for key in CATEGORIES}
    categories.update({key: {'status': status} for key, status in statuses.items()})
    return {'finished': True, 'categories': categories, 'activities': []}


def test_a_category_that_failed_outright_is_listed_by_name():
    job = finished(company_intelligence='failed')
    assert research_sections(job) == [{'title': 'Research not retrieved', 'items': ['Company culture']}]


def test_a_failed_category_with_missing_fields_lists_the_fields_not_the_category():
    job = finished()
    job['categories']['conversion_outcomes'] = {'status': 'failed', 'missing_fields': ['conversion_rate']}
    assert research_sections(job) == [{'title': 'Conversion rates', 'items': ['Return offer rate']}]


def test_a_ready_run_shows_a_left_out_category_as_finished():
    research = workspace_tasks(GOAL, {}, finished(company_intelligence='failed', career_progression='partial'), 'ready')[2]
    assert research.status == 'done'
    assert [(task.id, task.status, task.detail) for task in research.subtasks][-3:] == [
        ('career_progression', 'done', None), ('conversion_outcomes', 'done', None), ('company_intelligence', 'done', 'Left out')]


def test_a_failed_run_still_marks_its_failed_categories():
    research = workspace_tasks(GOAL, {}, finished(**{key: 'failed' for key in CATEGORIES}), 'research_failed')[2]
    assert research.status == 'failed' and all(task.status == 'failed' for task in research.subtasks)
