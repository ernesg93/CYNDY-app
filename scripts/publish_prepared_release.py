#!/usr/bin/env python3
"""Publish a reviewed, already-merged preparation release; fail closed on ambiguity."""
import argparse
import json
import os
import re
import subprocess
import sys


def run(*args):
    result = subprocess.run(args, text=True, capture_output=True)
    if result.returncode:
        raise RuntimeError(f'{args[0]} failed: {result.stderr.strip()}')
    return result.stdout


def api(path):
    return json.loads(run('gh', 'api', path))


def git_file(commit, path):
    return run('git', 'show', f'{commit}:{path}')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--version', required=True)
    parser.add_argument('--commit', required=True)
    parser.add_argument('--pr', required=True)
    args = parser.parse_args()
    if os.environ.get('GITHUB_EVENT_NAME') != 'workflow_dispatch':
        raise RuntimeError('publication requires a manual dispatch')
    if os.environ.get('GITHUB_REF') != 'refs/heads/release-preparation':
        raise RuntimeError('publication requires release-preparation')
    if not re.fullmatch(r'(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)', args.version):
        raise RuntimeError('invalid version')
    if not re.fullmatch(r'[0-9a-f]{40}', args.commit) or not re.fullmatch(r'[1-9]\d*', args.pr):
        raise RuntimeError('invalid commit or pull request')
    repo = os.environ.get('GITHUB_REPOSITORY', '')
    if not re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+', repo):
        raise RuntimeError('invalid repository')
    root = f'repos/{repo}'
    branch = api(f'{root}/branches/release-preparation')
    if branch['commit']['sha'] != args.commit or os.environ.get('GITHUB_SHA') != args.commit:
        raise RuntimeError('preparation branch or dispatch commit changed')
    pr = api(f'{root}/pulls/{args.pr}')
    if not pr['merged'] or pr['base']['ref'] != 'release-preparation' or pr['merge_commit_sha'] != args.commit:
        raise RuntimeError('pull request is not the specified merged preparation commit')
    status = json.loads(run('gh', 'pr', 'view', args.pr, '--repo', repo, '--json', 'headRefOid,statusCheckRollup'))
    if status['headRefOid'] != pr['head']['sha']:
        raise RuntimeError('pull request head changed')
    checks = status['statusCheckRollup']
    for required in ('Unit, build and browser tests', 'CodeQL'):
        matches = [check for check in checks if check.get('name') == required]
        if len(matches) != 1 or matches[0].get('status') != 'COMPLETED' or matches[0].get('conclusion') != 'SUCCESS':
            raise RuntimeError(f'required check not successful: {required}')
    labels = {item['name'] for item in pr['labels']}
    if 'autorelease: pending' not in labels:
        raise RuntimeError('merged release pull request is not pending')
    if json.loads(git_file(args.commit, '.release-please-manifest.json'))['app'] != args.version:
        raise RuntimeError('manifest version mismatch')
    if json.loads(git_file(args.commit, 'app/package.json'))['version'] != args.version:
        raise RuntimeError('package version mismatch')
    lock = json.loads(git_file(args.commit, 'app/package-lock.json'))
    if lock['version'] != args.version or lock['packages']['']['version'] != args.version:
        raise RuntimeError('lockfile version mismatch')
    changelog = git_file(args.commit, 'app/CHANGELOG.md')
    match = re.search(r'^## \[' + re.escape(args.version) + r'\][^\n]*\n(.*?)(?=^#{1,2} |\Z)', changelog, re.M | re.S)
    if not match or not match.group(1).strip():
        raise RuntimeError('version changelog not found or empty')
    # `gh release create` must never create a tag implicitly: create-ref is atomic
    # and --verify-tag stops on an absent tag. Treat every failure as terminal.
    tag = f'v{args.version}'
    existing = subprocess.run(['gh', 'api', f'{root}/releases/tags/{tag}'], text=True, capture_output=True)
    if existing.returncode == 0:
        raise RuntimeError('release already exists')
    if 'HTTP 404' not in existing.stderr:
        raise RuntimeError('could not determine whether release already exists')
    if api(f'{root}/branches/release-preparation')['commit']['sha'] != args.commit:
        raise RuntimeError('preparation branch changed during validation')
    run('gh', 'api', '--method', 'POST', f'{root}/git/refs', '-f', f'ref=refs/tags/{tag}', '-f', f'sha={args.commit}')
    ref = api(f'{root}/git/ref/tags/{tag}')
    if ref['object']['type'] != 'commit' or ref['object']['sha'] != args.commit or api(f'{root}/branches/release-preparation')['commit']['sha'] != args.commit:
        raise RuntimeError('tag created but target changed; inspect manually, do not retry automatically')
    try:
        subprocess.run(['gh', 'release', 'create', tag, '--repo', repo, '--verify-tag', '--latest=false', '--title', tag, '--notes-file', '-'], input=match.group(1).strip() + '\n', text=True, check=True)
    except subprocess.CalledProcessError as exc:
        raise RuntimeError('tag created but release failed; inspect manually, do not retry automatically') from exc
    ref = api(f'{root}/git/ref/tags/{tag}')
    release = api(f'{root}/releases/tags/{tag}')
    if ref['object']['type'] != 'commit' or ref['object']['sha'] != args.commit or release['tag_name'] != tag or release['draft']:
        raise RuntimeError('release readback mismatch; inspect manually')
    print(f'Published {tag} at {args.commit}; verify Release Please label before the next proposal.')


if __name__ == '__main__':
    try:
        main()
    except (RuntimeError, KeyError, ValueError, json.JSONDecodeError) as error:
        print(f'Publication stopped: {error}', file=sys.stderr)
        sys.exit(1)
