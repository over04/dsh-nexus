# Nexus 开发

- **主代理**：[预设](../cordis.patch.yml)只声明 DSH 内置插件。[宿主](../src/index.ts)按预设作用域共享[协调工具](../src/tools.ts)和[派遣能力](../src/dispatch.ts)，最后一个主代理离开时释放。[请求过滤](../src/request-tools.ts)按当步可执行定义筛选工具，切换预设或卸载时还原。
- **卡片设计技能**：Nexus 预设的独立技能目录只加载[随包技能](../skills/nexus-card-designer/SKILL.md)。宿主按模块位置提供目录，`--tool-scope` 验证首轮目录、按需读取、显式调用和预设切换，`--hot-update` 验证新旧会话读取新包。
- **热更新**：宿主重新加载时绑定已有主代理，核对任务记录和宿主父子关系后恢复在运行的子代理。`node --expose-internals scripts/runtime-smoke.mjs --hot-update` 在同版本隔离宿主中检查模块替换、存量会话和子任务结算。
- **任务派遣**：[宿主](../src/index.ts)按会话预扣名额，启动失败返还。[启动适配](../src/activation.ts)只覆盖本次新建的并行上限，保留原生深度检查、通知和释放。升级 DSH 时复核 `manager.maxActiveSubagents`。
- **工作区与工具**：文件访问由 DSH 原生工作目录和沙箱策略控制。[工具范围](../src/policy.ts)区分主代理和子代理，[规划隔离](../src/timeline.ts)只在 Nexus 主代理和获派子代理上屏蔽原生 Timeline、Todo 和提醒。
- **任务协作**：[nexus_tasks](../src/task-tool.ts)按角色和动作声明参数，范围校验由[任务模型](../src/tasks.ts)执行。[宿主](../src/board-host.ts)在根会话锁内按代理和运行编号定位任务。单项编辑检查任务版本，跨任务写入检查受影响的节点和依赖。
- **模型选择**：[预设库](../src/profiles.ts)保存运行模式、模型顺序、思考强度、使用场景和派发上限。首个模型为默认项。会话单独保存配置和累计用量，首轮开始后锁定运行模式。
- **设置**：[顶栏](../src/client/index.ts)绑定当前会话，插件页只编辑预设库。[画布](../src/client/canvas.ts)展示模型和用量，[客户端](../src/client/store.ts)写入后独立回读，冲突时刷新，不重放请求。
- **会话恢复**：主代理仅在会话首次请求和每次成功压缩后的首次请求注入[上下文快照](../src/runtime-context.ts)。派发上限、阶段或卡片目录变化不会追加快照。任务、活动、已发布的卡片和[已答决策](../src/decision-history.ts)按会话持久化。
- **代理通信**：[消息策略](../src/communication.ts)允许同一棵树中的活跃同伴相互联系，子代理只在阻塞或需要决策时联系主代理。首次派遣和空闲续派都要求 `task_id`；普通消息不能唤醒空闲代理。宿主测试的 `--communication` 验证消息路由、提示词隔离和续派。
- **看板与卡片**：[阶段统计](../src/monitor.ts)按代理独立计时，阶段以用户填写的名称为唯一标识。已绑定任务的子代理单独上报阶段时只传 `action: update` 和 `phase`，由宿主在会话锁内核对当前运行和任务归属。文件和验证结果不依赖卡片目录。[卡片工具](../src/card-tool.ts)通过 `list` 提供用户配置的目录，`read` 读取字段，`publish`、`update` 按任务归属和作者发布、更新卡片。主代理可用已配置的交互卡片 `ask` 或展示卡片 `deliver`，也可直接以文字提问和交付。
- **体验专项**：[宿主测试](../scripts/runtime-smoke.mjs)的 `--experience` 使用临时工作区和离线模型响应，检查阶段上报、任务卡片发布与更新、分组决策复用、原生沙箱、完成通知和交付快照。`--capacity`、`--tool-scope`、`--sessions` 和 `--model-http` 分别验证并发、工具范围、会话恢复和模型设置。
- **看板详情**：[节点树](../src/client/board-atlas.ts)和[详情浮窗](../src/client/board-window.ts)共用代理状态和运行区间，当前任务只取本次运行的绑定。`update` 和 `reopen` 明确修改的 `note` 进入[决策列表](../src/client/board-records.ts)。`--board-live` 验证真实宿主的阶段准入、复用、工具记录轮转和重启后的看板数据。
- **讨论**：[消息投影](../src/discussion.ts)按同根收件记录与成功回执配对，用户发言经原生网关投递。仅保留从看板发出的用户文本和代理通信，跟随会话活动存储，比较视图不暴露讨论。
- **界面测试**：[浏览器专项](../scripts/browser-smoke.mjs)的 `--board` 验证桌面、窄屏的节点树、浮窗、备注、用户发言、图表与文件导航，`--phases` 验证阶段设置和清空，`--cards` 验证卡片编辑、预览和看板发布，`--limit` 验证上限输入、保存与清空。
