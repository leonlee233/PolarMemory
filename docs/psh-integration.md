# Sync one skill across two devices

[PolarMemory](../README.md) · [简体中文](psh-integration.zh-CN.md) · [PSH reference](https://github.com/leonlee233/PolarSkillsHub/blob/main/docs/guide.md#selected-sync)

Start with the [local trial](../README.md#quick-start) on **A**. You’ll publish one reviewed skill, install it on **B**, then verify that a second instruction reaches B. Only A needs PolarMemory. No background service is required.

> [!WARNING]
> `save` **commits and pushes** by default. `track` authorizes **two-way** updates: PSH can upload local edits and replace an unchanged local copy with a remote update. For downloads only, skip `track`, `notifyPsh` and `watch`. Run `psh sync` and repeat the preview and install commands on B when needed.

## Before you begin

- Use test accounts without an existing PSH library. If you already use PSH, check `psh status` and switch to a fresh account. Don’t reinitialize your library or change its remote.
- Create **a separate, empty private Git repository**. Verify its visibility. Never use either public source repository. Replace `YOUR_ACCOUNT/private-skills.git` on both devices. Configure a Git commit identity and noninteractive read/write access without embedding tokens in the URL.
- Commands assume macOS/Linux, `~/.psh/library` and `~/.dsh`. On each device, DSH and the terminal must use the same account and paths. Desktop apps may not inherit shell variables.

## Build PSH

On each device, use Go 1.23+ and Git 2.30+. Keep the executable in place and continue in the same shell. Check for `notify PATH` in the help output; older builds may lack it.

```sh
git clone https://github.com/leonlee233/PolarSkillsHub.git
(cd PolarSkillsHub && go build -o psh ./cmd/psh)
export PATH="$PWD/PolarSkillsHub:$PATH"
psh version
psh notify --help
command -v psh
```

Note the absolute path printed on A for `pshCommand` later.

## 1. Publish from A

Review `~/.dsh/skills/polar-trial.md`. It needs `name: polar-trial` and a nonempty `description`. The first link requires a single user-level skill file with no attachments or device notes. Its contents must match the published snapshot.

<details>
<summary>No file from the local trial? Create a sample just for testing PSH.</summary>

This skips an existing file, directory or symlink. If one exists, inspect it before proceeding.

```sh
(
  set -euC
  dir="$HOME/.dsh/skills"
  mkdir -p "$dir"
  for path in "$dir/polar-trial" "$dir/polar-trial.md"; do
    if [ -e "$path" ] || [ -L "$path" ]; then echo "Review existing path: $path"; exit 0; fi
  done
  printf '%s\n' '---' 'name: polar-trial' 'description: Write a weekly project report' '---' 'Lead with results, then list risks.' > "$dir/polar-trial.md"
)
```

</details>

Run one command at a time. Check the paths and contents after each preview before proceeding.

```sh
psh init git@github.com:YOUR_ACCOUNT/private-skills.git
file="$HOME/.dsh/skills/polar-trial.md"
psh save "$file" --profile trial --dry-run
psh save "$file" --profile trial
psh track polar-trial --agent dsh --profile trial --dry-run
psh track polar-trial --agent dsh --profile trial
psh status
```

## 2. Install on B

Finish this step **before editing A again**. Inspect the published skill and both previews. `install` adds just the named skill, without reconciling an entire profile.

```sh
psh init git@github.com:YOUR_ACCOUNT/private-skills.git
psh show polar-trial
psh install polar-trial --agent dsh --dry-run
psh install polar-trial --agent dsh
psh track polar-trial --agent dsh --profile trial --dry-run
psh track polar-trial --agent dsh --profile trial
```

## 3. Change one line on A

In PolarMemory, set `pshCommand` to the trusted absolute path from the build step, without quotes or arguments. Enable `notifyPsh`, set `everyTurns` to `1` and open a new main chat:

> From now on, end weekly project reports with next steps. At the next memory check, update only `polar-trial`. For now, just acknowledge it.

After the check finishes, inspect the skill on A. Wait for the asynchronous notification, then check the link and the snapshot in A’s local library:

```sh
psh status
psh show polar-trial
```

## 4. Verify on B

`watch --once` immediately syncs **all linked skills in both directions**. It is not a preview. Run it only after reviewing any local changes.

```sh
psh watch --once
psh status
cat "$HOME/.dsh/skills/polar-trial/SKILL.md"
```

**Success:** B’s installed `SKILL.md` now mentions next steps as well as results and risks. A’s original remains `polar-trial.md`. `psh sync` alone only updates the library cache.

## Troubleshooting

- **A did not change.** A check is not a guaranteed write. To test just PSH, manually edit the sample on A, review it, run `psh notify "$file"` in the same shell and repeat step 4. This bypasses both the model and the plugin.
- **A changed but no update arrived.** Check the DSH logs, `pshCommand`, `psh status` and noninteractive Git access. Only successful local `write`, `edit` and `apply_patch` additions or updates during a completed check qualify. The plugin verifies that the file changed and its final content still matches before calling `psh notify PATH`. Failure does not undo your edit. Once the library is available, review the file and retry the notification manually.
- **Local candidate only.** An unlinked file stays local. Review it before deciding whether to publish and link it. A watcher won’t pick up unlinked candidates.
- **Both sides changed.** Preserve both copies. Review the differences and Git history before resolving the conflict. [PSH recovery and timing](https://github.com/leonlee233/PolarSkillsHub/blob/main/docs/guide.md#selected-sync)

## Keep syncing or stop

Restore `everyTurns` to `5`. For continuous sync, `psh watch` checks the remote on startup and every five minutes when idle. It samples local edits every 30 seconds and syncs early after two matching samples. Plugin notifications skip that wait on A; B still needs its next check.

To stop, turn off `notifyPsh`, stop any foreground watcher with Ctrl+C and, if you enabled the macOS login service, run `psh service stop`. **Run `psh untrack polar-trial` on each device** to revoke the link. This leaves the files and Git history intact.
