# DSH Nexus

适用于 DSH Web 和 Desktop 的多代理协作插件。

[![DSH Web 与 Desktop](https://img.shields.io/badge/%E5%B9%B3%E5%8F%B0-Web%20%7C%20Desktop-2563eb)](#功能)
[![Git 安装](https://img.shields.io/badge/%E5%AE%89%E8%A3%85-Git-047857)](#git-安装)
[![DSH >=0.2.2-rc.5 <=0.4.0-alpha.2](https://img.shields.io/badge/DSH-%3E%3D0.2.2--rc.5%20%3C%3D0.4.0--alpha.2-6d28d9)](docs/compatibility.md)

## 功能

| 功能 | 说明 |
| :--- | :--- |
| **任务分派** | 主代理拆分任务，写入任务指定最小验证范围和是否更新测试文件。 |
| **任务看板** | 点击顶栏圆环查看本轮阶段耗时、验证结果和变更文件，切换或停止子代理。宽屏使用右侧栏，窄屏使用弹窗。 |
| **方案确认** | 在弹窗选择方案并补充说明。稍后决定时，从输入区上方重新打开。 |
| **回复模板** | 在设置中为预设绑定模板，或从顶栏临时切换。通过「管理模板」复制、编辑、排序和预览板块。 |
| **交付卡片** | 点击条目查看判断依据，点击文件打开代码，使用「复制交付」复制分区文本。 |
| **子代理预设** | 顶栏切换预设，点击齿轮设置运行模式、模型和思考强度。 |
| **派发上限** | 单独设置每个会话可新建的子代理数量。 |

## Git 安装

```sh
dsh plugin --profile web add git+https://github.com/over04/dsh-nexus.git#dev
```

Desktop 安装入口：「插件 → 添加插件」。

[兼容性报告](https://github.com/over04/dsh-nexus/blob/dev/docs/compatibility.md) · [插件图标](https://github.com/over04/dsh-nexus/blob/dev/docs/icon.svg) · [插件索引](https://github.com/over04/plugin-index)
