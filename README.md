# PolarMemory

DeepSeek Harness 的 **Host 插件**。把值得复用的经验写成用户级技能，不为每轮聊天建一份笔记。单机记忆不需要配置 Git 私库或 [PolarSkillsHub (PSH)](https://github.com/leonlee233/PolarSkillsHub)。[English](#english)

## 先试本机记忆

1. 准备 Git、Node.js 22+ 和 npm，在本机长期保留的目录执行下面的命令。macOS 建议用内置磁盘，避免 exFAT 的 `._*.json` 被当成语言文件。

   ```sh
   git clone https://github.com/leonlee233/PolarMemory.git
   (cd PolarMemory && npm ci --ignore-scripts && pwd)
   ```

2. 在 DSH（目标版本 `0.3.0-rc.5`）的 **插件 / Plugins** 页面先停用旧版「记忆沉淀」`memory-sediment`，避免重复检查。选择 **添加插件 / Add plugin**，添加上一步的本地绝对目录，确认 **PolarMemory · 记忆沉淀** 已启用。若提示需要重启，按界面提示操作。插件影响当前配置下的主会话，不用手改配置文件。
3. 确认 `polar-trial` 没有同名技能或目录。在插件设置里暂设 `everyTurns = 1`，保持 `notifyPsh = false`。新开主会话，说「以后做试用周报时先列结果，再列风险。这是长期偏好，请在下次记忆检查时把它记在 polar-trial 这个技能里，现在只确认收到。」
4. 等待聊天中的 **PolarMemory · 记忆检查**。这表示开始判断，不代表写入或同步成功。检查 `$DSH_HOME/skills/polar-trial.md`（默认 `~/.dsh/skills/polar-trial.md`）。模型有可能不写或选择已有技能；请以实际文件为准。试完把 `everyTurns` 调回 `5`。

默认自上次检查起满 **5 个完成轮次或 20 次工具调用**，在完成轮次后追加一次模型检查，会消耗模型用量。`toolCallThreshold = 0` 只关闭工具次数触发。检查轮不重复计数，派生会话不另触发。检查提示和配置说明当前为中文。

**隐私：** 每次检查在 `$DSH_HOME/polar-memory/<sessionId>.md` 覆盖保存近期对话文本（约 24,000 字符上限），可能含敏感信息。模型可以按需读取摘录，写出的技能可被后续会话发现。提示词不是脱敏保证。不希望留存时，请提前停用；停用不会删除摘录、技能或旧版文件。

## 两台设备试用

用没有现成技能库的测试账号或设备，准备一个**单独的空私有 Git 仓库**，确认两端都能用 Git 非交互读写，并已设置提交身份。不要用这两个源码仓库。若已有 PSH 库，不要重新初始化或更换远端；先用 `psh status` 核对，或换测试账号。以下命令假设使用默认库 `~/.psh/library`、默认 DSH 目录和 macOS/Linux 终端。DSH 与终端必须使用同一个用户和库，桌面进程不一定继承终端的环境变量。

**两端分别构建**（Go 1.23+、Git 2.30+，在同一终端继续下面的命令）：

```sh
git clone https://github.com/leonlee233/PolarSkillsHub.git
(cd PolarSkillsHub && go build -o psh ./cmd/psh)
export PATH="$PWD/PolarSkillsHub:$PATH"
psh version                 # 0.1.0-alpha.2-dev
psh notify --help           # 应有 notify PATH
command -v psh              # 记下绝对路径，稍后填入插件
```

**A 端**：先审阅 `polar-trial.md`，确认有匹配的 `name: polar-trial` 和非空 `description`。如果模型没写，可以用下面的可选样例继续试 PSH。已有同名文件或目录时跳过，不覆盖原件。

```sh
(
  set -euC
  dir="$HOME/.dsh/skills"
  mkdir -p "$dir"
  for path in "$dir/polar-trial" "$dir/polar-trial.md"; do
    if [ -e "$path" ] || [ -L "$path" ]; then echo "已存在，请先审阅：$path"; exit 0; fi
  done
  printf '%s\n' '---' 'name: polar-trial' 'description: Write a trial report' '---' '先列结果，再列风险。' > "$dir/polar-trial.md"
)
```

两端都要替换下方私库地址。A 端先执行以下命令：`save` 默认就会提交并推送一次，`track` 才授权后续双向同步。每次预览后确认路径和内容再继续。

```sh
psh init git@github.com:YOUR_ACCOUNT/private-skills.git
file="$HOME/.dsh/skills/polar-trial.md"
psh save "$file" --profile trial --dry-run
psh save "$file" --profile trial
psh track polar-trial --agent dsh --profile trial --dry-run
psh track polar-trial --agent dsh --profile trial
psh status
```

**B 端**：在 A 修改前完成首次安装和绑定。B 可以只装 PSH，但绑定仍是**双向授权**：允许上传后续编辑，也允许远端更新本机未修改的原件。首次绑定要求本机内容与已发布快照一致，且是无附件、无设备备注的单文件技能。只想下载时跳过 B 的 `track` 和 `watch`，后续手动 `psh sync` 并预览、执行安装更新。

```sh
psh init git@github.com:YOUR_ACCOUNT/private-skills.git
psh show polar-trial
psh install polar-trial --agent dsh --dry-run
psh install polar-trial --agent dsh
psh track polar-trial --agent dsh --profile trial --dry-run
psh track polar-trial --agent dsh --profile trial
```

**验证联动**：A 端先把 `pshCommand` 填成上面的可执行文件绝对路径（不加引号或参数），再打开 `notifyPsh`。暂设 `everyTurns = 1`，在新会话说「试用周报以后最后还要列下一步行动。下次记忆检查时只更新 polar-trial，现在只确认收到。」检查完成后，确认本机技能确实有变化，用 `psh status` 和 `psh show polar-trial` 核对。然后在 B 端执行：

```sh
psh watch --once           # 所有已绑定项立即双向同步，不是只读预览
psh status
cat "$HOME/.dsh/skills/polar-trial/SKILL.md"
```

B 的正文应包含新增偏好。`psh sync` 只更新缓存，不刷新原件。若未触发模型写入，可手动修改 A 的试用文件后执行 `psh notify "$file"`，再在 B 端运行 `psh watch --once` 验证 PSH 通路；这不验证模型或插件。

需要持续同步时，在相应设备上运行 `psh watch`。它在启动时和空闲时每 5 分钟检查远端；本机手改每 30 秒采样一次，连续两次相同才提前同步。插件通知不需要等这两次采样，但另一端仍要等下一次检查。

- **通知范围**：仅捕捉记忆检查中直接完成的本机 `write`、`edit`、`apply_patch` 新增或更新。正常结束后复核文件内容，异步调用 `psh notify PATH`，不传对话。没有改动就不通知；未绑定只列为本机候选。失败不回滚，可看 DSH 日志、检查 `psh status`，审阅后手动重试。
- **试完**：恢复 `everyTurns = 5`。如不保留联动，关闭 `notifyPsh`；这不会停止独立的 `psh watch`。默认不启动后台服务。若曾启用 macOS 登录服务，用 `psh service stop`；两端分别 `psh untrack polar-trial` 解除绑定，不删除原件或 Git 历史。[轮询、冲突与恢复](https://github.com/leonlee233/PolarSkillsHub/blob/main/docs/guide.md#selected-sync)

## English

PolarMemory is a **DSH Host plugin**, not an agent skill. Clone this repository, run `npm ci --ignore-scripts` in the checkout, disable the legacy `memory-sediment` plugin, then use **Plugins → Add plugin** with the absolute checkout directory. Target: DSH `0.3.0-rc.5`. Set `everyTurns` to `1` for a short trial in a new main session. Look for the **PolarMemory** notice, then inspect `$DSH_HOME/skills` (default `~/.dsh/skills`). The model may decide not to write. Restore `5` afterwards.

Checks make extra model requests after 5 completed turns or 20 tool calls by default. Set `toolCallThreshold` to `0` for turns only. Recent chat text is saved per session under `$DSH_HOME/polar-memory` and may be read by the model. Disabling does not erase excerpts or skills. Prompts and settings descriptions are currently in Chinese.

Optional: follow [PSH selected sync](https://github.com/leonlee233/PolarSkillsHub/blob/main/docs/guide.md#selected-sync) with your own private repository. Set `pshCommand` to the trusted binary's absolute path and enable `notifyPsh` only after reviewing links. Completed checks can publish linked edits; new unlinked skills are local candidates. `psh status` shows both. `psh watch --once` syncs linked changes in both directions. No watcher is started by the plugin. Use `psh untrack NAME` on each device to disconnect.

## Development

With Node.js 22+, npm, Git and the PSH build above, run from this checkout:

```sh
npm ci --ignore-scripts
export PSH_TEST_BIN="$(command -v psh)"
npm test
npm run benchmark -- 10
```

Tests simulate DSH events, not model inference. The benchmark uses two temporary homes and real local Git. It excludes model time, network latency and the wait between watcher polls.
