# Nexus 子代理模型选择

## 客户端入口

顶栏在 `conversation.hero.options` 或 `conversation.session.header.utilities` 使用 `useDocumentPortal`；输入区的 `conversation.input.model.options` 使用原生 `openPane` 打开 `conversation.input.model.pane`。同一会话的两个入口共用 `modelDirectories.directoryFor(sessionId)` 和一份 `SessionSettings`，不调用主模型的选择接口。

DSH 0.3.0-rc.5 未将主模型控件公开为可替换保存回调的通用选择器。Nexus 使用正式发布的槽位、目录、本地化文案和主题变量，按原生 `ModelSelect`、`MenuGroup` 的行结构和交互呈现同一份列表，不导入宿主内部组件。提供方分组区分同名模型，行内仅显示名称、供应商徽章与勾选或保存状态；图片和推理能力用于辅助说明，不追加模型 ID。

目录超过四项时显示搜索框；方向键导航，Enter 或 Tab 确认，Escape 返回。桌面端打开搜索时聚焦输入框，触摸设备不主动唤起键盘。菜单允许连续勾选，首个模型用于默认派遣。仅单选且模型支持时提供推理等级。没有 DSH 子代理默认模型时不再额外列出默认选项。

## 保存与恢复

请求通过当前载体的文档相对路径 `api/nexus/dispatch` 发送。每次写入携带会话 ID 和读取到的版本。宿主按 `provider`、`model` 的组合核对主目录，校验推理能力，不读取子代理模型授权列表。已持久化但尚未挂载的会话可通过 DSH 的 `sessionController.resolveAgent` 恢复；只有当前 Nexus 主会话可读写。

会话记录与新会话默认值依次写入并核对。默认值写入失败时尝试恢复原会话记录。存储服务不提供跨记录事务，进程中断不等同于可捕获的写入失败。

客户端在最后一次提交后独立读取会话设置，核对递增版本、预设、提供方和模型顺序、推理等级及跟随状态。旧快照和不匹配的响应不能单独确认成功。版本冲突、目录变更或连接中断后自动回读，保留可操作的最新选择，不自动重发写入。底部使用原生 `reportFailure`，顶栏使用短暂提示；保存错误不会替换选项或使整个菜单失效。

## 验收

隔离宿主验证命令见[开发笔记](../.agents/development.md)。真实 HTTP 验收覆盖用户操作调用的共享客户端逻辑、DSH 目录和存储、重启恢复及离线派遣，不代替实际窗口内的交互与主题验收。
