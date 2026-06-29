---
name: debug
description: Debug failing tests, runtime errors, stack traces, and broken behavior.
tools:
  - repo_tree
  - grep
  - read_file
  - apply_patch
  - run_tests
  - git_diff
permissionPreset: ask
---

# Debug Skill

1. Reproduce or inspect the failure.
2. Locate the smallest relevant code path.
3. Read source and tests before editing.
4. Make the smallest patch.
5. Run the most relevant test.
6. Summarize root cause and verification.
