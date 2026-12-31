# PolarMemory in Codex and Claude Code

[Back to PolarMemory](../README.md) · [执行流程与边界](#中文速查) · [PSH verification](psh-integration.md)

The same reviewed memory policy is available as local plugins. This alpha supports the native hooks and skills formats; it does **not** require a PSH library, an account, or a running server. Installers and plugin registration are not a signed release. Follow your normal review of the source, dependencies, permissions and version before enabling hooks.

## Install from a local checkout

PolarMemory currently ships from Git; the catalogs here are **local authoring catalogs**, not a public app-store publication or an immutable URL. Clone or unpack the reviewed revision, and use Node.js 22+ and npm for the native hooks runtime. Keep `node` available on the application's `PATH` when it starts. A version manager's Node directory is not necessarily inherited by a desktop app, service or SSH session; point the app at the reviewed runtime. The hooks use the **installed plugin root** and do not require a particular project, a checkout-relative script, or a preinstalled `psh`.

**Codex CLI 0.180.0 (or a compatible supported release).** This is a command-line installation from a local catalog; it does not install Python, Node, Git or any system binary.

```sh
repo=/absolute/path/to/PolarMemory
codex plugin marketplace add "$repo" --json
codex plugin add polar-memory@polar-memory --json
codex plugin list --available --json
```

The checked-in catalog lives at `.agents/plugins/marketplace.json`. If it is absent from your distribution, the plugin's source can still be reviewed separately with `codex plugin marketplace add --help`. Registration does not trust hooks. Start or reopen a Codex thread, then open `/hooks` and review/trust the exact current lifecycle commands. Reference: [Codex plugin packaging](https://developers.openai.com/plugins/build/plugins), [hook review and trust](https://learn.chatgpt.com/docs/hooks).

**Claude Code 2.1.351 — plugin packaging and isolated registration checked; native hook execution is not yet verified.** The AMD installation's Claude CLI 2.1.357 currently crashes during startup even for `--version`; this blocks there until that client is repaired.

```sh
repo=/absolute/path/to/PolarMemory
claude plugin validate --strict "$repo"
claude plugin marketplace add "$repo" --scope user
claude plugin install polar-memory@polar-memory --scope user
claude plugin list --available --json
```

Use `--plugin-dir "$repo"` for a one-session development load if preferred. Start a new session or reload plugins after enabling. Review the hook sources in the installed version; updates and changed definitions may need another review. The `hooks/claude.json` handlers use exec form (`node` plus explicit `args`) so spaces in the installed root are an argument, not shell syntax. No shell scripts are required. Reference: [Claude plugin manifest](https://code.claude.com/docs/en/plugins/manifest-reference), [hook reference](https://code.claude.com/docs/en/hooks).

## Review, configure and update

Two separate **platform hook definitions** are shipped: `hooks/codex.json` calls the adapter with the literal argument `codex`; `hooks/claude.json` calls the same Node entry point with `claude`. They subscribe to session start, user prompt submission, post-tool activity and turn stop. There is no hidden network listener, prompt-injection handler or tool-permission rewrite. Each installed manifest references only its own file; do not mix both files into a single host’s plugin.

- **Review first.** Check the full hook command, Node binary source and adapter dependencies. The plugin uses your current agent provider for any memory-check request. Enabling the plugin does not mean you accepted a command, and it is not a verification that a local model is available.
- **Update through the client.** Use the current client's catalog refresh/update mechanism, then restart or reload as instructed. For example, Claude's `claude plugin update polar-memory@polar-memory` works when installed from this marketplace; use `claude plugin marketplace update polar-memory` to refresh a Git-backed catalog. `codex plugin marketplace upgrade` refreshes a Git-backed catalog; use the client to reinstall an updated package when needed. Exact capabilities vary by client release—inspect the installed version. Re-read new hook definitions or changed scripts before trusting them again. A local source linked directly by a local catalog is not an immutable release copy.
- **Version and PATH behavior.** Set explicit semantic versions in both manifests and keep them aligned with the package version. Codex's installed plugin files normally live in a versioned cache; **moving to a new version can change that installed path**, while an unchanged version doesn't. Persist counters under stable user state (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, or an owned local data directory), not inside a versioned plugin cache. Run `codex plugin list --available --json` or `claude plugin list --available --json` and look up the actual installed copy before diagnosing hook execution.
- **Settings.** Defaults are 5 completed turns or 20 observed successful tool calls; each at the end of the active turn. No “offline” model execution should be inferred.
- **Optional PSH notification.** Set `POLAR_MEMORY_NOTIFY_PSH=1` in the environment that starts the client; `POLAR_MEMORY_PSH_COMMAND` selects the executable (default `psh`, resolved only from trusted locations, never `PATH`). After a memory pass that the client confirms as finished, each skill file written during that pass is handed to `psh notify` once, with its hash pinned. Only a successful `Write`, `Edit`, `MultiEdit` or `NotebookEdit` whose reported path is a single-file skill under this host's skills directory counts; shell commands, patch text and unconfirmed passes are never inferred. Linked skills may publish to your private library, new skills stay local candidates. This path is not yet verified on a real Codex or Claude host.
- **Disable carefully.** Per-platform enablement, trust review and user configuration are separate. Disabling a plugin stops future hook invocations; it does **not** revoke already-approved PSH tracking or stop an independent `psh watch` process. Use PSH’s documented untracking on each linked device if desired. Existing memory files remain unless the user removes them.

The P0 adapters have isolated client-loading and event tests. Automatic PSH notification on a real host, actual model inference and writing a check result through each client are not yet verified. Checkpoint recovery on AMD is a separate acceptance item. No signed installer or official marketplace listing is implied. See the [roadmap](roadmap.md).

## 中文速查

当前是本地 Git 试用版本。先阅读源码和 Hook 定义；在启动客户端的环境中安装 Node.js 22+，保留该环境中 `node` 的 `PATH`。桌面应用、服务或非交互 SSH **不会自动继承**另一终端的 Node 路径。Hook 从**客户端安装副本**读取代码，不依赖某个项目目录或预先安装的 PSH。不要把 Codex 和 Claude 的 hooks 文件混用。

在 Codex CLI 中按上一节的本地 marketplace、plugin add 与 plugin list 流程安装；在 Claude Code 中验证并添加同一仓库的本地 catalog，再安装 `polar-memory@polar-memory`。两者都只是本地安装，尚未上架官方市场。开放新会话后，按客户端的 Hook 审核流程查看和信任确切版本；不要用跳过信任的选项。不要因为文件已安装就视为已通过审核、模型可调用或记忆已同步。

客户端升级后按官方方式刷新市场并更新插件，必要时重启。更新可能改变 hook 路径或脚本内容，可能要求重新审核。安装路径可能包含版本号；计数状态应保持在稳定用户目录，而不是插件缓存里。默认 **5 个完整轮次或 20 次可观测成功工具调用**后建议检查记忆；这只是建议，模型可判断没有值得保存的新信息、只更新一句或跳过。**可选的 PSH 通知**：在启动客户端的环境中设置 `POLAR_MEMORY_NOTIFY_PSH=1`，可用 `POLAR_MEMORY_PSH_COMMAND` 指定可执行文件（默认 `psh`，只从可信位置解析，不搜索 `PATH`）。记忆检查经客户端确认结束后，本轮写入的每个技能文件带哈希交给 `psh notify` 一次；只有成功的 `Write`、`Edit`、`MultiEdit`、`NotebookEdit` 且路径是该宿主技能目录下的单文件技能才计入，shell 命令、补丁文本和未确认的检查都不推断。已绑定项可能推送到私库，新技能只列为本机候选。该路径尚未在真实 Codex 或 Claude 宿主上验证。已有独立 PSH 追踪时，停用插件不会解除追踪，也不会停掉 watcher。

目前验证的是清单、单次隔离安装、适配层与模拟事件，以及 Node Hook 入口的退出行为；未对真实模型继续执行 Hook 做验收。真实宿主上的 PSH 通知、真实模型下的记忆写入及 AMD 恢复仍待验证。AMD 的 Claude 2.1.357 当前连 `--version` 都无法正常启动，需先修复该安装。详见[路线清单](roadmap.md)。
