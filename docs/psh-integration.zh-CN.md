# 在两台设备之间同步一条技能

[返回 PolarMemory](../README.zh-CN.md) · [English](psh-integration.md) · [PSH 命令参考](https://github.com/leonlee233/PolarSkillsHub/blob/main/docs/guide.md#selected-sync)

先在 **A 端**完成[本机试用](../README.zh-CN.md#快速开始)。接下来，你会发布一条审阅过的技能，在 **B 端**安装，然后验证 A 新增的一句偏好能否出现在 B。只有 A 需要 PolarMemory，全程无需启动后台服务。

> [!WARNING]
> `save` 默认会**提交并推送**。`track` 授予**双向权限**：PSH 可以上传本机编辑，也可以用远端更新替换本机未改动的副本。如果只想下载，请跳过 `track`、`notifyPsh` 和 `watch`。以后需要更新时，在 B 运行 `psh sync`，再预览并重新安装。

## 开始前

- 使用没有现成 PSH 库的测试账号。已有技能库时，请先用 `psh status` 核对，再换测试账号。不要重新初始化已有库或更换它的远端。
- 新建一个**单独的空 Git 私库**，自行确认可见性。不要用这两个项目的公开源码仓库。两端都要替换 `YOUR_ACCOUNT/private-skills.git`，配置好 Git 提交身份和非交互读写权限。不要在地址里放令牌。
- 以下命令假设使用 macOS/Linux、默认技能库 `~/.psh/library` 和默认 DSH 目录 `~/.dsh`。每台设备上的 DSH 与终端应使用相同的用户和目录。桌面应用不一定继承终端的环境变量。

## 构建 PSH

两端分别准备 Go 1.23+ 和 Git 2.30+。构建后保留可执行文件，在同一终端继续操作。确认帮助中有 `notify PATH`，旧版可能不支持此命令。

```sh
git clone https://github.com/leonlee233/PolarSkillsHub.git
(cd PolarSkillsHub && go build -o psh ./cmd/psh)
export PATH="$PWD/PolarSkillsHub:$PATH"
psh version
psh notify --help
command -v psh
```

记下 A 端最后输出的绝对路径，稍后填入 `pshCommand`。

## 1. 在 A 端发布

审阅 `~/.dsh/skills/polar-trial.md`，确认包含 `name: polar-trial` 和非空的 `description`。首次绑定只支持无附件、无设备备注的用户级单文件技能，且本机内容必须与已发布的快照一致。

<details>
<summary>本机试用没有生成文件？可以手动创建一个样例，单独测试 PSH。</summary>

脚本遇到已有文件、目录或符号链接会跳过。若提示已存在，请先审阅再继续。

```sh
(
  set -euC
  dir="$HOME/.dsh/skills"
  mkdir -p "$dir"
  for path in "$dir/polar-trial" "$dir/polar-trial.md"; do
    if [ -e "$path" ] || [ -L "$path" ]; then echo "已存在，请先审阅：$path"; exit 0; fi
  done
  printf '%s\n' '---' 'name: polar-trial' 'description: 撰写项目周报时使用' '---' '先列结果，再列风险。' > "$dir/polar-trial.md"
)
```

</details>

请逐条执行。每次 `--dry-run` 预览后，核对路径和内容再继续。

```sh
psh init git@github.com:YOUR_ACCOUNT/private-skills.git
file="$HOME/.dsh/skills/polar-trial.md"
psh save "$file" --profile trial --dry-run
psh save "$file" --profile trial
psh track polar-trial --agent dsh --profile trial --dry-run
psh track polar-trial --agent dsh --profile trial
psh status
```

## 2. 在 B 端安装

请在 **A 再次修改前**完成这一步。先审阅已发布的技能，再依次核对两次预览。`install` 只安装指定技能，不会按整个场景增删其他技能。

```sh
psh init git@github.com:YOUR_ACCOUNT/private-skills.git
psh show polar-trial
psh install polar-trial --agent dsh --dry-run
psh install polar-trial --agent dsh
psh track polar-trial --agent dsh --profile trial --dry-run
psh track polar-trial --agent dsh --profile trial
```

## 3. 在 A 端增加一条偏好

把 `pshCommand` 设为构建步骤得到的可信绝对路径，不加引号或参数。再启用 `notifyPsh`，暂设 `everyTurns = 1`。新开主会话，发送：

> 以后项目周报最后还要列出下一步行动。下次记忆检查时只更新 `polar-trial`，现在只确认收到。

检查结束后，先确认 A 的技能文件确实发生了变化。等待异步通知完成，再查看绑定状态和 A 本机库中的快照：

```sh
psh status
psh show polar-trial
```

## 4. 在 B 端验证

`watch --once` 会对**所有已绑定的技能立即执行双向同步**，不是只读预览。请先审阅本机改动。

```sh
psh watch --once
psh status
cat "$HOME/.dsh/skills/polar-trial/SKILL.md"
```

**成功标志：** B 安装的 `SKILL.md` 除了结果和风险，还出现了「下一步行动」。A 的原件仍是 `polar-trial.md`。仅执行 `psh sync` 只会更新库缓存。

## 排查同步问题

- **A 的文件没有变化。** 检查不保证产生写入。如果只想验证 PSH，可以手动编辑 A 的样例，审阅后在同一终端运行 `psh notify "$file"`，再重复第 4 步。这条路径不验证模型判断或插件通知。
- **A 已更新，B 没收到。** 检查 DSH 日志、`pshCommand`、`psh status` 和 Git 非交互权限。插件只观察记忆检查期间通过本机 `write`、`edit` 或 `apply_patch` 成功新增或更新的技能。检查正常结束后，插件复核文件确有变化且最终内容仍与写入结果一致，才调用 `psh notify PATH`。通知失败不会回滚本机修改。库恢复可用后，可以审阅并手动重试通知。
- **只显示为本机候选。** 未绑定的技能不会自动上传。先审阅，再决定是否发布和绑定。监听进程不会同步未绑定的候选。
- **两边都改了。** 保留两份副本，检查差异和 Git 历史，再决定如何解决冲突。[查看 PSH 的冲突恢复和同步机制](https://github.com/leonlee233/PolarSkillsHub/blob/main/docs/guide.md#selected-sync)

## 继续同步或停止试用

把 `everyTurns` 恢复为 `5`。如需持续同步，可运行 `psh watch`。它在启动时和空闲时每 5 分钟检查远端；每 30 秒采样本机编辑，连续两次结果相同后提前同步。插件通知可让 A 跳过这段等待，但 B 仍需等到下一次检查。

如需停止，关闭 `notifyPsh`，用 Ctrl+C 停止前台监听。如果曾启用 macOS 登录服务，还需执行 `psh service stop`。**两端分别运行 `psh untrack polar-trial` 解除绑定**，不会删除原件或 Git 历史。
