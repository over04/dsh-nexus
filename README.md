# DSH Nexus

适用于 DSH Web 和 Desktop 的多代理协作插件。

[![DSH Web 与 Desktop](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Web%20%7C%20Desktop-2563eb)](#功能)
[![Git 安装](https://img.shields.io/badge/%E5%AE%89%E8%A3%85-Git-047857)](#git-安装)
[![DSH >=0.2.2-rc.5 <=0.4.0-alpha.2](https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.5%20%3C%3D0.4.0--alpha.2-6d28d9)](docs/compatibility.md)

## 功能

新建会话时选择 **Nexus**。顶栏可切换子代理预设，齿轮打开「代理派遣」「任务看板」「卡片」三页设置。插件页可编辑预设库和卡片。

| 功能 | 说明 |
| :--- | :--- |
| **任务协作** | 主代理管理目标、依赖和负责人，任务可拆分、合并、移交、多人协作或跨轮重开。子代理只更新获分配的分支，完成通知由 DSH 送达主代理。 |
| **代理派遣** | 设置子代理运行模式、模型顺序、思考强度和使用场景。会话派发上限统计新建子代理的数量，续派不重复计数。文件访问遵循 DSH 的工作目录和沙箱设置。 |
| **任务看板** | 从顶栏或输入框上方打开。主代理、子代理、任务组和任务均为树节点，点击后在独立窗口查看详情。可拖动标题栏、调整窗口大小、最大化或返回上个节点。 |
| **决策备注** | 代理用 `nexus_tasks update` 的 `note` 记录选择和原因。备注按时间倒序排列；任务组汇总下级任务的记录，代理页只显示该代理写下的备注。 |
| **代理讨论** | 代理详情左侧列出该代理参与的 `send_message` 消息，右侧显示从看板发给该代理的消息。仅对当前会话中可接收消息的代理提供输入框。每个会话最多保留最近 128 条，单条最多 4096 字符，合计最多 65536 字符。 |
| **耗时与文件** | 全局环图统计已上报的阶段耗时，点击阶段可突出对应时间段。代理时间轴可左右滚动，点击色条查看关联节点。节点详情展示关联文件占比、变更记录和工作卡片。 |
| **会话切换** | 筛选可切换同工作区中已加载、未归档的 Nexus 主会话。其他会话只读，不显示讨论内容。 |
| **阶段** | 阶段列表初始为空。每个阶段只需填写名称和介绍，名称不能重复。代理按名称上报，切换或停止工作时自动结算耗时。历史记录保留上报时的名称。 |
| **卡片** | 卡片目录初始为空。创建卡片时填写名称和介绍，可用可视化编辑器或 Schema 调整布局并预览。介绍说明卡片的用途和适用场景。 |
| **方案确认** | 主代理可以直接用文字提问，也可以使用已配置的交互卡片确认相关问题。未回答的卡片可从输入区重新打开，已确认的选项在同一会话、相同问题和适用范围下复用。 |
| **任务卡片** | 代理可从目录选择展示卡片并发布到任务下。在任务详情查看卡片，作者可更新自己发布的内容。修改卡片库不影响已发布的快照。 |
| **结果交付** | 主代理可以直接用文字回复，也可以使用已配置的展示卡片交付结果。卡片中的条目和文件可以点击查看详情。 |

## 工具用法

### 模板管理：`nexus_template`

`nexus_template` 默认关闭。授权后，只有 Nexus 主代理能用该工具查看和修改全局卡片模板；子代理和普通会话不可用。未授权时仍可在「插件 → Nexus → 卡片」管理模板，`nexus_card` 不受此开关影响。

在当前使用的 DSH 配置档（Profile）的 `cordis.patch.yml` 中添加以下覆盖项，通常位于 `~/.dsh/profiles/<profile>/cordis.patch.yml`。如果已有 `id: dsh-nexus` 的覆盖项，则只在该项的 `config` 下设置此字段。保存后重启 DSH；设为 `false` 或移除此字段可撤销授权。

```yaml
- id: dsh-nexus
  config:
    allowTemplateManagement: true
```

`list` 返回模板目录和库的 `revision`，`read` 按 `id` 返回完整模板和当前 `revision`。`save` 接收完整模板，同一 `id` 会整体替换；`remove` 按 `id` 删除。两种写入都须使用最新的 `revision`，冲突时重新读取。以下为逐次调用的参数，示例假定初始修订号为 `0`、保存后为 `1`。

```jsonl
{"action":"list"}
{"action":"save","revision":0,"template":{"id":"review-result","name":"复核结果","description":"用于复核汇报","mode":"display","sections":[],"ui":[{"id":"result","type":"text","bind":"summary"}]}}
{"action":"read","id":"review-result"}
{"action":"remove","revision":1,"id":"review-result"}
```

### 卡片填报：`nexus_card`

`list` 返回可用卡片和各自的 `schemaVersion`；带 `taskId` 时列出自己在该任务下的发布。`read` 二选一：传 `cardId` 获取当前模板的填报规范，传 `publicationId` 获取自己已发布卡片的快照填报规范。`schemaVersion` 标识填报格式，不作为写入参数；版本变化后重新读取规范。

展示卡片的 `publish`、`deliver` 和 `update` 按规范通过 `data` 提交；其中 `data.sections` 是以分区 ID 为键的对象。`publish` 传 `cardId` 和 `taskId`，`deliver` 传 `cardId`，`update` 传 `publicationId` 并按快照规范整体替换内容。例如，保留上方模板即可用 `{"action":"deliver","cardId":"review-result","data":{"summary":"复核通过。"}}` 交付结果。

交互卡片的 `ask` 传 `cardId` 和 `questions` 数组，首项是主问题，其后是相关问题；每项包含 `question`、`context` 和 `options`。只有主代理可用 `ask` 和 `deliver`；子代理只能在获分配的任务上发布或更新自己的展示卡片。

### 任务历史与续派：`nexus_tasks`

`history` 默认返回变更日志，可用 `id` 筛选、用 `offset` 和 `limit` 翻页；传 `revision` 或 `turn` 查看历史快照，传 `from`（可选 `to`）查看修订差异。写入回执仅含 `revision` 和 `changes`（每项为 `id`、`version`），完整任务通过 `list` 查询。

主代理复用同一 Nexus 会话中可续派的空闲子代理时，先用 `list` 取得未完成且依赖已满足的任务 ID 和当前账本修订号，再用 `nexus_tasks assign` 指派该任务，最后通过 `send_message` 传入同一任务 ID。以下两行分别是两次工具调用的参数；普通消息或继续原任务时可省略 `task_id`。

```jsonl
{"action":"assign","id":"session-a:2","revision":7,"owners":["reader"]}
{"agent":"reader","message":"复核改动并汇报结果。","task_id":"session-a:2"}
```

## Git 安装

```sh
dsh plugin --profile web add git+https://github.com/over04/dsh-nexus.git#dev
```

Desktop 安装入口：「插件 → 添加插件」。

[兼容性报告](https://github.com/over04/dsh-nexus/blob/dev/docs/compatibility.md) · [插件图标](https://github.com/over04/dsh-nexus/blob/dev/docs/icon.svg) · [插件索引](https://github.com/over04/plugin-index)
