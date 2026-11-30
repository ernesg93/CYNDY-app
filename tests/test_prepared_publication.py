import json
import os
import pathlib
import subprocess
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'publish_prepared_release.py'
SHA = 'a' * 40
FAKE = r'''#!/usr/bin/env python3
import json, os, pathlib, sys
name = pathlib.Path(sys.argv[0]).name
args = sys.argv[1:]
with open(os.environ['CALLS'], 'a') as f:
    f.write(json.dumps([name, *args]) + '\n')
scenario = os.environ.get('SCENARIO', '')
sha = 'a' * 40
version = '0.2.0'
if name == 'git':
    path = args[-1].split(':', 1)[1]
    if path == '.release-please-manifest.json': data = json.dumps({'app': '0.1.0' if scenario == 'manifest' else version})
    elif path == 'app/package.json': data = json.dumps({'version': '0.1.0' if scenario == 'package' else version})
    elif path == 'app/package-lock.json': data = json.dumps({'version': version, 'packages': {'': {'version': '0.1.0' if scenario == 'lock' else version}}})
    else: data = '# Changelog\n\n## [0.2.0] (2026-01-01)\n\n* A reviewed change\n\n## 0.1.0\n* Previous\n' if scenario != 'notes' else '# Changelog\n'
    print(data)
elif args[:2] == ['api', '--method']:
    if scenario == 'collision':
        print('Reference already exists (HTTP 422)', file=sys.stderr); sys.exit(1)
    print('{}')
elif args[:2] == ['pr', 'view']:
    checks = [{'name': name, 'status': 'COMPLETED', 'conclusion': 'SUCCESS'} for name in ('Unit, build and browser tests', 'CodeQL')]
    if scenario == 'checks': checks[-1]['conclusion'] = 'FAILURE'
    print(json.dumps({'headRefOid': 'b' * 40, 'statusCheckRollup': checks}))
elif args[:2] == ['release', 'create']:
    notes = sys.stdin.read()
    if '* Previous' in notes:
        print('previous version leaked into release notes', file=sys.stderr); sys.exit(1)
    if scenario == 'release-fails': print('creation failed', file=sys.stderr); sys.exit(1)
    pathlib.Path(os.environ['CALLS'] + '.created').touch()
    print('created')
elif args[0] == 'api':
    path = args[1]
    if path.endswith('/branches/release-preparation'): data = {'commit': {'sha': 'b' * 40 if scenario == 'branch' else sha}}
    elif '/pulls/' in path: data = {'merged': scenario != 'unmerged', 'base': {'ref': 'release-preparation'}, 'merge_commit_sha': sha, 'head': {'sha': 'b' * 40}, 'labels': [{'name': 'autorelease: pending'}] if scenario != 'label' else []}
    elif '/git/ref/tags/' in path: data = {'object': {'type': 'commit', 'sha': sha}}
    elif '/releases/tags/' in path:
        marker = pathlib.Path(os.environ['CALLS'] + '.created')
        if scenario == 'release-exists' or marker.exists(): data = {'tag_name': 'v0.2.0', 'draft': False}
        else: print('Not Found (HTTP 404)', file=sys.stderr); sys.exit(1)
    else: raise RuntimeError(path)
    print(json.dumps(data))
else: raise RuntimeError(str(args))
'''


class PublicationTests(unittest.TestCase):
    def run_case(self, scenario='', event='workflow_dispatch', ref='refs/heads/release-preparation'):
        with tempfile.TemporaryDirectory() as temp:
            temp = pathlib.Path(temp)
            for name in ('gh', 'git'):
                path = temp / name
                path.write_text(FAKE)
                path.chmod(0o755)
            calls = temp / 'calls'
            env = {**os.environ, 'PATH': f"{temp}:{os.environ['PATH']}", 'CALLS': str(calls), 'SCENARIO': scenario,
                   'GITHUB_EVENT_NAME': event, 'GITHUB_REF': ref, 'GITHUB_SHA': SHA,
                   'GITHUB_REPOSITORY': 'example/repository', 'GH_TOKEN': 'unused'}
            result = subprocess.run(['python3', str(SCRIPT), '--version', '0.2.0', '--commit', SHA, '--pr', '90'],
                                    cwd=temp, env=env, text=True, capture_output=True)
            commands = [json.loads(line) for line in calls.read_text().splitlines()] if calls.exists() else []
            return result, commands

    def test_workflow_confines_publication_and_preserves_proposals(self):
        workflow = (ROOT / '.github/workflows/release-please.yml').read_text()
        self.assertIn('options: [prepare, publish]', workflow)
        self.assertIn('default: prepare', workflow)
        self.assertIn("inputs.operation != 'publish'", workflow)
        self.assertIn("inputs.operation == 'publish'", workflow)
        self.assertIn("github.event_name == 'workflow_dispatch'", workflow)
        self.assertIn("vars.RELEASE_PUBLICATION_ENABLED == 'true'", workflow)
        self.assertIn('skip-github-release: true', workflow)
        self.assertIn('cancel-in-progress: false', workflow)
        self.assertIn('      actions: read', workflow)
        self.assertNotIn('pull_request_target:', workflow)

    def test_rejects_non_dispatch_without_side_effects(self):
        result, commands = self.run_case(event='push')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('manual dispatch', result.stderr)
        self.assertEqual(result.stdout, '')
        self.assertEqual(commands, [])

    def test_rejects_wrong_branch_without_side_effects(self):
        result, commands = self.run_case(ref='refs/heads/main')
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, '')
        self.assertEqual(commands, [])

    def test_rejects_invalid_candidate_without_writes(self):
        for scenario in ('branch', 'unmerged', 'label', 'manifest', 'package', 'lock', 'notes', 'checks', 'release-exists'):
            with self.subTest(scenario=scenario):
                result, commands = self.run_case(scenario)
                self.assertNotEqual(result.returncode, 0)
                self.assertEqual(result.stdout, '')
                self.assertFalse(any(c[:3] == ['gh', 'api', '--method'] or c[:3] == ['gh', 'release', 'create'] for c in commands))

    def test_existing_tag_never_triggers_release(self):
        result, commands = self.run_case('collision')
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse(any(c[:3] == ['gh', 'release', 'create'] for c in commands))

    def test_partial_release_failure_stops_without_retry(self):
        result, commands = self.run_case('release-fails')
        self.assertNotEqual(result.returncode, 0)
        self.assertIn('inspect manually', result.stderr)
        self.assertEqual(sum(c[:3] == ['gh', 'release', 'create'] for c in commands), 1)

    def test_valid_candidate_creates_tag_then_release_and_reads_back(self):
        result, commands = self.run_case()
        self.assertEqual(result.returncode, 0, result.stderr)
        mutations = [c for c in commands if c[:3] in (['gh', 'api', '--method'], ['gh', 'release', 'create'])]
        self.assertEqual(len(mutations), 2)
        self.assertEqual(mutations[0][:4], ['gh', 'api', '--method', 'POST'])
        self.assertIn('--verify-tag', mutations[1])
        self.assertIn('--latest=false', mutations[1])
        self.assertIn('Published v0.2.0', result.stdout)


if __name__ == '__main__':
    unittest.main()
