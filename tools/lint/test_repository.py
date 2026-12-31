import json
import posixpath
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote

import pytest

ROOT = Path(__file__).resolve().parents[2]
TEST_NAME = re.compile(r'\b(?:test_[\w-]+\.py|[\w-]+\.(?:spec|test)\.tsx?)\b')
LINK = re.compile(r'\]\(((?![a-zA-Z]+:)(?:[^()\s]|\([^()\s]*\))+)\)')


def test_career_baseline_stays_empty():
    assert json.loads((ROOT / 'tools/lint/baselines/career-service.json').read_bytes()) == []


def test_example_has_no_credential_defaults():
    template = (ROOT / 'infrastructure/docker/.env.example').read_text(encoding='utf-8')
    keys = re.findall(r'^([A-Z0-9_]+_(?:KEY|PASSWORD|SECRET|TOKEN|SERVICE_ACCOUNT_JSON))=(.*)$', template, re.MULTILINE)
    assert keys
    assert not [key for key, value in keys if value.strip()]


def heading_ids(text):
    seen = set()
    fenced = False
    for line in text.splitlines():
        if line.lstrip().startswith(('```', '~~~')):
            fenced = not fenced
        heading = re.match(r'^#{1,6}\s+(.+)', line)
        if not fenced and heading:
            slug = re.sub(r'[^\w -]', '', heading[1].lower().strip()).replace(' ', '-')
            anchor = slug
            index = 0
            while anchor in seen:
                index += 1
                anchor = f'{slug}-{index}'
            seen.add(anchor)
    return seen


def reference_errors(path, text, files, tests, headings):
    directory = posixpath.dirname(path)
    for line, body in enumerate(text.splitlines(), 1):
        for name in TEST_NAME.findall(body):
            if name not in tests:
                yield f'{path}:{line}: missing test {name}'
        for href in LINK.findall(body):
            address, _, fragment = href.partition('#')
            relative = unquote(address.partition('?')[0])
            if relative.startswith('/'):
                continue
            target = posixpath.normpath(posixpath.join(directory, relative)) if relative else path
            if target not in files:
                yield f'{path}:{line}: missing link target {target}'
            elif fragment and target in headings and unquote(fragment) not in headings[target]:
                yield f'{path}:{line}: missing heading {target}#{fragment}'


def test_documentation_points_to_current_files():
    paths = subprocess.check_output(
        ['git', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'], cwd=ROOT,
    ).decode().rstrip('\0').split('\0')
    files = {path for path in paths if (ROOT / path).is_file()}
    assert not [p for p in files if p.startswith('docs/development/') or p.endswith('.postman_collection.json')]
    targets = files | {parent.as_posix() for path in files for parent in Path(path).parents}
    tests = {posixpath.basename(path) for path in files if TEST_NAME.fullmatch(posixpath.basename(path))}
    docs = {path: (ROOT / path).read_text(encoding='utf-8') for path in sorted(files)
            if path.endswith('.md') and not path.startswith('outputs/')}
    headings = {path: heading_ids(text) for path, text in docs.items()}
    errors = [error for path, text in docs.items() for error in reference_errors(path, text, targets, tests, headings)]
    assert not errors, '\n'.join(errors)


@pytest.mark.parametrize('text', [
    '[Guide](../docs/renamed.md#setup)', 'Run `test_gone.py`',
    'The removed.spec.ts journey', '[View](../apps/(workspace)/page.tsx)',
])
def test_stale_references_are_detected(text):
    assert list(reference_errors('docs/testing.md', text, set(), set(), {}))


def test_references_match_real_headings_including_duplicate_titles():
    headings = {'docs/testing.md': {'start'}, 'docs/setup.md': heading_ids('# Quick start!\n## Quick start!\n```sh\n# example\n```')}
    text = '[A](https://example.test/api) [B](#start) [C](../docs/setup.md#quick-start-1)'
    assert not list(reference_errors('docs/testing.md', text, headings.keys(), set(), headings))
    bad = '[A](#gone) [B](setup.md#example)'
    assert len(list(reference_errors('docs/testing.md', bad, headings.keys(), set(), headings))) == 2
