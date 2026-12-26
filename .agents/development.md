# 开发

[构建脚本](../scripts/build.ts)先由 `npm run build` 执行类型检查，再生成宿主、派遣工具和客户端入口。`node scripts/check.ts` 校验清单、锁文件、预设、资源和文档链接。

[宿主入口](../src/index.ts)负责会话选项与全局偏好持久化、协调工具限制、子代理权限、共享写锁、[Git worktree 隔离](../src/worktree.ts)和内部任务记录。[派遣入口](../src/dispatch.ts)注册 `subagent`、只读的 `get_subagent_result` 和条件开放的 `list_subagent_models`。结果查询仅访问当前主会话的持久化记录，不使用 `send_message`、唤醒或轮询；续跑时清除上次的结论。由 `delivery: parent` 交给 DSH 原生 `subagent-settled` 通知，不另发相同结果。

[Nexus 预设](../cordis.patch.yml)单独挂载 `@deepseek-ai/dsh-tool-registry-native`，`config.allow` 必须与[协调工具上限](../src/policy.ts)一致。原生工具根同时限制 `get`、`getAll` 和执行，包括代理同层 `register`、`include` 及迟注册。保留会话级 `restrict` 动态开关 `list_subagent_models`，并由派遣工具的 `guard` 复核调用。不要修改宿主默认工具根或工作代理预设。

在 DSH 0.3.0-rc.5 中，`systemPrompt.tools` 可绕过工具注册表提供独立声明。公开的提示词回调无法过滤这部分列表。[请求工具过滤](../src/request-tools.ts)只适配当前 Nexus 主代理实例的 `step`，在记录请求头之前，将合并后的声明与本步 `ToolStep` 捕获的工具及当前白名单求交。名称、说明、参数和延迟加载标志均需匹配；同名只保留一次。原始 `systemPrompt.assemble()` 检查仍可看到各来源，实际请求和 `request/header` 仅含过滤后的工具。不改共享服务、原型、消息或系统正文，切换或卸载后恢复。`step` 是内部方法，升级 DSH 后需复核。

[快照准入](../src/runtime-context.ts)通过 `sessionProjections` 重放本会话的 `user/message` 和成功配对的 `compaction/start → compaction/summary → compaction/end`。`nexus:dispatch-limit` 通过预设注册为必需上下文，比较已提交的上限文本。仅首次、成功压缩后和上限变化重新准入；`nexus:dispatch-balance` 只随快照更新，派发回执返回剩余量。只有实际提交的 `runtime-context` 消耗一次机会；失败、取消和单独裁剪不会重置。投影从分叉继承区间之后计数，不改历史记录。

安装版 DSH 0.3.0-rc.5 在 `agent/pre-step` 后还会刷新必需来源并再次计算快照。公开的 `suppressRuntimeContext` 只能抑制可选项，因此仅对 Nexus 主代理实例适配内部 `runtimeContext.project`，不修改共享服务或原型，切换预设、销毁代理或卸载时还原。若压缩保留了相同的旧快照，使用临时接收对象上的 `retained: null` 请求原生重新生成，不写入真实投影。该内部接口不是公开的跨版本承诺，升级时须核实。

[客户端入口](../src/client/index.ts)在新会话与已启动会话的顶栏仅展示 Nexus 自定义预设下拉菜单和齿轮，使用 `pluginNavigation.openBundle` 进入 `plugins.bundle.config`，由 `layout.selectPanel(null)` 返回会话。从插件列表进入时不绑定会话。不得修改宿主 DOM、调用操作系统选择器或弹出原生确认框。

[预设管理](../src/profiles.ts)维护命名配置、默认项与全局版本。会话保存独立快照和预设标识，切换时不替换派遣账本。`dispatchLimit` 随预设保存，`dispatchCount` 仅在会话保存，不随账本裁剪。`startActivation` 前在会话串行队列内预扣，启动失败同队列返还，不跨原生启动持锁。已开始的会话只能切换到相同运行模式。全局操作不解析会话，不触发主代理模型选择。

[设置界面](../src/client/settings.ts)复用[菜单](../src/client/menu.ts)和[模型列表](../src/client/model-picker.ts)。[目录](../src/client/catalog.ts)只读 `remote.models.catalog()`，设置页不需要伪造会话。[派遣画布](../src/client/canvas.ts)显示主代理、已选模型和会话用量。添加和编辑在 HTML 模态窗口内完成，启用顺序决定默认模型。思考强度、使用场景和默认项在一次修改中提交。

[客户端存储](../src/client/store.ts)使用文档相对地址写入并单独 GET 确认。冲突或异常后同步最新状态，不重放 POST。宿主先按会话串行处理，提交时跨会话排序并复核版本，预设写入失败时尝试恢复会话快照。详见[模型选择说明](../docs/native-model-selection.md)。

## 专项验证

`node --test tests/menu.test.mjs` 检查预设文案、方向键导航、桌面和窄屏菜单定位。`node --test tests/plugin.test.mjs` 检查最小工具策略、全局偏好记忆、派遣参数校验、Store 并发点击合并、只读/写入边界、写串行化、真实 Git worktree 隔离与账本更新。

`node --test tests/models.test.mjs` 验证独立预设管理、会话切换、默认项、运行模式锁定、目录代际更新、输入校验、写后回读、冲突恢复与派遣。

`DSH_CLI="$DSH_INSTALL_DIR/lib/bin.js" ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/runtime-smoke.mjs --model-http` 运行[真实 HTTP 验收](../scripts/model-http-smoke.mjs)。临时 WebServer 仅监听本机随机端口，使用一次性隔离标识、真实 Connection、模型目录、JSON 存储和离线适配器。模拟 DeepSeek 账号和 API 发布同名同 ID 模型，核对写后 GET、关闭重开、409/422/503 恢复、宿主重启、实际子代理路由和主模型不变。运行 `scripts/client-smoke.mjs` 检查真实模块注册及分发。两项不代替真实界面点选。

`dsh-plugin-tools compat exec --version 0.4.0-alpha.1 --offline -- node scripts/client-smoke.mjs` 检查实际 DSH 分发的客户端脚本。将脚本换为 [runtime-smoke.mjs](../scripts/runtime-smoke.mjs) 可在独立目录使用离线模型验证真实宿主的最小工具掩码、预设锁定、全局偏好继承与只读子代理边界。最低版本为 `0.2.2-rc.5`。

`node --test tests/request-tools.test.mjs` 检查单步授权、同名伪造、声明顺序、其他输入保持原样和解绑。`DSH_CLI="$DSH_INSTALL_DIR/lib/bin.js" ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/runtime-smoke.mjs --tool-scope` 运行[工具范围验收](../scripts/tool-scope-smoke.mjs)。在临时宿主上用实际 PTC 注册表包含 `cua_run_code`，以本地工具模拟 MCP 名称和迟注册，并注入独立及冒用同名的纯声明；核对原始组装、实际离线请求、持久化请求头、调用拒绝、模型切换、预设切换、写入子代理及原生完成唤醒。不连接外部 MCP 服务器或控制桌面。

`node --test tests/runtime-context.test.mjs` 覆盖准入、重放、未提交提案、压缩闭合和实例还原。在 Desktop 环境下，`DSH_CLI="$DSH_INSTALL_DIR/lib/bin.js" ELECTRON_RUN_AS_NODE=1 "$DSH_NODE_EXECUTABLE" scripts/runtime-smoke.mjs --sessions` 运行[会话专项验收](../scripts/session-smoke.mjs)：在临时目录使用本机 DSH、离线模型和固定的本地 GUI 地址，核对模型实际接收的消息和 JSONL 会话事件，验证原生完成唤醒、异常停止、手动及局部压缩、失败取消、重试、重建宿主后查询和标准预设对照。

界面验收使用独立的 DSH 会话，在桌面和移动端检查明暗主题、顶栏下拉菜单、齿轮直达与图标返回、预设新建和管理、首轮锁定、画布连接、添加与编辑弹窗的关闭及焦点恢复、限额修改、模型停用与默认项、按模型编辑思考强度和场景、键盘与触摸交互。另从插件列表进入，验证预设库不改变当前会话。资源分发和定位计算不能替代实际点选。
