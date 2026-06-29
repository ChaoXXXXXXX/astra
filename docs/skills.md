# Skills

Skills are Markdown workflows stored in `.vibe/skills/<name>/SKILL.md`, `~/.vibe/skills/<name>/SKILL.md`, or enabled local plugins listed in `.vibe/plugins/<name>/plugin.json`.

Frontmatter:

```yaml
name: debug
description: Debug failing tests and runtime errors.
tools:
  - grep
  - read_file
  - apply_patch
permissionPreset: ask
```

Skills are matched by slash command, name, description, and task keywords.

Plugin skills are declared as relative paths in `plugin.json`:

```json
{
  "name": "example-plugin",
  "version": "0.1.0",
  "enabled": true,
  "skills": ["skills/debug/SKILL.md"]
}
```

Plugin skill paths must stay inside the plugin directory.
