from pathlib import Path
from subprocess import run
from sys import argv, executable
from tomllib import loads


def main():
    shared = loads(Path(argv[1]).read_text(encoding='utf-8'))
    pip = [executable, '-m', 'pip', '--disable-pip-version-check']
    if argv[2:] == ['--build-tools']:
        run([*pip, 'wheel', '--wheel-dir=/wheels', *shared['build-system']['requires']], check=True)
        return

    project = shared['project']
    requirements = dict.fromkeys(project['dependencies'])
    if len(argv) == 3:
        service = loads(Path(argv[2]).read_text(encoding='utf-8'))['project']
        requirements.update(dict.fromkeys(service['dependencies']))
        del requirements[f"{project['name']}=={project['version']}"]
    run([*pip, 'install', *requirements], check=True)


if __name__ == '__main__':
    main()
