# Skills, Hooks, Memory, And Subagents

These systems extend the core runtime without giving the model direct filesystem or shell access.

## Main Source Files

- `src/skills/SkillLoader.ts`
- `src/skills/SkillMatcher.ts`
- `src/skills/SkillInjector.ts`
- `src/hooks/HookRunner.ts`
- `src/memory/MemoryManager.ts`
- `src/agent/SubagentRunner.ts`

## Runtime Flow

Skills are loaded from project and user skill directories, matched against task and repository signals, then injected into context. Hooks can deny tool use, modify inputs, or append prompt context. Memory is loaded into context and can propose learned conventions from sessions. Subagents run in process with restricted tools.

## Current Boundary

The lightweight pass documents these mechanisms and ensures their events are readable in traces. It does not add a memory write CLI or a new multi-agent scheduler.
