# Nexus 开发

- **主代理**：[预设](../cordis.patch.yml)单独挂载[协调工具](../src/tools.ts)。[请求过滤](../src/request-tools.ts)按当步可执行定义筛选工具，切换预设或卸载时还原。
- **任务派遣**：[宿主](../src/index.ts)按会话预扣名额，启动失败返还。[启动适配](../src/activation.ts)只覆盖本次新建的并行上限，保留原生深度检查、通知和释放。升级 DSH 时复核 `manager.maxActiveSubagents`。
- **工作区与工具**：文件访问由 DSH 原生工作目录和沙箱策略控制。[工具范围](../src/policy.ts)区分主代理和子代理，[时间线隔离](../src/timeline.ts)仅作用于 Nexus 主代理和获派的子代理。
- **任务协作**：主代理和子代理共用 [nexus_tasks](../src/task-tool.ts)。[宿主](../src/board-host.ts)按根会话绑定身份和轮次，[任务模型](../src/tasks.ts)校验权属、依赖和版本，保留任务拆合、移交和重开的历史。
- **模型选择**：[预设库](../src/profiles.ts)保存运行模式、模型顺序、思考强度、使用场景和派发上限。首个模型为默认项。会话单独保存配置和累计用量，首轮开始后锁定运行模式。
- **设置**：[顶栏](../src/client/index.ts)绑定当前会话，插件页只编辑预设库。[画布](../src/client/canvas.ts)展示模型和用量，[客户端](../src/client/store.ts)写入后独立回读，冲突时刷新，不重放请求。
- **会话恢复**：[上下文快照](../src/runtime-context.ts)在首次请求、成功压缩、派发上限或交付格式变化后更新。任务、活动和[已答决策](../src/decision-history.ts)按会话持久化。
- **代理通信**：[消息策略](../src/communication.ts)只允许子代理联系同一棵树中的活跃同伴。探查结论、关键决策和结果通过宿主完成通知交接，主代理可续派原子代理。宿主测试的 `--communication` 验证消息路由、提示词隔离和续派。
- **看板与交付**：[事件统计](../src/monitor.ts)按实际调用记录阶段、耗时和验证结果。[会话界面](../src/client/surfaces.ts)在输入区接收决策，在回合尾部展示[交付快照](../src/delivery.ts)。[体验专项](../scripts/experience-smoke.mjs)由宿主测试的 `--experience` 启动，使用临时工作区和离线模型响应，检查任务交接与重开、分组决策复用、原生沙箱、完成通知、纠偏和历史卡片。
- **专项回归**：[宿主测试](../scripts/runtime-smoke.mjs)的 `--capacity`、`--tool-scope`、`--sessions` 和 `--model-http` 分别验证并发、工具范围、会话恢复和模型设置。[界面测试](../scripts/browser-smoke.mjs)的 `--limit` 验证桌面和窄屏的上限输入、保存与清空。
