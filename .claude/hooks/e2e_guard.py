#!/usr/bin/env python3
"""PreToolUse hook for the heavy-job rules (AGENTS.md, Verification): a heavy command takes the lock, a light one does
not, and the full e2e suite, the CI shards, repeat loops and the screen check at every size are not run here.

It only sees what an agent types into the shell: the husky/lint-staged git hooks and CI do not go through it.
"""
import json
import os
import re
import shlex
import sys

LOCK = '/tmp/srp-remake-heavy.lock'
# words that may stand before the command itself
WRAPPERS = {'npx', 'env', 'time', 'nice', 'nohup', 'command', 'exec',
            'if', 'then', 'else', 'elif', 'while', 'until', 'do', '!', '{'}
SHELLS = {'bash', 'sh', 'zsh'}
SHELL_COMMAND_OPTION = re.compile(r'^-[a-z]*c[a-z]*$')
SEPARATOR = re.compile(r'^[;&|()<>]+$')
ENV_ASSIGNMENT = re.compile(r'^\w+=')
FLOCK_VALUE_OPTION = re.compile(r'^(-[a-z]*[wE]|--(timeout|wait|conflict-exit-code))$')  # the value is the next word
HEREDOC = re.compile(r'(?<!<)<<(?!<)-?[ \t]*\\?([\'"]?)(\w+)\1')
LIGHT_SCRIPTS = {'lint', 'typecheck', 'format:check', 'validate:track', 'backend:test', 'backend:build'}
HEAVY_SCRIPTS = {'test:coverage', 'build', 'probe:cpu'}


class Refused(Exception):
    pass


def without_heredocs(command):
    """The command without the bodies of its heredocs: they are text, not commands."""
    lines, ends = [], []
    for line in command.split('\n'):
        if ends:
            if line.strip() == ends[0]:
                ends.pop(0)
        else:
            lines.append(line)
            ends = [m.group(2) for m in HEREDOC.finditer(line)]
    return '\n'.join(lines)


def segments(command):
    command = without_heredocs(command.replace('\\\n', ' '))
    lexer = shlex.shlex(command.replace('\n', ' ; '), posix=True, punctuation_chars=True)
    lexer.whitespace_split = True
    lexer.commenters = ''
    words = []
    for token in lexer:
        if SEPARATOR.match(token):
            if token[0] in '<>' and words and words[-1].isdigit():  # the 2 of `2>&1` is no argument
                words.pop()
            yield words
            words = []
        else:
            words.append(token)
    yield words


def playwright(args, env):
    if any('tools/screens' in a for a in args):
        return screen_check(env)
    if any(a.startswith(('--shard', '--repeat-each')) for a in args):
        raise Refused('The CI shards and repeat loops are not run on this PC: push, and GitHub runs the shards. '
                      'For a repeat run, ask the coordinator.')
    if not any('.spec' in a for a in args):
        raise Refused('The full e2e suite is not run on this PC. Name the spec the change touches: '
                      f'flock {LOCK} npx playwright test e2e/<name>.spec.ts')
    return 'heavy'


def screen_check(env):
    if env.get('FULL'):
        raise Refused('The screen check at every size (FULL=1) is not run on this PC. Push and start it on GitHub: '
                      'gh workflow run screens.yml --ref <branch>. '
                      f'Here, check one screen or size: SCREEN=<name> flock {LOCK} npm run check:screens')
    return 'heavy'


def measure(args):
    if '--full' in args:
        raise Refused('The full race run (measure --full) is not run on this PC. Push and start it on GitHub: '
                      'gh workflow run measure.yml -f after=<branch> -f full=true')
    return 'heavy'


def vitest(args):
    if '--coverage' not in args and any('.test' in a for a in args if not a.startswith('-')):
        return 'light'
    return 'heavy'


def npm(args, env, backend):
    words = []
    while args and len(words) < (2 if words[:1] in (['run'], ['run-script']) else 1):
        word, args = args[0], args[1:]
        if word in ('--prefix', '-C'):
            backend, args = os.path.basename(args[0].rstrip('/')) == 'backend' if args else backend, args[1:]
        elif word.startswith('--prefix='):
            backend = os.path.basename(word.split('=', 1)[1].rstrip('/')) == 'backend'
        elif not word.startswith('-'):
            words.append(word)
    if words[:1] in (['exec'], ['x']):
        return kind([a for a in args if a != '--'], env, backend)
    if words[:1] in (['test'], ['t']):
        script = 'test'
    elif len(words) == 2:
        script = words[1]
    else:
        return None
    if script in LIGHT_SCRIPTS or (backend and script in ('test', 'build')):
        return 'light'
    if script == 'test':
        return vitest(args)
    if script == 'test:e2e':
        return playwright(args, env)
    if script == 'check:screens':
        return screen_check(env)
    if script == 'measure':
        return measure(args)
    return 'heavy' if script in HEAVY_SCRIPTS else None


def kind(words, env, backend):
    """'light', 'heavy' or None (no opinion) for one command without its wrappers."""
    if not words or any(a in ('--list', '--help', '-h', '--version') for a in words):
        return None
    name, args = os.path.basename(words[0]), words[1:]
    if name == 'npm':
        return npm(args, env, backend)
    if name == 'vitest':
        return vitest(args)
    if name == 'vite':
        return 'heavy' if args[:1] == ['build'] else None
    if name == 'playwright':
        return playwright(args[1:], env) if args[:1] == ['test'] else None
    if name in ('eslint', 'prettier', 'tsc'):
        return 'light'
    if name in ('node', 'tsx'):
        if any(a.endswith('tools/measure.ts') for a in args):
            return measure(args)
        if any(a.endswith('tools/cpuProbe.mjs') for a in args):
            return 'heavy'
        if any(os.path.basename(a) == 'tsc' for a in args):
            return 'light'
    return None


def run(words, locked, env, backend):
    """The kinds of one segment; `env` is the variables set before it."""
    typed = []
    while words:
        if ENV_ASSIGNMENT.match(words[0]):
            typed.append(words[0])
            name, value = words[0].split('=', 1)
            env, words = {**env, name: value}, words[1:]
        elif words[0] in WRAPPERS:
            words = words[1:]
            while words and words[0].startswith('-'):
                words = words[1:]
        elif words[0] == 'timeout':  # its options, then the duration, then the command
            words = words[1:]
            while words and words[0].startswith('-'):
                words = words[2 if words[0] in ('-k', '-s', '--kill-after', '--signal') else 1:]
            words = words[1:]
        elif words[0] == 'flock':  # its options, then the lock file, then a command or -c "a command line"
            words = words[1:]
            while words and words[0].startswith('-'):
                words = words[2 if FLOCK_VALUE_OPTION.match(words[0]) else 1:]
            takes = not locked and words[:1] == [LOCK]
            words = words[1:]
            if words[:1] in (['-c'], ['--command']):
                kinds = judge(' '.join(words[1:2]), locked or takes, env, backend)
            else:
                kinds = run(words, locked or takes, env, backend)
            if takes and 'light' in kinds and 'heavy' not in kinds:
                raise Refused(f'This is light, it does not take the lock. Type it without `flock {LOCK}`: '
                              f'{shlex.join(typed + words)}')
            return kinds
        else:
            break
    if words and os.path.basename(words[0]) in SHELLS:
        for i, word in enumerate(words[1:-1], 1):
            if SHELL_COMMAND_OPTION.match(word):
                return judge(words[i + 1], locked, env, backend)
    found = kind(words, env, backend)
    if found == 'heavy' and not locked:
        command = shlex.join(words if words[0] in ('npm', 'node') or '/' in words[0] else ['npx', *words])
        raise Refused(f'This is heavy, it takes the lock. Type: {shlex.join(typed)}{" " if typed else ""}'
                      f'flock {LOCK} {command}')
    return {found} if found else set()


def judge(command, locked, env, backend):
    kinds = set()
    for words in segments(command):
        if words[:1] == ['cd']:
            backend = 'backend' in ''.join(words[1:2]).split('/')
        elif words[:1] == ['export']:
            env = {**env, **dict(w.split('=', 1) for w in words[1:] if ENV_ASSIGNMENT.match(w))}
        else:
            kinds |= run(words, locked, env, backend)
    return kinds


def check(command, cwd=''):
    try:
        judge(command, False, {}, 'backend' in cwd.split('/'))
    except Refused as refused:
        return str(refused)
    except ValueError:
        # shortcut: an unbalanced quote (an apostrophe in a comment, say) is let through rather than blocking.
        return None
    return None


def self_test():
    lock = f'flock {LOCK}'
    for command in (
        # the full suite, shards and repeat loops, locked or not
        'npx playwright test',
        'npm run test:e2e',
        f'{lock} npm run test:e2e -- --shard=1/2',
        f'{lock} npx playwright test --workers=2',
        f'{lock} npx playwright test e2e/',
        f'{lock} npx playwright test e2e/track.spec.ts --repeat-each=5',
        f'{lock} npm test && timeout 60 npx playwright test',
        '(cd e2e; playwright test)',
        f'{lock} npx playwright test',
        f'flock -w 60 {LOCK} npx playwright test',
        f'FOO=1 {lock} npm run test:e2e',
        f'{lock} -c "npx playwright test"',
        f"{lock} sh -c 'npm run build && npx playwright test'",
        "bash -lc 'npx playwright test'",
        # the full race run is for GitHub, locked or not
        f'{lock} npm run measure -- origin/main HEAD --full',
        'npm run measure -- --full',
        f'{lock} npx tsx tools/measure.ts origin/main HEAD --full',
        'node --import tsx tools/measure.ts --full',
        f"{lock} sh -c 'npm run measure -- --full'",
        # heavy without the lock
        'npm test',
        'npm run test',
        'npm test -- --reporter=dot',
        'npm test -- src/game',
        'npx vitest run',
        'npx vitest run src/a.test.ts --coverage',
        'npm run test:coverage',
        'npm run build',
        'npm run -s build',
        'npm --prefix /x/srp-remake run build',
        'npx vite build --mode test',
        'E2E_PORT=5540 npx playwright test e2e/track.spec.ts',
        'npm run test:e2e -- e2e/hud.spec.ts:12',
        'npm run check:screens',
        'npx playwright test -c tools/screens/playwright.config.ts',
        'npm run measure -- origin/main HEAD',
        'npx tsx tools/measure.ts',
        'npm run probe:cpu',
        'timeout -k 5 600 npm test',
        'npm run lint; npm test 2>&1 | tail',
        'if npm test; then echo ok; fi',
        "sh -c 'npm run lint && npm test'",
        'flock /tmp/other.lock npm test',
        'cd backend && npm test && cd .. && npm test',
        'cat <<EOF\ntext\nEOF\nnpm test',
        # light with the lock
        f'{lock} npm run lint',
        f'{lock} npm run typecheck',
        f'{lock} npm run format:check',
        f'{lock} npm run validate:track',
        f'{lock} npm run backend:test',
        f'{lock} npm run backend:build',
        f'{lock} npm --prefix backend test',
        f'{lock} npx vitest run src/game/race/race_engine.test.ts',
        f'{lock} npm test -- tools/measure.test.ts',
        f"{lock} sh -c 'npm run lint && npm run typecheck'",
        f'{lock} -c "npm run lint"',
        f'{lock} npx eslint src',
        # every size is for GitHub
        f'FULL=1 {lock} npm run check:screens',
        f'{lock} env FULL=1 npm run check:screens',
        f"export FULL=1; {lock} npm run check:screens",
        f"FULL=1 {lock} sh -c 'npm run check:screens'",
    ):
        assert check(command), command
    for command in (
        f'GITHUB_ACTIONS=true E2E_PORT=5540 {lock} npx playwright test e2e/track.spec.ts --workers=2',
        f'{lock} npm run test:e2e -- e2e/hud.spec.ts:12',
        'npx playwright test --list',
        'npx playwright install',
        f'{lock} npm test',
        f'flock -n {LOCK} npx playwright test e2e/track.spec.ts',
        f'{lock} npm run test:coverage',
        f'timeout 600 {lock} npm run build',
        f'SIZE=874x288 {lock} npm run check:screens',
        f'{lock} npx playwright test -c tools/screens/playwright.config.ts',
        f'{lock} npm run measure',
        f"{lock} sh -c 'npm run lint && npm run build'",
        f'{lock} -c "npm test && npm run backend:test"',
        'npm run lint && npm run typecheck && npm run format:check',
        'npm run backend:test',
        'npm --prefix backend test',
        'npm --prefix=backend run build',
        'cd /x/srp-remake/backend && npm test && npm run build',
        'npx vitest run src/game/race/race_engine.test.ts',
        'npm test -- src/main.test.ts',
        'npm run dev',
        'npm ci',
        'git commit -m "npx playwright test"',
        'git commit -m "first; npm test"',
        'grep -n "playwright test\\|npm run build" AGENTS.md',
        "echo don't",
        "cat > note.md <<'EOF'\nnpm test\nnpm run build\nEOF",
        'git commit -m "$(cat <<\'EOF\'\nRun it:\nnpm test\nEOF\n)"',
    ):
        assert not check(command), check(command)
    assert check('npm test 2>&1 | tail').endswith(f'{lock} npm test'), 'what to type instead'
    assert not check('npm test', '/x/srp-remake/backend')
    assert check('npm test', '/x/srp-remake')
    print('ok')


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        self_test()
        sys.exit(0)
    event = json.load(sys.stdin)
    reason = check(event.get('tool_input', {}).get('command', ''), event.get('cwd', ''))
    if reason:
        print(reason, file=sys.stderr)
        sys.exit(2)
