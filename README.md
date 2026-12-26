# DSH Nexus

适用于 DSH Web 和 Desktop 的多代理协作插件。

[![DSH Web 与 Desktop](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Web%20%7C%20Desktop-2563eb)](#功能)
[![Git 安装](https://img.shields.io/badge/%E5%AE%89%E8%A3%85-Git-047857)](#git-安装)
[![DSH >=0.2.2-rc.5 <=0.4.0-alpha.2](https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.5%20%3C%3D0.4.0--alpha.2-6d28d9)](docs/compatibility.md)

## 功能

新建会话时选择 **Nexus**。顶栏可切换子代理预设和本次会话的交付模板，齿轮打开「代理派遣」「任务看板」「卡片模板」三页设置。从插件页进入设置时，编辑的是预设库。

| 功能 | 说明 |
| :--- | :--- |
| **任务协作** | 主代理管理目标、依赖和负责人，任务可拆分、合并、移交、多人协作或跨轮重开。子代理只更新获分配的分支，完成通知由 DSH 送达主代理。 |
| **代理派遣** | 设置子代理运行模式、模型顺序、思考强度和使用场景。会话派发上限统计新建子代理的数量，续派不重复计数。文件访问遵循 DSH 的工作目录和沙箱设置。 |
| **任务看板** | 顶栏圆环打开看板。按任务或代理搜索，查看轮次、版本变更、阶段耗时、验证结果和文件。宽屏使用右侧栏，窄屏使用弹窗。 |
| **多会话全景** | 可对比同一工作区中已加载、未归档的 Nexus 主会话。切换或停止子代理、打开文件仅针对当前会话。 |
| **阶段与提醒** | 按工具名、命令前缀或文件路径设置阶段和匹配顺序。可配置空闲时段压缩、重复验证、连续测试和测试用时占比提醒。 |
| **方案确认** | 在同一张卡片中确认相关问题，也可稍后从输入区重新打开。已确认的选项在同一会话、相同问题和适用范围下复用。 |
| **卡片模板** | 复制内置模板或新建模板，用可视化编辑器或 Schema 调整组件并预览。交互模板用于方案确认，展示模板用于任务进度、轮次小结、任务变更、异常提醒和最终回复。 |
| **交付卡片** | 点击条目查看判断依据，点击文件打开代码。已交付的卡片保留当时的内容和模板，不随模板编辑改变。 |

## Git 安装

```sh
dsh plugin --profile web add git+https://github.com/over04/dsh-nexus.git#dev
```

Desktop 安装入口：「插件 → 添加插件」。

[兼容性报告](https://github.com/over04/dsh-nexus/blob/dev/docs/compatibility.md) · [插件图标](https://github.com/over04/dsh-nexus/blob/dev/docs/icon.svg) · [插件索引](https://github.com/over04/plugin-index)
