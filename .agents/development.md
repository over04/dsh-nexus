# 开发

[构建脚本](../scripts/build.ts)先由 `npm run build` 执行类型检查，再生成宿主、派遣工具和客户端入口。`node scripts/check.ts` 校验清单、锁文件、预设、资源和文档链接。

[宿主入口](../src/index.ts)负责会话选项与全局偏好持久化、协调工具限制、子代理权限、共享写锁、[Git worktree 隔离](../src/worktree.ts)和内部任务记录。[派遣入口](../src/dispatch.ts)注册 `subagent`、只读的 `get_subagent_result` 和条件开放的 `list_subagent_models`。结果查询仅访问当前主会话的持久化记录，不使用 `send_message`、唤醒或轮询；续跑时清除上次的结论。由 `delivery: parent` 交给 DSH 原生 `subagent-settled` 通知，不另发相同结果。

[Nexus 预设](../cordis.patch.yml)单独挂载 `@deepseek-ai/dsh-tool-registry-native`，`config.allow` 必须与[协调工具上限](../src/policy.ts)一致。原生工具根同时限制 `get`、`getAll` 和执行，包括代理同层 `register`、`include` 及迟注册。保留会话级 `restrict` 动态开关 `list_subagent_models`，并由派遣工具的 `guard` 复核调用。不要修改宿主默认工具根或工作代理预设。

在 DSH 0.3.0-rc.5 中，`systemPrompt.tools` 可绕过工具注册表提供独立声明。公开的提示词回调无法过滤这部分列表。[请求工具过滤](../src/request-tools.ts)只适配当前 Nexus 主代理实例的 `step`，在记录请求头之前，将合并后的声明与本步 `ToolStep` 捕获的工具及当前白名单求交。名称、说明、参数和延迟加载标志均需匹配；同名只保留一次。原始 `systemPrompt.assemble()` 检查仍可看到各来源，实际请求和 `request/header` 仅含过滤后的工具。不改共享服务、原型、消息或系统正文，切换或卸载后恢复。`step` 是内部方法，升级 DSH 后需复核。

[快照准入](../src/runtime-context.ts)通过 `sessionProjections` 重放本会话的 `user/message` 和成功配对的 `compaction/start → compaction/summary → compaction/end`。只有实际提交的 `runtime-context` 消耗一次机会；失败、取消和单独裁剪不会重置。投影从分叉继承区间之后计数，不改历史记录。

安装版 DSH 0.3.0-rc.5 在 `agent/pre-step` 后还会刷新必需来源并再次计算快照。公开的 `suppressRuntimeContext` 只能抑制可选项，因此仅对 Nexus 主代理实例适配内部 `runtimeContext.project`，不修改共享服务或原型，切换预设、销毁代理或卸载时还原。若压缩保留了相同的旧快照，使用临时接收对象上的 `retained: null` 请求原生重新生成，不写入真实投影。该内部接口不是公开的跨版本承诺，升级时须核实。

[客户端入口](../src/client/index.ts)在顶栏新会话选项中并列提供子代理预设与模型/推理强度选择，在已启动会话的顶栏展示锁定预设徽章与模型选择器，并同步保留主会话模型菜单入口。[菜单组件](../src/client/menu.ts)沿用 DSH 内置预设菜单的名称、说明、字号、行距、勾号和浮层样式，直接使用宿主的本地化文案、图标和主题变量。禁止另设一套视觉样式，或使用操作系统的选择器、提示和弹窗，包括用透明系统控件覆盖页面按钮。

[模型动作](../src/client/models.ts)只读主会话的 `modelDirectories`，顶部通过 `useDocumentPortal` 打开[共享列表](../src/client/model-picker.ts)，底部使用原生 `openPane` 和 `reportFailure`。模型行仅进入设置，启用顺序与按提供方、模型 ID 保存的思考强度和使用场景分开管理。同名项由原生分组区分，不显示冗余 ID 或能力图标。仅展示当前模型实际支持的档位。

[会话设置](../src/client/store.ts)合并读取，使用文档相对地址，提交后单独 GET 复核版本、路由顺序、预设、推理等级和跟随状态。冲突或异常后同步最新状态，不重放 POST。宿主按会话串行处理，写入新会话默认值时跨会话排序，更新失败时尝试恢复原会话记录。[模型选择说明](../docs/native-model-selection.md)记录入口、校验和恢复规则。

## 专项验证

`node --test tests/menu.test.mjs` 检查预设文案、方向键导航、桌面和窄屏菜单定位。`node --test tests/plugin.test.mjs` 检查最小工具策略、全局偏好记忆、派遣参数校验、Store 并发点击合并、只读/写入边界、写串行化、真实 Git worktree 隔离与账本更新。

`node --test tests/models.test.mjs` 验证两入口共享动作、同源和桌面传输、并发版本冲突、错误响应分类、旧快照、丢失响应、持久化失败、能力变化及派遣前校验。

`DSH_CLI="$DSH_INSTALL_DIR/lib/bin.js" ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/runtime-smoke.mjs --model-http` 运行[真实 HTTP 验收](../scripts/model-http-smoke.mjs)。临时 WebServer 仅监听本机随机端口，使用一次性隔离标识、真实 Connection、模型目录、JSON 存储和离线适配器。模拟 DeepSeek 账号和 API 发布同名同 ID 模型，核对写后 GET、关闭重开、409/422/503 恢复、宿主重启、实际子代理路由和主模型不变。运行 `scripts/client-smoke.mjs` 检查真实模块注册及分发。两项不代替真实界面点选。

`dsh-plugin-tools compat exec --version 0.4.0-alpha.1 --offline -- node scripts/client-smoke.mjs` 检查实际 DSH 分发的客户端脚本。将脚本换为 [runtime-smoke.mjs](../scripts/runtime-smoke.mjs) 可在独立目录使用离线模型验证真实宿主的最小工具掩码、预设锁定、全局偏好继承与只读子代理边界。最低版本为 `0.2.2-rc.5`。

`node --test tests/request-tools.test.mjs` 检查单步授权、同名伪造、声明顺序、其他输入保持原样和解绑。`DSH_CLI="$DSH_INSTALL_DIR/lib/bin.js" ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/runtime-smoke.mjs --tool-scope` 运行[工具范围验收](../scripts/tool-scope-smoke.mjs)。在临时宿主上用实际 PTC 注册表包含 `cua_run_code`，以本地工具模拟 MCP 名称和迟注册，并注入独立及冒用同名的纯声明；核对原始组装、实际离线请求、持久化请求头、调用拒绝、模型切换、预设切换、写入子代理及原生完成唤醒。不连接外部 MCP 服务器或控制桌面。

`node --test tests/runtime-context.test.mjs` 覆盖准入、重放、未提交提案、压缩闭合和实例还原。在 Desktop 环境下，`DSH_CLI="$DSH_INSTALL_DIR/lib/bin.js" ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/runtime-smoke.mjs --sessions` 运行[会话专项验收](../scripts/session-smoke.mjs)：在临时目录使用本机 DSH、离线模型和固定的本地 GUI 地址，核对模型实际接收的消息和 JSONL 会话事件，验证原生完成唤醒、异常停止、手动及局部压缩、失败取消、重试、重建宿主后查询和标准预设对照。

界面验收使用独立的 DSH 会话，在桌面和移动端检查主题、顶栏与模型菜单展开及边缘定位、进入设置与返回、启用开关、按模型切换思考强度、场景保存与清空、键盘和触摸操作、首次消息后锁定徽章展示以及新会话默认值。资源分发和定位计算不能替代实际点选。
