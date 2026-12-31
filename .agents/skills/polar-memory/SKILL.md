---
name: polar-memory
description: Explain or inspect PolarMemory local skill recall, opt-in memory checks, and PSH notifications in Codex or Claude Code.
---

Use this skill only when the user asks about PolarMemory or chooses to edit a memory. It is a discovery entry, not an automatic task or a memory-storage command.

- User-level skills are separate from the private PSH library. Local edits are not automatically uploaded. `notify` only handles selected writes; a fresh candidate must be reviewed.
- A local memory check may propose a new skill, minimally update an existing one, or decide to keep no change. It is not a replacement for completing the requested work. Never keep secrets, private addresses, identity details, or raw conversation logs.
- Share memory maintenance for DSH, Codex and Claude: the adapter triggers a check, the current agent decides what is reusable, and an explicitly configured PSH integration handles notifications. Ask the user which skills should be shared across devices.
- Check actual local files and settings before changing them. Do not silently enable a check, grant hook trust, start a watcher or publish on discovery alone.
- If `psh` is available, use its preview commands instead of publishing directly. Release installation and live inference are separate checks; do not claim a signed installer exists.
