# Project workflow

- Work on a new branch named `cz/<simple-name>`; never make changes directly on `main`.
- Keep each increment focused and tested before adding the next feature.
- When explicitly authorized to push, commit without GPG/SSH signing (`git -c commit.gpgsign=false commit`), then push the branch. Do not create a PR automatically.
- After pushing, include a PR title, casual copy-paste description, suggested label (e.g. `backend`), actual test results, and the GitHub PR creation link. Slang is fine where natural; distinguish mocked tests from live verification.
