# Integrations for AI coding agents

These files ship with the npm package, under `node_modules/prisma-safe-migrate/integrations/`.

## Claude Code

**Skill.** Copy the skill into your project:

```bash
mkdir -p .claude/skills
cp -R node_modules/prisma-safe-migrate/integrations/claude-code/skills/prisma-safe-migrate .claude/skills/
```

**Hook.** Blocks `prisma migrate dev`, `prisma migrate reset`, `prisma db push` and the data-loss flags before they run, and points Claude to prisma-safe-migrate. Add to `.claude/settings.json`:

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node node_modules/prisma-safe-migrate/integrations/claude-code/hooks/block-prisma-migrate.mjs"
          }
        ]
      }
    ]
  }
}
```

## Cursor

Copy the rule into your project:

```bash
mkdir -p .cursor/rules
cp node_modules/prisma-safe-migrate/integrations/cursor/prisma-safe-migrate.mdc .cursor/rules/
```

## Any agent (AGENTS.md, CLAUDE.md…)

See the snippet in the main [README](../README.md#using-it-with-ai-agents).
