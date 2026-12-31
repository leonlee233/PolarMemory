<p align="center"><img src="docs/banner.svg" width="100%" alt="PolarMemory"></p>
<a id="english"></a>
<h1 align="center">PolarMemory</h1>
<p align="center"><strong>Turn a preference you keep repeating into a Markdown skill you can edit.</strong></p>
<p align="center">
  <a href="package.json"><img alt="Alpha" src="https://img.shields.io/badge/status-alpha-5269ba"></a>
  <a href="package.json"><img alt="DeepSeek Harness targets: 0.3.0-rc.5 and 0.4.0-rc.2" src="https://img.shields.io/badge/DSH-0.3.0--rc.5%20%7C%200.4.0--rc.2-236592"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-238576"></a>
</p>
<p align="center"><a href="README.zh-CN.md">简体中文</a> · <a href="#quick-start">Quick start</a> · <a href="#settings">Settings</a> · <a href="#privacy">Privacy</a> · <a href="docs/psh-integration.md">Two-device guide</a> · <a href="#development">Development</a></p>

PolarMemory is a **DeepSeek Harness (DSH) Host plugin**. It periodically asks your agent what’s worth keeping. The agent can create a local skill, update an existing one, or skip the edit if there’s nothing new. No separate service or private Git repository is required.

Suppose you tell DSH how you like weekly reports. Here’s what a later session could discover in `~/.dsh/skills/polar-trial.md`:

```markdown
---
name: polar-trial
description: Use when drafting the weekly project report.
---
Lead with results, then list risks.
```

If you later ask for next steps, the agent can add one line to the same file. You can review and edit it directly. Whether a future session uses it depends on the task and the agent.

> [!IMPORTANT]
> Checks use additional model calls and save recent conversation text, **even when no skill changes**. Local storage does not imply offline inference. [See what’s stored](#privacy) before enabling the plugin.

<a id="先试本机记忆"></a>

## Quick start

This alpha installs from a local checkout. Targets: **DSH `0.3.0-rc.5` and `0.4.0-rc.2`**. Use Git, Node.js 22+ and npm. The check prompt and settings descriptions are currently in Chinese. [中文安装步骤](README.zh-CN.md#快速开始)

```sh
git clone https://github.com/leonlee233/PolarMemory.git
cd PolarMemory
npm ci --ignore-scripts
pwd
```

1. **Enable the plugin.** Keep the checkout in place. In DSH, disable the legacy `memory-sediment` plugin if present. Under **Plugins → Add plugin**, enter the absolute directory printed by `pwd`. Confirm PolarMemory is enabled and restart if prompted.
2. **Try one check.** Make sure neither `polar-trial.md` nor `polar-trial/` exists in your DSH skills directory. Set `everyTurns` to `1`, leave `notifyPsh` off and start a new main chat. Send:

   > For my weekly project reports, always put results before risks. At the next memory check, save this preference as `polar-trial`. For now, just acknowledge it.

3. **Inspect the result.** The **PolarMemory · 记忆检查开始** notice means a check started. Once it finishes, look for the file shown above. The agent may instead update a related skill or decide not to write. Restore `everyTurns` to `5`.

## Settings

By default, **5 completed turns or 20 tool calls** trigger a check at the end of a completed turn. Counting restarts after the check ends. The check itself and delegated sessions don’t count toward the next check in the main chat.

| Setting | Default | Behavior |
| --- | --- | --- |
| `everyTurns` | `5` | Check after this many completed turns (`1–100`). |
| `toolCallThreshold` | `20` | Also check after this many tool calls (`0–10000`). Set `0` for turns only. |
| `notifyPsh` | `false` | Notify PolarSkillsHub about eligible skill edits after a successful check. |
| `pshCommand` | `psh` | Trusted executable. Prefer an absolute path without quotes or arguments. |

An absolute `pshCommand` is used as given. For a bare name, discovery checks only user-managed bin directories, `/usr/local/bin`, `/opt/homebrew/bin`, `/opt/local/bin`, `PSH_TRUSTED_DIRS`, and finally native package locations (`/usr/bin` on Linux and macOS, `PolarSkillsHub` under `ProgramW6432` or `ProgramFiles` on Windows). It never searches `PATH` or the current project. Package locations are last so installing another copy does not silently change an existing resolution; use an absolute path when several copies exist.

## Privacy

Paths are relative to `$DSH_HOME`, which defaults to `~/.dsh`.

| File | What it contains | Who can use it |
| --- | --- | --- |
| `polar-memory/<sessionId>.md` | Recent user and assistant text, up to about 24,000 characters. Each check replaces that session’s excerpt. | The agent can read it for context. Its contents may reach your configured model provider. |
| `skills/<name>.md` or `skills/<name>/SKILL.md` | Reusable instructions for one topic. | Other DSH sessions for this user can discover the skill across projects. |

The prompt asks the agent to omit secrets. **It does not redact the excerpt.** Disable the plugin before sensitive work if you don’t want a local copy. Disabling it leaves existing excerpts and skills in place.

## Experimental Codex and Claude hooks

The adapters share the DSH judgment prompt and can request a memory pass when observed turn or tool thresholds are reached. Number of tool events is not a guarantee of the underlying operation’s success. Hook-only checks read the conversation already visible to the current session and do not export another transcript copy. Their local state contains bounded counters, hashed session scope and the active turn identifier, not conversation text or skill content. It uses the user’s local data directory independently of plug-in cache location.

**This integration is not yet a verified end-to-end memory writer or PSH notifier.** The actual host must continue the requested pass, respect permissions, and finish normally; synthetic Stop inputs, native plugin parsing, and real model checks are different evidence. In particular, the hook adapter does not infer edited skill paths from patch text, shell commands, external writers or conversation diffs, and does not automatically notify PSH. Explicit review and saving remain necessary. See the [roadmap](docs/roadmap.md), [hook setup and limits](docs/install-hooks.md), and [existing verified DSH setup](docs/psh-integration.md).

Experimental behavior: repeated or unrelated Stop events are not turned into extra memory passes. A re-entered same-turn Stop can clear a pending window. A new prompt arriving while that window is unresolved is not allowed to open a second overlapping count; after the host ends it, a later prompt starts a new window. Invalid state fails without resetting counters or overwriting the state. Concurrent invocations wait briefly for a local lock, then refuse if ownership cannot be established. Clients can cap continued Stop hooks, so a blocked check may be cut off. Do not install an experimental hook in a real profile before reviewing its trust and test results.

## Optional sync with PolarSkillsHub

[PolarSkillsHub (PSH)](https://github.com/leonlee233/PolarSkillsHub) can sync selected skills through **your own private Git repository**. PolarMemory passes the changed skill’s path to `psh notify`, not the conversation excerpt.

- **Unlinked:** PSH records a local candidate. Nothing is published by the notification.
- **Linked:** An edit may be pushed immediately. Linking also lets PSH refresh the local file from the remote. Turning off notifications does not stop an independent watcher or revoke a link.

<a id="两台设备试用"></a>

[Try it on two devices →](docs/psh-integration.md) · [中文操作指南](docs/psh-integration.zh-CN.md)

## Troubleshooting

| Symptom | First check |
| --- | --- |
| No notice | Check that the plugin is enabled in the active profile and a main chat has completed a turn since reaching a threshold. |
| Notice, but no new skill | Look for an edit to an existing skill and check DSH tool permissions. A check need not write anything. |
| Skill changed, but the other device is stale | Check `psh status` on both devices. `psh sync` refreshes the cache only. [Diagnose a missed update](docs/psh-integration.md#troubleshooting). |
| macOS reports an invalid locale such as `._en.json` | Use a checkout on APFS. AppleDouble files on exFAT can be mistaken for locales. |

## Development

From the checkout above, run `npm test`. Tests simulate DSH events, not model responses or the desktop UI. The real CLI test is skipped unless `PSH_TEST_BIN` is set.

To include it, [build PSH](docs/psh-integration.md#build-psh) and run the following from the PolarMemory checkout in the same shell:

```sh
export PSH_TEST_BIN="$(command -v psh)"
npm test
npm run benchmark -- 10
```

The benchmark uses two temporary homes and a local Git remote. It excludes inference, network latency and watcher polling time.

The default test dependencies are DSH `0.3.0-rc.5`. To verify the plugin's behavior tests against an installed DSH 0.4 runtime, make a temporary copy containing the checkout's production files plus `test/` and `scripts/` (do not copy `node_modules`), then run from that directory:

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/test-installed-dsh.mjs "$PWD"
```

The script requires `DSH_INSTALL_DIR`, validates the installed DSH 0.4 SDK and Schemastery `3.21.0`, duplicates that SDK into a private temporary plugin and runs the plugin behavior tests without a profile or model. It retains the test output for inspection. This is not a live DSH application or hook execution test.

For a bug report, [open an issue](https://github.com/leonlee233/PolarMemory/issues) with your DSH version, OS and a minimal synthetic example. Omit real excerpts, private skills and credentials. For a behavior change, include a regression test in your pull request.

[MIT license](LICENSE) · [Plugin source](index.js) · [Bundle configuration](cordis.patch.yml)
