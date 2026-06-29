# Hooks

Hooks are deterministic scripts that run around lifecycle events. They receive JSON on stdin and return a JSON decision.

Events include `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PrePatchApply`, `PostPatchApply`, `PostEdit`, `PreCommand`, `PostCommand`, `PreCompact`, `PostCompact`, and `MemoryProposal`.

Decisions: `allow`, `ask`, `deny`, `modify_input`, `append_context`.
