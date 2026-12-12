"""Security boundaries that must remain explicit in the privileged workflow."""
from pathlib import Path
import unittest
import yaml

ROOT = Path(__file__).resolve().parents[3]


class ReleaseWorkflowContract(unittest.TestCase):
    def test_main_only_opt_in_non_cancelling_environment_and_read_only_github_token(self):
        workflow = yaml.load((ROOT / '.github/workflows/release.yml').read_text(), Loader=yaml.BaseLoader)
        self.assertEqual(workflow['permissions'], {'contents': 'read', 'actions': 'read'})
        self.assertEqual(workflow['concurrency']['cancel-in-progress'], 'false')
        job = workflow['jobs']['release']
        self.assertEqual(job['environment']['name'], 'rahti-production')
        self.assertIn("vars.RIO_RELEASE_ENABLED == 'true'", job['if'])
        self.assertIn("workflow_run.event == 'push'", job['if'])
        self.assertIn("workflow_run.conclusion == 'success'", job['if'])
        self.assertIn("workflow_run.head_repository.full_name == github.repository", job['if'])
        self.assertIn("github.ref == 'refs/heads/main'", job['if'])
        self.assertNotIn('RAHTI_RELEASE_TOKEN', job['env'])
        steps = job['steps']
        secret_steps = [step['name'] for step in steps if 'RAHTI_RELEASE_TOKEN' in step.get('env', {})]
        self.assertEqual(len(secret_steps), 3)
        artifact = next(step for step in steps if step.get('name') == 'Exercise the exact candidate images before promotion')
        self.assertNotIn('env', artifact)
        deploy = next(step for step in steps if step.get('name', '').startswith('Guarded image-only'))
        self.assertIn("env.RELEASE_MODE == 'deploy'", deploy['if'])
        self.assertIn("vars.RIO_RELEASE_MODE || 'verify'", job['env']['RELEASE_MODE'])
        self.assertTrue(any(step.get('if') == 'always()' for step in steps))


if __name__ == '__main__':
    unittest.main()
