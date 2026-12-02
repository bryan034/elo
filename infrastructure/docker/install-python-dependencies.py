from pathlib import Path
from subprocess import run
from sys import argv, executable
from tomllib import loads


def main():
    shared, service = (
        loads(Path(path).read_text(encoding='utf-8'))['project']
        for path in argv[1:]
    )
    requirements = dict.fromkeys(shared['dependencies'] + service['dependencies'])
    del requirements[f"{shared['name']}=={shared['version']}"]
    run([executable, '-m', 'pip', 'install', '--disable-pip-version-check', *requirements], check=True)


if __name__ == '__main__':
    main()
