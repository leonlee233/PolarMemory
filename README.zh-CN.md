<p align="center"><img src="docs/banner.svg" width="100%" alt="PolarMemory"></p>
<h1 align="center">PolarMemory</h1>
<p align="center"><strong>把反复交代的偏好，写成一份你能直接修改的 Markdown 技能。</strong></p>
<p align="center">
  <a href="package.json"><img alt="Alpha" src="https://img.shields.io/badge/status-alpha-5269ba"></a>
  <a href="package.json"><img alt="目标版本 DeepSeek Harness 0.3.0-rc.5 和 0.4.0-rc.2" src="https://img.shields.io/badge/DSH-0.3.0--rc.5%20%7C%200.4.0--rc.2-236592"></a>
  <a href="LICENSE"><img alt="MIT 许可证" src="https://img.shields.io/badge/license-MIT-238576"></a>
</p>
<p align="center"><a href="README.md">English</a> · <a href="#快速开始">快速开始</a> · <a href="#配置">配置</a> · <a href="#隐私与留存">隐私与留存</a> · <a href="docs/psh-integration.zh-CN.md">双设备指南</a> · <a href="#开发与贡献">开发与贡献</a></p>

PolarMemory 是 **DeepSeek Harness（DSH）的 Host 插件**。它定期请 Agent 判断哪些经验值得保留。Agent 可以新建一条本机技能、给已有技能补充一句，或在没有新信息时不做改动。单机使用不需要额外服务，也不需要 Git 私库。

比如，你告诉 DSH 自己写周报的习惯。下次写周报时，Agent 就有可能在 `~/.dsh/skills/polar-trial.md` 中找到这样的说明：

```markdown
---
name: polar-trial
description: 撰写项目周报时使用。
---
先列结果，再列风险。
```

如果后来又约定要列出下一步行动，Agent 可以在同一份文件里补上一行。你也可以直接审阅和修改。后续会话是否采用这条技能，取决于任务和 Agent 的判断。

> [!IMPORTANT]
> **即使没有写入技能**，检查也会额外调用模型，并在本机保存近期对话摘录。本机保存不等于离线推理。启用前请先了解[哪些内容会被留存](#隐私与留存)。

## 快速开始

当前为 Alpha 版，从本地源码目录安装。目标版本为 **DSH `0.3.0-rc.5` 和 `0.4.0-rc.2`**，请准备 Git、Node.js 22+ 和 npm。检查提示和配置说明目前使用中文。

```sh
git clone https://github.com/leonlee233/PolarMemory.git
cd PolarMemory
npm ci --ignore-scripts
pwd
```

1. **启用插件。** 请保留这个目录。如果装过旧版 `memory-sediment`，先停用它。在 DSH 的 **插件 → 添加插件** 中填入 `pwd` 输出的绝对路径，确认「PolarMemory · 记忆沉淀」已启用。如界面提示重启，按提示操作。
2. **触发一次检查。** 确认 DSH 技能目录中没有 `polar-trial.md` 或 `polar-trial/`。将插件设置里的 `everyTurns` 暂时设为 `1`，保持 `notifyPsh` 关闭。新开主会话，发送：

   > 以后写项目周报时，先列结果，再列风险。这是长期偏好。请在下次记忆检查时把它记在 `polar-trial` 这个技能里，现在只确认收到。

3. **检查实际文件。** 聊天里的「PolarMemory · 记忆检查开始」只表示检查已启动。等检查结束，再查看上面的示例路径。Agent 也可能更新相关的已有技能，或判断无需写入。试完请把 `everyTurns` 恢复为 `5`。

## 配置

默认情况下，主会话**完成 5 轮或累计调用 20 次工具**，插件就会在本轮正常完成后安排检查。检查结束后重新计数，检查轮本身和派生会话的活动不计入主会话的下一次检查。

| 配置项 | 默认值 | 行为 |
| --- | --- | --- |
| `everyTurns` | `5` | 完成多少轮后检查，范围 `1–100`。 |
| `toolCallThreshold` | `20` | 累计调用多少次工具后检查，范围 `0–10000`。设为 `0` 则只按轮次检查。 |
| `notifyPsh` | `false` | 检查正常结束后，将符合条件的技能变更通知 PolarSkillsHub。 |
| `pshCommand` | `psh` | 可信的可执行文件。建议填绝对路径，不加引号或参数。 |

`pshCommand` 填绝对路径时按该路径使用。填裸命令名时，只检查用户级 bin 目录、`/usr/local/bin`、`/opt/homebrew/bin`、`/opt/local/bin`、`PSH_TRUSTED_DIRS`，最后是原生安装包位置（Linux 和 macOS 的 `/usr/bin`，Windows 的 `ProgramW6432` 或 `ProgramFiles` 下的 `PolarSkillsHub`）。不会搜索 `PATH` 或当前项目。安装包位置排在最后，新装一份不会悄悄改变已有解析结果；存在多份时请直接填写绝对路径。

## 隐私与留存

以下路径都相对于 `$DSH_HOME`，默认目录为 `~/.dsh`。

| 文件 | 保存什么 | 谁会用到 |
| --- | --- | --- |
| `polar-memory/<sessionId>.md` | 近期用户和助手的对话文本，约 24,000 字符以内。每次检查覆盖该会话的上一份摘录。 | Agent 可按需读取，内容可能随请求发给你配置的模型服务。 |
| `skills/<name>.md` 或 `skills/<name>/SKILL.md` | 围绕一个主题整理的可复用说明。 | 同一用户的其他 DSH 会话可以跨项目发现这些技能。 |

提示词会要求 Agent 避免把敏感信息写入技能，**但不会对摘录自动脱敏**。如果不希望保留副本，请在讨论敏感内容前停用插件。停用不会删除已有摘录或技能。

## 实验中的 Codex 与 Claude Hooks

适配器共享 DSH 的记忆判断提示词，在观测到的轮次或工具事件达到阈值后请求一次沉淀。计的是工具事件，不保证底层操作成功了。仅 Hooks 的检查依赖当前会话已有上下文，不额外导出对话摘录。本机状态只保存有界计数、会话作用域的哈希和当前轮次标识，不保存对话内容或技能正文；状态放在用户目录，不依赖插件缓存的安装路径。

**尚未完成真实宿主中的自动写入或自动通知 PSH。** 真实宿主是否继续执行检查、权限是否允许写入，以及正常结束，都需要另做模型验收；原生插件解析通过、输入模拟测试通过，都不等于端到端验证完成。未识别的补丁格式、Shell、外部工具写入和对话差异不会用于推断技能路径，也不会自动通知 PSH。写回仍要明确审阅和保存。详见[路线清单](docs/roadmap.md)、[Hooks 说明](docs/install-hooks.md)和[已经验证的 DSH 用法](docs/psh-integration.zh-CN.md)。

实验阶段的重入行为：普通或无关的 Stop 不额外派发检查；同一轮次已继续的 Stop 可确认收尾并清除等待状态。若上一轮尚未结束又收到新提问，不开启重叠计数，宿主结束检查后，再后续提问可以进入新窗口。状态损坏时拒绝写入，不重置计数、不覆盖损坏文件。并发调用会短暂等待本机锁，无法确认锁状态时拒绝继续。客户端可能限制连续 Stop 的次数，请求中的检查不一定能完成。不要未经审阅就安装或信任真实配置。

## 两台设备试用

[PolarSkillsHub（PSH）](https://github.com/leonlee233/PolarSkillsHub) 可以通过**你自己的独立 Git 私库**同步指定技能。PolarMemory 调用 `psh notify` 时传递的是变更后的技能路径，不是对话摘录。

- **未绑定的技能**：PSH 只登记本机候选，不会因这次通知上传内容。
- **已绑定的技能**：修改可能立即推送。绑定也允许 PSH 从远端更新本机文件。关闭插件通知不会停止独立运行的监听进程，也不会解除绑定。

[查看双设备操作指南 →](docs/psh-integration.zh-CN.md)

## 常见问题

| 现象 | 先检查什么 |
| --- | --- |
| 没有看到检查提示 | 确认当前配置已启用插件，主会话达到阈值后有一轮正常结束。 |
| 有提示，但没有新文件 | 查看是否更新了已有技能，检查 DSH 的工具权限。检查也可能不产生任何写入。 |
| 本机技能更新了，另一台没变 | 两端分别查看 `psh status`。`psh sync` 只更新缓存。[排查同步问题](docs/psh-integration.zh-CN.md#排查同步问题)。 |
| macOS 提示 `._en.json` 等语言文件无效 | 建议把源码目录放在 APFS 磁盘上，避免 exFAT 上的 AppleDouble 文件被识别为语言资源。 |

## 开发与贡献

在上面的源码目录运行 `npm test`。测试模拟 DSH 事件，不调用真实模型，也不操作桌面界面。未设置 `PSH_TEST_BIN` 时会跳过真实 CLI 联测。

要包含联测，请先[构建 PSH](docs/psh-integration.zh-CN.md#构建-psh)，再在同一终端的 PolarMemory 源码目录运行：

```sh
export PSH_TEST_BIN="$(command -v psh)"
npm test
npm run benchmark -- 10
```

基准测试使用两个临时用户目录和本地 Git 仓库，不含模型推理、网络延迟或监听进程的轮询等待时间。

默认开发依赖是 DSH `0.3.0-rc.5`。要用已安装的 DSH 0.4 运行时验证插件的行为测试，先复制源码的生产文件、`test/` 和 `scripts/` 到临时目录（不要复制 `node_modules`），再在该目录运行：

```sh
ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/test-installed-dsh.mjs "$PWD"
```

脚本需要 `DSH_INSTALL_DIR`，核对已安装的 DSH 0.4 SDK 与 Schemastery `3.21.0` 版本，把该 SDK 复制进临时的隔离插件目录后运行行为测试，不加载 profile，也不调用模型。脚本保留测试输出供检查。这不是已启动的 DSH 应用或真实 Hook 执行验收。

[提交问题](https://github.com/leonlee233/PolarMemory/issues)时，请附上 DSH 版本、操作系统和可复现的虚构样例，不要粘贴真实摘录、私有技能或凭据。修改行为的 Pull Request 请附回归测试。

[MIT 许可证](LICENSE) · [插件源码](index.js) · [插件配置](cordis.patch.yml)
