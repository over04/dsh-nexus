# Nexus 子代理模型选择

## 客户端入口

顶栏在 `conversation.hero.options` 或 `conversation.session.header.utilities` 使用 `useDocumentPortal`；输入区的 `conversation.input.model.options` 使用原生 `openPane` 打开 `conversation.input.model.pane`。同一会话的两个入口共用 `modelDirectories.directoryFor(sessionId)` 和一份 `SessionSettings`，不调用主模型的选择接口。

Nexus 使用 DSH 的槽位、目录、本地化文案和主题变量。模型按提供方分组，行内显示名称、供应商徽章、启用状态和右箭头。点击模型行进入该模型的设置，只有「启用模型」开关改变启用状态。

目录超过四项时显示搜索框。桌面端打开搜索时聚焦输入框，触摸设备不主动唤起键盘。列表内用方向键导航，Enter 或 Tab 进入模型设置，Escape 逐级返回。返回列表时保留搜索词和原来的位置。

每个模型均可单独编辑使用场景，初始为空。点击「保存」、按 Ctrl/Cmd + Enter 或返回列表时写入。关闭浮层后，未保存的草稿在当前会话的两个入口间共享。支持思考强度的模型显示各自的档位，启用多个模型时也可分别设置。停用模型或选择跟随主代理不会删除这些设置。

## 保存与恢复

请求通过当前载体的文档相对路径 `api/nexus/dispatch` 发送。每次写入携带会话 ID 和读取到的版本。宿主按 `provider`、`model` 的组合核对主目录，校验推理能力，不读取子代理模型授权列表。已持久化但尚未挂载的会话可通过 DSH 的 `sessionController.resolveAgent` 恢复；只有当前 Nexus 主会话可读写。

会话记录与新会话默认值依次写入并核对。默认值写入失败时尝试恢复原会话记录。存储服务不提供跨记录事务，进程中断不等同于可捕获的写入失败。

客户端在最后一次提交后独立读取会话设置，核对递增版本、预设、已启用模型顺序、各模型的思考强度和使用场景及跟随状态。版本冲突、目录变更或连接中断后自动回读，不自动重发写入。底部使用原生 `reportFailure`，顶栏使用短暂提示。

默认派遣使用首个启用的模型。`list_subagent_models` 只返回已启用且可用的模型及非空的使用场景。派遣时按提供方和模型使用对应的思考强度，单次指定的档位优先；使用场景不传入子代理模型参数。

## 验收

隔离宿主验证命令见[开发笔记](../.agents/development.md)。真实 HTTP 验收覆盖用户操作调用的共享客户端逻辑、DSH 目录和存储、重启恢复及离线派遣，不代替实际窗口内的交互与主题验收。
