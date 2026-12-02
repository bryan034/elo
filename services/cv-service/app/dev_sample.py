"""Development-only sample CV: a small DOCX and canned extraction answers that only apply to that document."""
import time
from io import BytesIO
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo
from xml.sax.saxutils import escape

SAMPLE_FILE_NAME = 'elo-sample-cv.docx'
PAUSE_SECONDS = 4
SAMPLE_HEADER = 'Alex Tan - elo sample CV'
EDUCATION = 'Education: National University of Singapore, Bachelor of Science in Business Analytics, 2021 to 2025.'
INTERNSHIP = ('Experience: Operations Analyst Intern, Sample Freight Pte Ltd, May 2024 to August 2024. '
              'I wrote Python scripts to clean daily shipment data and built Excel reports for the operations team.')
PROJECT = 'Project: Hawker Centre Footfall Dashboard, 2024. I designed SQL queries over public footfall data and presented weekly trends to my course mates.'
SKILLS = 'Skills: Python, SQL, Excel, Git.'
PARAGRAPHS = (SAMPLE_HEADER, EDUCATION, INTERNSHIP, PROJECT, SKILLS)


def sample_docx():
    body = ''.join('<w:p><w:r><w:t>' + escape(text) + '</w:t></w:r></w:p>' for text in PARAGRAPHS)
    document = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' + body + '</w:body></w:document>'
    types = ('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/word/document.xml" '
             'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    output = BytesIO()
    with ZipFile(output, 'w') as archive:
        for path, content in (('[Content_Types].xml', types), ('word/document.xml', document)):
            archive.writestr(ZipInfo(path, date_time=(2026, 1, 1, 0, 0, 0)), content, compress_type=ZIP_DEFLATED)
    return output.getvalue()


def is_sample(blocks):
    return bool(blocks) and blocks[0].get('text') == SAMPLE_HEADER


def _fact(block, quote, field, skill=None):
    return {'field': field, 'skill_name': skill, 'attribution': 'personal', 'status': 'supported', 'value': quote,
            'evidence': [{'source_id': block, 'quote': quote}]}


def _level(block, quote, skill, level):
    return {'skill_name': skill, 'level': level, 'rationale': 'The CV describes doing this work personally.',
            'evidence': [{'source_id': block, 'quote': quote}]}


def sample_extraction(blocks):
    ids = {block['text']: block['id'] for block in blocks}
    education, internship, project, skills = (ids[text] for text in (EDUCATION, INTERNSHIP, PROJECT, SKILLS))
    python_quote, excel_quote = 'I wrote Python scripts to clean daily shipment data', 'built Excel reports for the operations team'
    sql_quote = 'I designed SQL queries over public footfall data'
    items = [
        {'kind': 'education', 'title': 'Bachelor of Science in Business Analytics, National University of Singapore',
         'description': 'Business Analytics degree at the National University of Singapore.', 'explicit': True,
         'start_date': '2021', 'end_date': '2025', 'evidence': [{'block_id': education, 'excerpt': EDUCATION}]},
        {'kind': 'experience', 'title': 'Operations Analyst Intern, Sample Freight Pte Ltd',
         'description': 'Wrote Python scripts to clean shipment data and built Excel reports for the operations team.', 'explicit': True,
         'skill_names': ['Python', 'Excel'], 'start_date': '2024-05', 'end_date': '2024-08',
         'evidence': [{'block_id': internship, 'excerpt': INTERNSHIP}],
         'review_evidence': [_fact(internship, python_quote, 'personal_contribution'), _fact(internship, python_quote, 'skill_use', 'Python'),
                             _fact(internship, excel_quote, 'skill_use', 'Excel')],
         'skill_levels': [_level(internship, python_quote, 'Python', 4), _level(internship, excel_quote, 'Excel', 4)]},
        {'kind': 'project', 'title': 'Hawker Centre Footfall Dashboard',
         'description': 'Designed SQL queries over public footfall data and presented weekly trends.', 'explicit': True,
         'skill_names': ['SQL'], 'start_date': '2024', 'evidence': [{'block_id': project, 'excerpt': PROJECT}],
         'review_evidence': [_fact(project, sql_quote, 'personal_contribution'), _fact(project, sql_quote, 'skill_use', 'SQL')],
         'skill_levels': [_level(project, sql_quote, 'SQL', 4)]},
    ]
    items += [{'kind': 'skill', 'title': name, 'description': 'Listed technical skill.', 'explicit': True,
               'evidence': [{'block_id': skills, 'excerpt': name}]} for name in ('Python', 'SQL', 'Excel', 'Git')]
    return {'items': items, 'other_information': []}


class SampleExtractor:
    """Answers for the sample CV after a short pause instead of a provider call; every other document reaches the wrapped extractor."""

    def __init__(self, extractor):
        self.extractor = extractor

    @property
    def configured(self):
        return self.extractor.configured

    def extract(self, blocks, **options):
        if is_sample(blocks):
            time.sleep(PAUSE_SECONDS)
            return sample_extraction(blocks), {'provider': 'sample', 'model': 'sample-data', 'prompt_version': 'sample-data-v1', 'schema_version': 'sample'}
        return self.extractor.extract(blocks, **options)

    def repair(self, blocks, candidate, feedback, **options):
        if is_sample(blocks):
            return self.extract(blocks)
        return self.extractor.repair(blocks, candidate, feedback, **options)

    def verify_evidence(self, blocks, refs, **options):
        if is_sample(blocks):
            return frozenset((ref['block_id'], ref['excerpt']) for ref in refs)
        return self.extractor.verify_evidence(blocks, refs, **options)

    def __getattr__(self, name):
        return getattr(self.extractor, name)
