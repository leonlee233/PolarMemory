# Cross-harness memory roadmap

[English README](../README.md) · [中文 README](../README.zh-CN.md)

This is an implementation checklist, not a claim of production availability. **DSH remains the verified host. Codex and Claude hook integration is under development unless a test or platform is explicitly named below.**

## P0 — PolarMemory for Codex (and shared policy)

- [x] Share memory judgment, prompt and thresholds without breaking the DSH plugin. Its optional PSH behavior stays in the verified DSH path.
- [x] Code wrapper dispatches explicit Codex/Claude hook events and emits a memory-check decision at due `Stop`; recognize the same-turn echoed Stop for pending cleanup. Codex's repeated Stop-block limit is finite; timeout or rejection is not proof the check completed.
- [x] Track observed user prompts and tool events independently by host, session and working directory. Tool event counts do not certify underlying work succeeded. Hook state does not export conversation transcripts or inspect referenced transcripts.
- [x] Exercise synthetic repeated sessions, malformed continuation markers and independent same-session prompts through the real Node entry. SessionStart/SessionEnd do not clear counts; an unmatched Stop closes a pending window without blocking. This is a temporary conservative policy, not confirmed parity with every host's recovery behavior.
- [ ] Complete native real-model validation of turn retention, delays, interrupts, unrelated concurrent stops, tool failures and the host's continuation contract. Synthetic tests are not proof a host follows the decision.
- [x] Validate local state, bound serialized counts and preserve counters when invalid or busy; the lock guards our own changes, not an OS-wide transaction. In-progress and interrupted checks need real host validation beyond mock-event tests.
- [x] Optional PSH notification in the hook adapters (`"notifyPsh": true` in `~/.local/share/polar-memory/config.json`, default off). The adapter hashes every single-file skill under the host's skills directory when a pass starts and again when the client confirms it ended; each file whose content changed is handed to `psh notify` once with its hash pinned. A real Codex 0.180.0 session reported every tool call as `exec_command`, so tool-reported write paths cannot be the evidence; the files are. Unconfirmed passes are never notified. The same run showed hook processes do not inherit the client's environment, so settings come from that file rather than environment variables.
- [x] Real Codex 0.180.0 host run on AMD with the user's DeepSeek provider: the four hooks were trusted and dispatched, the fifth completed turn was blocked with the memory check, the model wrote one new skill, and the echoed Stop closed the window. The notification leg with a real `psh` library, and the Claude host, are still unverified; notification stays opt-in.
- [ ] Test a complete, explicit model-assisted save, minimal existing-skill edit and no-new-information pass on the target Codex version. This requires additional model usage, permission and a disposable approved profile.
- [x] Isolated DSH regression tests and synthetic hook-state tests run without an account. On DSH `0.4.0-rc.2`, an isolated copy using the installed SDK (`dsh-llm 0.4.0-rc.2` and `schemastery 3.21.0`) passes 17 plugin behavior tests and skips the opt-in external PSH adapter case. Plugin packaging is tested separately. This does not prove DSH hook execution or successful cross-harness PSH notification.
- [ ] Confirm optional PSH integration from the Codex host on AMD Linux 0.180.0. Native hook execution and the continuing check are confirmed there; that host has no PSH library and no GitHub credentials, so the notification could not be exercised against the private library.
- [x] Test local Claude 2.1.351 plugin syntax, isolated catalog installation and update mechanics. AMD's installed Claude 2.1.357 crashes on `--version` (including isolated homes), so native startup, event delivery and memory checks remain blocked there.
- [ ] Validate hook recovery after interruption or application restart. Real Codex payloads were observed (`exec_command` with `cmd`, `workdir`), but a Stop re-entry is still the only signal that a pass ended. Never copy raw transcripts; direct the model to the already-visible current conversation or a user-approved local excerpt when needed.

## P1 — Cross-device, remembered experience

- [x] Implement Linux source preview of systemd user-service control (`start`, `stop`, `status`), preserving macOS service behavior. Go regression, safe-dry-run and unit/state parsing checks pass. The AMD tool `systemd-analyze` found invalid `$` quoting in an earlier generated unit. PSH now follows systemd's literal `$`/`%` rules, refuses unsafe executable-path characters, and passes the native verifier for spaces, backslashes, and quoting of library paths (see its Linux unit test).
- [ ] Confirm real user-manager enrollment, restart-based recovery and executable move/stop lifecycle on a clean Linux machine. The preview alone is not proof of a running service; AMD login persistence additionally requires a deliberate linger decision.
- [x] Portable Linux x86-64 PSH completed real Codex discovery and macOS → Linux → macOS two-way skill round trip in isolated homes. A second synthetic cross-harness conflict test observed PSH refusing overwrite with both edits intact. These are separate from memory-plugin Hooks.
- [ ] Exercise Linux login watchers and two-way **memory writes** end to end with safe, disposable local Git repositories; preserve independent edits and conflicts without silent overwrite.
- [ ] Review the AMD private-library connection and choose the shared skills. Connect and enable automatic tracking only after explicit consent. Do not infer consent from a completed software test.
- [ ] Verify a DSH-created update becomes discoverable by Codex, and the reverse, using an explicitly configured cross-harness profile.

## P2 — Low-friction distribution

- [x] Check local Codex catalog installation and discovery in disposable profiles (0.166.0 on macOS; 0.180.0 with a synthetic local marketplace on AMD). Native hooks were not trusted or run in those clients.
- [x] Check deliberate marketplace cache replacement for a new synthetic manifest version, and separate installed-cache readback from source edits, without running a model or installing in the user profile.
- [ ] Confirm real memory-plugin update and permission lifecycle after hook approval; local catalog registration alone is not an end-user upgrade guarantee.
- [x] Discover bare-name PSH from user-managed bin directories, known macOS/Linux locations, `PSH_TRUSTED_DIRS`, and native package locations (`/usr/bin`; `PolarSkillsHub` under Windows Program Files), with explicit absolute commands authoritative and installer locations last. Tests cover precedence and Windows installer layouts without executing the resolved command; [three-OS CI](https://github.com/leonlee233/PolarMemory/actions/runs/52918539751) passes.
- [ ] Validate notification against actual signed installers on clean systems, and confirm a working watcher keeps its executable when a second installation appears.
- [ ] Validate macOS/Windows signing and installers with publisher identities, then promote a verified draft with explicit approval. Homebrew/WinGet require their own submissions.
- [x] With Claude Code 2.1.351, verify the isolated installation's native strict manifest/component validation, installed skill and hook bytes, and the component inventory (one skill and the four hook events). The catalog is local; this neither dispatches hooks nor validates a model-driven memory pass.
- [ ] Validate Claude Code native hook dispatch and the shared policy on a supported host. The isolated client's installation/component recognition and simulated event tests are not native execution proof.

## Useful local commands

Run Node tests with `npm test` from a source checkout. DSH tests run without credentials. The real PSH DSH test additionally needs `PSH_TEST_BIN` pointing to an intentionally built CLI and uses temporary homes and a local Git remote. Native plug-in syntax checks do not prove native events reached a hook.

Do not install untrusted hooks, disable trust checks, paste private skills into issue reports, or call the stable download URLs before the corresponding release exists. The memory prompt asks for reusable facts, not transcripts; edits to user skill files persist regardless of whether PSH is enabled.
