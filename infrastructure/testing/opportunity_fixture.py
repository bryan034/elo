"""Opt-in Career application whose Opportunity Intelligence reads synthetic cited findings.

Only public research is replaced: no request leaves the container for it, and every
source is labelled synthetic on the reserved example domain.
"""
import os
import re

from app.clients.search_sources import CitedLine
from app.main import create_app

SOURCE_ROOT = 'https://synthetic-research.example/'


def job_details(user):
    """Company, role and skill names from the research question the engine sends."""
    fields = dict(re.findall(r'^(company|role|location): (.+)$', user, re.M))
    skills = re.findall(r'^S\d+ (.+) \(\d+\)$', user, re.M)
    return fields.get('company') or 'the employer', fields.get('role') or 'this role', fields.get('location') or 'Singapore', skills


def facts(company, role, location):
    """Synthetic (field, scope, origin, confidence, round, source, fact) rows covering every category."""
    c = company
    return [
        ('recruitment_stages', 'exact', 'candidate_reported', 'medium', '1 Online assessment', 'interviews', f'{c} starts with a **timed online assessment** of 60 to 90 minutes.'),
        ('recruitment_stages', 'exact', 'candidate_reported', 'medium', '2 Technical interview', 'interviews', f'{c} candidates then sit a **45-minute technical interview** with an engineer.'),
        ('recruitment_stages', 'exact', 'candidate_reported', 'medium', '3 Final interview', 'interviews', f'The {c} process ends with a **final interview** with the hiring manager.'),
        ('round_format', 'exact', 'candidate_reported', 'medium', '1 Online assessment', 'interviews', f'The {c} assessment has **two coding tasks** and a short multiple-choice section.'),
        ('round_format', 'exact', 'candidate_reported', 'medium', '2 Technical interview', 'forum', f'{c} technical rounds use a **shared editor** and ask candidates to talk through trade-offs.'),
        ('round_format', 'exact', 'candidate_reported', 'medium', '3 Final interview', 'forum', f'The {c} final round mixes **behavioural questions** with a discussion of past projects.'),
        ('interview_questions', 'exact', 'candidate_reported', 'medium', '2 Technical interview', 'interviews', f'{c} asked: "**Design a rate limiter** for a public API and explain its failure modes."'),
        ('interview_questions', 'exact', 'candidate_reported', 'medium', '3 Final interview', 'forum', f'{c} asked: "Tell me about a time you **disagreed with a teammate** and how it ended."'),
        ('interview_questions', 'related_role', 'candidate_reported', 'low', '1 Online assessment', 'forum', f'A similar role reported a **graph traversal** task in the {c} online assessment.'),
        ('difficulty', 'exact', 'candidate_reported', 'medium', '-', 'interviews', f'**Medium** difficulty: most {c} candidates rated the process 3 out of 5.'),
        ('application_timeline', 'exact', 'official', 'medium', '-', 'careers', f'{c} applications open in **August** and the process takes **four to six weeks**.'),
        ('preparation_topics', 'exact', 'candidate_reported', 'medium', '-', 'interviews', f'{c} interviews test **data structures** at the level of common interview problems.'),
        ('preparation_topics', 'exact', 'candidate_reported', 'medium', '-', 'forum', f'{c} expects you to **explain a past project** end to end, including what you would change.'),
        ('candidate_experience', 'exact', 'candidate_reported', 'medium', '-', 'forum', f'A {c} candidate described interviewers as **friendly** and said hints were offered when stuck.'),
        ('compensation', 'exact', 'candidate_reported', 'medium', '-', 'pay', f'{c} interns in {location} reported **SGD 2,800 per month** in 2026.'),
        ('compensation', 'exact', 'candidate_reported', 'low', '-', 'forum', f'Another {c} intern reported **SGD 3,200 per month** in 2026.'),
        ('benefits', 'exact', 'candidate_reported', 'medium', '-', 'pay', f'{c} interns receive **meal allowances** and access to the employee learning platform.'),
        ('projects', 'exact', 'candidate_reported', 'medium', '-', 'forum', f'{c} interns shipped a **production feature** with their team during the internship.'),
        ('mentorship', 'exact', 'candidate_reported', 'medium', '-', 'reviews', f'Each {c} intern has a **dedicated mentor** and weekly one-to-one check-ins.'),
        ('work_life_balance', 'exact', 'candidate_reported', 'medium', '-', 'reviews', f'{c} staff report **regular hours** with occasional late nights before releases.'),
        ('full_time_role', 'exact', 'official', 'medium', '-', 'careers', f'Strong {c} interns may receive a **graduate {role}** offer after the internship.'),
        ('career_path', 'exact', 'candidate_reported', 'medium', '-', 'reviews', f'At {c}, graduates typically reach **senior level in three to four years**.'),
        ('conversion_salary', 'exact', 'candidate_reported', 'low', '-', 'pay', f'{c} graduate hires reported **SGD 5,500 per month** (SGD 66,000 per year) in 2026.'),
        ('conversion_rate', 'exact', 'official', 'medium', '-', 'careers', f'{c} states that **about 60%** of its 2025 interns received return offers.'),
        ('historical_cohort', 'exact', 'official', 'medium', '-', 'careers', f'{c} took **40 interns** in {location} in its 2025 intake.'),
        ('company_culture', 'exact', 'candidate_reported', 'medium', '-', 'reviews', f'{c} employees describe a **collaborative culture** with open feedback.'),
        ('team_culture', 'exact', 'candidate_reported', 'medium', '-', 'reviews', f'The {c} team is **small and hands-on**, with interns joining design reviews.'),
        ('management', 'exact', 'candidate_reported', 'medium', '-', 'reviews', f'{c} managers are described as **approachable** and clear about expectations.'),
    ]


SOURCES = {
    'interviews': 'Synthetic interview reports',
    'forum': 'Synthetic candidate forum',
    'careers': 'Synthetic careers page',
    'pay': 'Synthetic pay reports',
    'reviews': 'Synthetic employee reviews',
}


class SyntheticPublicResearch:
    configured = True
    provider = 'openai'
    search_model = 'synthetic-opportunity-fixture'
    cache_policy = 'synthetic-opportunity-fixture-v1'

    async def cited_answer(self, system, user, *, country, timeout):
        company, role, location, skills = job_details(user)
        slug = re.sub(r'[^a-z0-9]+', '-', company.casefold()).strip('-') or 'employer'
        fields = set(re.findall(r'^([a-z_]+): ', system, re.M))
        lines = []
        for number, (field, scope, origin, confidence, stage, source, text) in enumerate(facts(company, role, location), 1):
            if field not in fields:
                continue
            lines.append(CitedLine(f'F{number} | {field} | {scope} | {origin} | {confidence} | {stage} | - | {text}',
                SOURCE_ROOT + slug + '/' + source, f'{SOURCES[source]}: {company}'))
        lines.extend(CitedLine(f'S{index} | {6 if index <= 2 else 5} | F12 | Reported interview tasks probe this skill at a working level.')
            for index, _ in enumerate(skills, 1))
        return lines

    async def collect_query(self, *args, **kwargs):
        return []

    async def aclose(self):
        return None


def create_app_for_research_fixture():
    if os.getenv('ELO_SYNTHETIC_TEST_FIXTURES') != '1' or os.getenv('APP_ENV') != 'development':
        raise RuntimeError('The synthetic research fixture requires an explicitly opted-in development stack.')
    return create_app(research_client=SyntheticPublicResearch())
