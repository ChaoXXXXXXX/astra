# Eval Runner

The eval runner consumes `coding-tasks.yaml`. Each task defines a repository path, mode, prompt, and verification command. A successful eval must produce a session trace, a diff or explicit no-op rationale, and verification output.

Run a batch:

```bash
node dist/index.js eval tests/evals/coding-tasks.yaml
```

Run a bounded smoke batch:

```bash
node dist/index.js eval tests/evals/coding-tasks.yaml --limit 1
```

Output includes `PASS` or `FAIL`, the eval id, verification command, and the session trace file under `.vibe/sessions`.
