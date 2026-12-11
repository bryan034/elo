"""Owner-scoped projections of generated roadmap content."""
from datetime import timedelta

from elo_shared.plans import FREE_ROADMAP_DETAIL_WEEKS, account_type
from elo_shared.runtime import Problem

from app.planning.capacity import Capacity
from app.planning.tasks import ensure_tasks, project_assignments
from app.planning.weeks import accepted_spans, access_end, brief_day, day_of, starter_weeks
from app.schemas.roadmap import PlannerConfig

WEEK = timedelta(days=7)


class RoadmapVisibility:
    def __init__(self, state, outline, plan, now, *, free, access_end=None, history=False):
        self.free = free
        self.access_end = access_end
        self.weeks = (outline or {}).get('weeks') or []
        self.starters = set(starter_weeks(outline or {}))
        basis = outline or plan or {}
        self.capacity = Capacity(PlannerConfig.model_validate(basis.get('config') or {}), now)
        self.blocks = accepted_spans(state)
        accepted = [block for _, _, block in self.blocks]
        self.accepted_tasks = {
            ident for block in [*accepted, *state.get('week_history', [])]
            if block.get('status') == 'accepted' for ident in block.get('task_ids') or []
        }
        if history:
            task_ids = {task['id'] for task in (plan.get('editable_tasks') or plan.get('assignments') or [])}
            same_assessment = plan.get('assessment_id') == (state.get('active') or {}).get('assessment_id')
            self.blocks = [
                (low, high, block) for low, high, block in self.blocks
                if (outline and block.get('outline_id') == outline['id'])
                or bool(task_ids.intersection(block.get('task_ids') or []))
                or (not block.get('outline_id') and (not outline or same_assessment))
            ]
        elif outline and outline.get('status') == 'preview':
            self.blocks = []
        first = basis.get('first_planning_week')
        self.starter_dates = [
            (day_of(key), day_of(key) + WEEK) for key in self.starters
        ] if self.starters else (
            [(day_of(first), day_of(first) + FREE_ROADMAP_DETAIL_WEEKS * WEEK)] if first else []
        )
        self.week_keys = {str(week['week_start']) for week in self.weeks}
        self.locked_weeks = {key for key in self.week_keys if not self.week_visible(key)}
        self.visible_weeks = [week for week in self.weeks if str(week['week_start']) not in self.locked_weeks]

    def week_visible(self, key):
        if not self.free:
            return True
        key = str(key)
        if key in self.starters:
            return True
        day = day_of(key)
        middle = brief_day(day, self.capacity) if key in self.week_keys else day
        return (self.access_end is not None and middle < self.access_end) or (not self.weeks and self.date_visible(day)) or self.week_accepted(day)

    def week_accepted(self, day):
        middle = brief_day(day, self.capacity)
        return any(day.isoformat() == block.get('week_start') or low <= middle < high for low, high, block in self.blocks)

    def date_visible(self, value):
        if not self.free:
            return True
        day = day_of(value)
        return (self.access_end is not None and day < self.access_end
            or any(low <= day < high for low, high in self.starter_dates)
            or any(low <= day < high for low, high, _ in self.blocks))

    def days_visible(self, start, end):
        first, last = day_of(start), day_of(end)
        return (self.date_visible(first + timedelta(days=offset)) for offset in range((last - first).days + 1))

    def range_visible(self, start, end):
        return all(self.days_visible(start, end))

    def range_overlaps(self, start, end):
        return any(self.days_visible(start, end))

    def task_visible(self, task):
        if not self.free or task.get('origin') == 'user' or task['id'] in self.accepted_tasks:
            return True
        if (key := task.get('week_start')) and (key in self.starters or self.week_accepted(day_of(key))):
            return True
        original = (task.get('source_assignment') or {}).get('date')
        dates = [original] if original else [slot['date'] for slot in task.get('schedule') or []]
        if not dates and task.get('anytime_date'):
            dates = [task['anytime_date']]
        if dates:
            return all(self.date_visible(day) for day in dates)
        return bool(key and self.week_visible(key))

    def require_task(self, task):
        if not self.task_visible(task):
            raise Problem('This task was not found in your active roadmap.', 404, 'not_found')
        return task

    def week(self, row):
        if self.week_visible(row['week_start']):
            if row.get('previous'):
                return {**row, 'previous': self.week(row['previous'])}
            return row
        redacted = {**row, 'objective': '', 'expected_outcome': '', 'topic': None, 'focus': [], 'gap_ids': [],
            'items': [], 'planner_notes': None, 'revised_reason': None}
        if 'reason' in row:
            redacted.update(reason='', previous=None)
        return redacted

    def milestone(self, milestone):
        visible = self.range_overlaps(milestone['projected_start'], milestone['projected_end'])
        outcome = milestone['outcome']
        if not visible:
            outcome = {key: outcome[key] for key in ('demonstrated', 'note', 'recorded_at', 'source',
                'definition_review_required', 'membership_review_required') if key in outcome}
        return {**milestone, 'title': milestone['title'] if visible else '',
            'demonstrable_outcome': milestone['demonstrable_outcome'] if visible else '',
            'gap_ids': milestone['gap_ids'] if visible else [], 'outcome': outcome,
            'checkpoints': [checkpoint if self.date_visible(checkpoint['date']) else {
                key: value for key, value in {**checkpoint, 'title': ''}.items() if key in ('key', 'date', 'title', 'reached_at')}
                for checkpoint in milestone.get('checkpoints') or []]}

    def plan_details(self, saved, tasks):
        visible_items = [item for week in self.visible_weeks for item in week.get('items') or []]
        gaps = {gap for week in self.visible_weeks for gap in week.get('gap_ids') or []}
        refs = {ref for task in tasks if task.get('origin') != 'user' for ref in task.get('requirement_refs') or []}
        gaps.update(gap['id'] for gap in saved['gaps'] if gap.get('requirement_ref') in refs)
        milestones = [self.milestone(item) for item in saved['milestones']]
        gaps.update(gap for milestone in milestones for gap in milestone['gap_ids'])
        task_ids = {}
        for item in visible_items:
            task_ids.setdefault((item['plan_ref'], item['step_id']), set()).update(item.get('task_ids') or [])
        plans = []
        for plan in saved.get('closing_plans') or []:
            steps = []
            for step in plan['steps']:
                ids = task_ids.get((plan['ref'], step['id']), set())
                visible = [task for task in step['tasks'] if task['id'] in ids]
                if visible:
                    steps.append({**step, 'tasks': visible})
            if steps:
                plans.append({**plan, 'steps': steps})
        return {'milestones': milestones, 'gaps': [gap for gap in saved['gaps'] if gap['id'] in gaps], 'closing_plans': plans,
            'summary': '', 'deadline_outcome': {**saved['deadline_outcome'], 'summary': '', 'achievable_by_target': []},
            'beyond_deadline': [], 'exclusions': []}

    def has_locked_detail(self, saved):
        return self.free and (bool(self.locked_weeks) or any(
            not self.range_visible(milestone['projected_start'], milestone['projected_end']) for milestone in saved['milestones']
        ))

    def outline_view(self, saved):
        if not saved or not self.has_locked_detail(saved):
            return saved
        return {**saved, **self.plan_details(saved, []), 'weeks': [self.week(week) for week in saved.get('weeks') or []],
            'routine_rules': [rule for rule in saved.get('routine_rules') or [] if self.range_visible(rule['start_date'], rule['end_date'])],
            'partial_review': None, 'first_week_error': None}

    def plan_view(self, plan):
        if not plan:
            return plan
        tasks = ensure_tasks(plan)
        project_assignments(plan)
        if not self.free:
            return plan
        visible = [task for task in tasks if self.task_visible(task)]
        hidden = {task['id'] for task in tasks} - {task['id'] for task in visible}
        assignment_rows = [row for row in plan['assignments'] if row['task_id'] not in hidden]
        result = {**plan, 'editable_tasks': visible, 'assignments': assignment_rows,
            'revision_review': [item for item in plan.get('revision_review') or [] if item['task_id'] not in hidden]}
        if hidden or self.has_locked_detail(plan):
            result.update(self.plan_details(plan, visible))
        return result

    def week_record(self, record, visible_ids):
        if not self.free or not record:
            return record
        if record['status'] != 'accepted' and not self.preview_visible(record):
            return {**record, 'summary': '', 'target': None, 'tasks': [], 'unplaced': [], 'left_out': [],
                'carryover': [], 'objective_changes': []}
        return {**record, 'objective_changes': [self.week(change) for change in record.get('objective_changes') or []],
            'carryover': [entry for entry in record.get('carryover') or [] if entry['task_id'] in visible_ids or entry['task_id'] in self.accepted_tasks]}

    def preview_visible(self, record):
        return (not self.free or record['week_start'] in self.starters
            or self.range_visible(record['start_date'], day_of(record['end_exclusive']) - timedelta(days=1)))

    def legacy_plan(self, plan):
        if not self.free or not plan:
            return plan
        schedule = plan['schedule']
        start = schedule.get('start_date') or plan['preferences'].get('start_date')
        allocations = schedule['allocations']
        if not start:
            start = min((row['date'] for row in allocations if row.get('date')), default=None)
        end = day_of(start) + FREE_ROADMAP_DETAIL_WEEKS * WEEK if start else None
        visible = set()
        hidden = set()
        for row in allocations:
            day = day_of(row['date']) if row.get('date') else None
            destination = visible if day and ((end and day < end) or self.date_visible(day)) else hidden
            destination.add(row['task_id'])
        ids = visible - hidden
        tasks = [task for task in plan['tasks'] if task['id'] in ids or task.get('origin') == 'user']
        ids.update(task['id'] for task in tasks)
        return {**{key: plan[key] for key in ('id', 'assessment_id', 'assessment_hash', 'assessment', 'preferences')},
            'tasks': tasks, 'exclusions': [], 'schedule': {**schedule, 'issues': [], 'milestones': [],
                'remainders': {key: value for key, value in schedule.get('remainders', {}).items() if key in ids},
                'allocations': [row for row in allocations if row['task_id'] in ids]}}


def active_visibility(state, account, now):
    return RoadmapVisibility(state, state.get('outline_active'), state.get('active'), now,
        free=account_type(account) == 'free', access_end=access_end(account))


def history_visibility(state, plan, now, account):
    outlines = [*state.get('outline_history', []), state.get('outline_active')]
    outline = next((item for item in reversed(outlines) if item and
        all(item.get(key) == plan.get(key) for key in ('assessment_id', 'first_planning_week', 'summary')) and
        (item.get('accepted_at') or item.get('created_at') or '') <= (plan.get('updated_at') or plan.get('created_at') or '')), None)
    saved = {**state, 'week_blocks': [*state['week_blocks'], *state.get('week_history', [])]}
    return RoadmapVisibility(saved, outline, plan, now, free=True, access_end=access_end(account), history=True)
