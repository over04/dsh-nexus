---
name: nexus-card-designer
description: 为 Nexus 设计、创建、修改或修复可复用的卡片模板，适用于方案确认、需求澄清、任务看板和结果报告。
---

# Nexus 卡片模板设计

**交互卡**以单题为单位设计，同组问题复用整套控件，最后一题显示整组的确认按钮。宿主会补齐题干和背景，需要定制排版时再绑定 `question` 和 `context`。

**展示卡**根据数据来源选择布局。任务看板直接绑定任务快照，保留标题或任务数，让进度和指标缺失时仍有内容可读。报告用结论分区概括结果，再按需加入明细、对比或文件。

修改时沿用原模板 ID，变更分区标识时同步更新 `bind` 和 `when.bind`。生成完整的 `template` 对象后，另行核对 Schema 中 `x-*` 标注的跨节点约束。

用户明确要求入库且 `nexus_template` 可用时，保存指定模板并按回执说明结果。其余模板以 JSON 草稿交付，单张用对象，多张组成数组。

## 模板结构

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "Nexus template",
  "type": "object",
  "additionalProperties": false,
  "required": ["id","name","description","mode","sections","ui"],
  "properties": {
    "id": {"$ref":"#/$defs/id","description":"模板在全局卡片库中的唯一标识。"},
    "name": {"$ref":"#/$defs/title","description":"卡片库中的显示名称，忽略大小写后仍须唯一。"},
    "description": {
      "type": "string",
      "maxLength": 1000,
      "pattern": "\\S",
      "not": {"pattern":"[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f]"},
      "description": "说明适用场景和所需信息，让代理能区分用途相近的模板。"
    },
    "mode": {"enum":["interactive","display"],"description":"interactive 用于请用户作出选择，display 用于发布任务进展或交付结果。"},
    "sections": {"type":"array","maxItems":12,"items":{"$ref":"#/$defs/section"},"x-uniqueBy":"id","description":"定义展示卡的数据分区，交互卡和仅使用内置数据的展示卡填空数组。"},
    "ui": {
      "type": "array",
      "minItems": 1,
      "maxItems": 100,
      "x-tree": {"maxDepth":8,"maxNodes":100,"uniqueBy":["id","field"],"maxFields":16},
      "description": "根节点的深度为 1，x-tree 的数量和唯一性限制适用于整棵树。"
    }
  },
  "if": {"properties":{"mode":{"const":"interactive"}}},
  "then": {
    "properties": {
      "sections": {"maxItems":0},
      "ui": {
        "items": {"$ref":"#/$defs/formNode"},
        "allOf": [
          {"contains":{"$ref":"#/$defs/hasPrimary"},"maxContains":1},
          {"contains":{"$ref":"#/$defs/hasSubmit"},"maxContains":1}
        ],
        "x-treeMaxOccurs": {"input:note":1,"checkbox:checked":1},
        "description": "布局包含一个主选择和一个 submit。主选择用 choices 或 select 绑定 options，事件为 select，省略 field。"
      }
    }
  },
  "else": {
    "properties": {
      "sections": {
        "if": {"minItems":1},
        "then": {
          "allOf": [
            {"contains":{"properties":{"kind":{"const":"summary"}}},"maxContains":1},
            {"contains":{"properties":{"kind":{"const":"telemetry"}}},"minContains":0,"maxContains":1}
          ]
        },
        "description": "设有分区时，必须包含一个结论分区，最多可包含一个宿主统计分区。"
      },
      "ui": {"items":{"$ref":"#/$defs/viewNode"},"contains":{"$ref":"#/$defs/hasContent"},"description":"至少一个节点通过 text 或 bind 提供展示内容。"}
    }
  },
  "$defs": {
    "id": {"type":"string","pattern":"^[a-z][a-z0-9-]{0,47}$","not":{"enum":["constructor","prototype"]}},
    "field": {"$ref":"#/$defs/id","not":{"enum":["id","index","checked","note","related","fields"]}},
    "title": {"type":"string","maxLength":64,"pattern":"^\\S(?:[\\s\\S]*\\S)?$","not":{"pattern":"[\\x00-\\x1f\\x7f]"}},
    "space": {"type":"integer","minimum":0,"maximum":32},
    "section": {
      "type": "object",
      "additionalProperties": false,
      "required": ["id","title","kind","required","limit"],
      "properties": {
        "id": {"$ref":"#/$defs/id","description":"分区在当前卡片内的唯一标识。"},
        "title": {"$ref":"#/$defs/title","description":"供填报和纯文本输出使用的分区名称，卡片上的小标题由节点的 title 指定。"},
        "kind": {
          "enum": ["summary","items","files","comparison","metrics","telemetry"],
          "description": "summary 提供独立结论，items 列出明细，files 列出文件，comparison 对比方案，metrics 提供数值指标，telemetry 引用宿主统计。"
        },
        "required": {"type":"boolean","description":"决定填报时是否必须提供该分区，结论必填，telemetry 由宿主填充。"},
        "highlight": {"type":"boolean","description":"编辑器用此字段标记重要明细，实际高亮需将列表节点的 style.tone 设为 warning。"},
        "limit": {"type":"integer","minimum":1,"maximum":2000,"description":"按分区累计字符数：结论统计正文，明细与对比统计标题和正文，文件统计路径，指标统计名称和单位。"}
      },
      "allOf": [
        {"if":{"properties":{"kind":{"const":"summary"}}},"then":{"properties":{"required":{"const":true},"limit":{"maximum":240}}}},
        {"if":{"properties":{"kind":{"enum":["items","comparison"]}}},"then":{"properties":{"limit":{"minimum":2}}}}
      ]
    },
    "container": {"enum":["stack","row","grid","group","fold"],"description":"stack 纵向排列，row 横向排列并自动换行，grid 按列排列，group 归类相关内容，fold 默认折叠次要内容。"},
    "style": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "tone": {"enum":["neutral","accent","success","warning","danger"],"description":"按内容含义选择默认、强调、成功、警告或危险配色。"},
        "align": {"enum":["start","center","end"],"description":"控制文字对齐方式，在 row 中还决定子项的纵向对齐位置。"},
        "gap": {"$ref":"#/$defs/space","description":"容器内相邻子节点之间的像素间距。"},
        "padding": {"$ref":"#/$defs/space","description":"节点内容与边缘之间的像素间距。"},
        "columns": {"type":"integer","minimum":1,"maximum":4,"description":"grid 默认排成两列，metrics 默认按可用宽度排列，窄屏下两者均改为单列。"}
      }
    },
    "when": {
      "type": "object",
      "additionalProperties": false,
      "required": ["bind","op"],
      "properties": {
        "bind": {"type":"string","description":"供显示条件读取的数据路径，可独立于节点的内容来源。"},
        "op": {"enum":["present","empty","eq","neq"],"description":"empty 匹配缺失值、空字符串或空数组，present 匹配其余值（含 0 和 false）。eq 和 neq 按类型和值判断相等或不等。"},
        "value": {"type":["string","number","boolean"],"maxLength":256,"description":"与绑定值比较的目标值，判断是否勾选时用 eq 和布尔值 true。"}
      },
      "if": {"properties":{"op":{"enum":["eq","neq"]}}},
      "then": {"required":["value"]},
      "else": {"properties":{"value":false}}
    },
    "node": {
      "type": "object",
      "required": ["id","type"],
      "properties": {
        "id": {"$ref":"#/$defs/id","description":"节点在整棵 ui 树中的唯一标识。"},
        "type": {"type":"string","description":"组件类型决定可用的数据源、事件和布局参数。"},
        "title": {"$ref":"#/$defs/title","description":"根据节点类型用作小标题、控件标签或按钮文案。"},
        "style": {"$ref":"#/$defs/style","description":"设置节点的配色、对齐和间距。"},
        "when": {"$ref":"#/$defs/when","description":"显示条件适用于纯展示内容，作用范围包括当前节点及其全部子节点。"}
      },
      "allOf": [
        {"if":{"properties":{"type":{"$ref":"#/$defs/container"}}},"else":{"properties":{"style":{"properties":{"gap":false}}}}},
        {"if":{"properties":{"type":{"enum":["grid","metrics"]}}},"else":{"properties":{"style":{"properties":{"columns":false}}}}}
      ]
    },
    "scalar": {
      "properties": {
        "type": {"enum":["heading","text","badge","stat"],"description":"heading 标出标题，text 承载正文，badge 标注状态，stat 突出单个数值。"},
        "text": {"type":"string","pattern":"\\S","maxLength":2000,"description":"固定文案使用 text，动态内容使用 bind。"}
      },
      "oneOf": [
        {"required":["text"]},
        {"required":["bind"]}
      ]
    },
    "divider": {"properties":{"type":{"const":"divider","description":"在相邻内容之间绘制分隔线。"}}},
    "formScalar": {
      "enum": ["question","context","taskId","index","note","checked"],
      "description": "question、context 和 taskId 分别提供题干、背景和关联任务标识，index 是从 0 开始的主选项序号，note 和 checked 是主备注和主勾选状态。"
    },
    "formNode": {
      "$ref": "#/$defs/node",
      "unevaluatedProperties": false,
      "properties": {
        "when": {"properties":{"bind":{"anyOf":[{"$ref":"#/$defs/formScalar"},{"const":"options"}],"description":"依据题目信息或当前主答案显示补充说明。"}}}
      },
      "if": {"required":["when"]},
      "then": {"not":{"$ref":"#/$defs/hasControl"}},
      "oneOf": [
        {
          "required": ["children"],
          "properties": {
            "type": {"$ref":"#/$defs/container","description":"安排同一道题的说明与控件。"},
            "children": {
              "type": "array",
              "items": {"$ref":"#/$defs/formNode"},
              "allOf": [
                {"contains":{"$ref":"#/$defs/hasPrimary"},"minContains":0,"maxContains":1},
                {"contains":{"$ref":"#/$defs/hasSubmit"},"minContains":0,"maxContains":1}
              ],
              "description": "子节点按数组顺序排列。",
              "maxItems": 100
            }
          }
        },
        {"$ref":"#/$defs/divider"},
        {"$ref":"#/$defs/scalar","properties":{"bind":{"$ref":"#/$defs/formScalar","description":"显示题目信息或实时回显主答案。"}}},
        {"required":["bind"],"properties":{"type":{"enum":["list","table"],"description":"以列表或表格提供只读的选项对照。"},"bind":{"const":"options","description":"取当前题目的全部候选项。"}}},
        {"required":["event"],"properties":{"type":{"const":"submit","description":"用 title 自定义确认按钮的文案。"},"event":{"const":"confirm","description":"用户点击确认按钮时提交整组答案。"}}},
        {"$ref":"#/$defs/answer"}
      ]
    },
    "answer": {
      "required": ["event"],
      "properties": {
        "field": {"$ref":"#/$defs/field","description":"附加控件用唯一的 field 标识，答案写入 fields[field]。"},
        "required": {"type":"boolean","description":"主选择始终必填，其他控件设为 true 时需填写或勾选后才能提交。"}
      },
      "if": {"properties":{"event":{"const":"select"}}},
      "then": {
        "properties": {
          "type": {"enum":["choices","select","multi"],"description":"choices 平铺单选项，select 提供下拉单选，multi 通过 field 收集多选答案。"},
          "event": {"const":"select","description":"主选择记录选项序号，附加单选记录名称，多选记录名称数组。"},
          "bind": {"const":"options","description":"复用题目提供的动态选项，主选择和附加选择均可使用。"},
          "showDescription": {"type":"boolean","description":"默认展示动态选项的说明，select 仅显示已选项的说明。"},
          "showRecommendation": {"type":"boolean","description":"默认标出题目中的推荐项。"},
          "options": {
            "type": "array",
            "minItems": 1,
            "maxItems": 12,
            "uniqueItems": true,
            "items": {"type":"string","maxLength":80,"pattern":"^\\S(?:.*\\S)?$","not":{"pattern":"[\\x00-\\x1f\\x7f]"}},
            "description": "附加选择控件可以自带一组名称唯一的固定选项。"
          }
        },
        "oneOf": [
          {"required":["bind"],"properties":{"type":{"enum":["choices","select"]},"field":false,"required":{"const":true},"options":false}},
          {"required":["field"],"oneOf":[{"required":["bind"]},{"required":["options"]}]}
        ]
      },
      "else": {
        "oneOf": [
          {
            "properties": {
              "type": {"const":"input","description":"适合单行回答，最多输入 512 个字符。"},
              "event": {"const":"note","description":"用户编辑时更新当前题目的文本答案。"},
              "bind": {"const":"note","description":"主备注绑定 note，其他单行回答用 field 区分。"}
            },
            "oneOf": [
              {"required":["bind"]},
              {"required":["field"]}
            ]
          },
          {
            "required": ["field"],
            "properties": {
              "type": {"const":"textarea","description":"适合较长的附加说明，最多输入 2048 个字符。"},
              "event": {"const":"note","description":"将多行文本写入 field 指定的答案字段。"},
              "bind": false
            }
          },
          {
            "properties": {
              "type": {"const":"checkbox","description":"用于确认一个独立事项。"},
              "event": {"const":"check","description":"以布尔值记录勾选状态。"},
              "bind": {"const":"checked","description":"主勾选框绑定 checked，其他勾选项用 field 区分。"}
            },
            "oneOf": [
              {"required":["bind"]},
              {"required":["field"]}
            ]
          }
        ]
      }
    },
    "block": {"type":"string","pattern":"^blocks\\.[a-z][a-z0-9-]{0,47}$","x-idFrom":"sections[].id","description":"blocks.<id> 指向 sections 中的分区，分区类型须与组件的 x-kind 匹配。"},
    "viewScalar": {
      "type": "string",
      "anyOf": [
        {
          "enum": ["title","summary","status","count","reason","progress"],
          "description": "title、summary、reason 分别表示标题、任务摘要和阻塞原因，可在填报时指定。status 是任务状态，count 是有效叶任务数，progress 是完成百分比。"
        },
        {
          "pattern": "^blocks\\.[a-z][a-z0-9-]{0,47}(\\.(text|status))?$",
          "x-kind": "summary",
          "description": "结论分区的根路径和 .text 均返回正文，.status 返回结论状态。",
          "x-idFrom": "sections[].id"
        },
        {
          "pattern": "^blocks\\.[a-z][a-z0-9-]{0,47}\\.data\\.(passed|failed|pending|warning)$",
          "x-kind": "telemetry",
          "description": "passed、failed 和 pending 分别提供通过、失败和待确认的数量，warning 为布尔标记。",
          "x-idFrom": "sections[].id"
        }
      ]
    },
    "viewNode": {
      "$ref": "#/$defs/node",
      "unevaluatedProperties": false,
      "properties": {
        "when": {"properties":{"bind":{"anyOf":[{"$ref":"#/$defs/viewScalar"},{"$ref":"#/$defs/block"},{"enum":["files","metrics","rounds","tasks","agents","phases"]}],"description":"可按任意内置数据或已声明的分区内容判断是否显示。"}}}
      },
      "oneOf": [
        {
          "required": ["children"],
          "properties": {
            "type": {"$ref":"#/$defs/container","description":"组织报告中各组内容的布局。"},
            "children": {"type":"array","items":{"$ref":"#/$defs/viewNode"},"description":"按数组顺序展示容器内的内容。","maxItems":100}
          }
        },
        {"$ref":"#/$defs/divider"},
        {"$ref":"#/$defs/scalar","properties":{"bind":{"$ref":"#/$defs/viewScalar","description":"显示单个任务字段、结论字段或验证统计值。"}}},
        {"$ref":"#/$defs/boundView"}
      ]
    },
    "boundView": {
      "required": ["bind"],
      "oneOf": [
        {
          "properties": {
            "type": {"enum":["list","table"],"description":"list 适合逐条阅读和查看详情，table 根据数据中的字段自动生成对比列。"},
            "bind": {
              "anyOf": [{"enum":["files","metrics","rounds","tasks","agents"]},{"$ref":"#/$defs/block","x-kind":["items","comparison","files","metrics"]}],
              "description": "引用内置集合或明细、对比、文件、指标分区。"
            }
          }
        },
        {"properties":{"type":{"const":"progress","description":"用进度条显示整体完成度。"},"bind":{"const":"progress","description":"有效叶任务的平均完成百分比取整后为 0 至 100，无有效叶任务时该值缺失。"}}},
        {"properties":{"type":{"const":"tasks","description":"按任务列出状态和备注。"},"bind":{"const":"tasks","description":"发布到任务时只取该任务，交付时取当前会话的任务。"}}},
        {"properties":{"type":{"const":"agents","description":"按子代理列出运行状态。"},"bind":{"const":"agents","description":"发布到任务时取该任务的参与者，交付时取会话中的子代理。"}}},
        {"properties":{"type":{"const":"rounds","description":"按轮次回顾任务进展。"},"bind":{"const":"rounds","description":"取最近 100 轮，有任务变更时保留该轮最后一次变更的标题和状态。"}}},
        {"properties":{"type":{"const":"files","description":"按文件类别分组展示路径和行号。"},"bind":{"anyOf":[{"const":"files"},{"$ref":"#/$defs/block","x-kind":"files"}],"description":"files 取宿主记录的文件，blocks.<id> 取报告中指定的文件。"}}},
        {"properties":{"type":{"const":"metrics","description":"并列呈现指标名称、数值和单位。"},"bind":{"anyOf":[{"const":"metrics"},{"$ref":"#/$defs/block","x-kind":"metrics"}],"description":"metrics 返回已完成任务数和任务总数，业务指标绑定自定义指标分区。"}}},
        {
          "properties": {
            "type": {"enum":["chart","ring"],"description":"chart 用条形比较数值，ring 用环形展示同单位、非负且总和大于零的各部分占比，单位混用或含负数时转为条形图。"},
            "bind": {"anyOf":[{"enum":["metrics","phases"]},{"$ref":"#/$defs/block","x-kind":["metrics","telemetry"]}],"description":"按占比展示时选择可相加的指标或阶段耗时。"}
          }
        },
        {"properties":{"type":{"const":"checks","description":"展示非零的验证计数，全部为零时提示暂无验证记录。"},"bind":{"$ref":"#/$defs/telemetry","description":"从宿主统计中读取验证结果。"}}},
        {
          "properties": {
            "type": {"const":"phases","description":"按阶段展示已上报的工作耗时。"},
            "bind": {"$ref":"#/$defs/telemetry","description":"直接绑定 phases 或引用指定的 telemetry 分区。"},
            "chart": {"enum":["ring","bars","list"],"description":"默认用环形图展示占比，也可用 bars 比较耗时或用 list 列出数值。"},
            "format": {"enum":["clock","short"],"description":"默认的 clock 显示时钟格式，short 显示紧凑时长。"},
            "showTotal": {"type":"boolean","description":"默认显示各阶段的总耗时。"},
            "showRatio": {"type":"boolean","description":"默认显示每个阶段占总耗时的比例。"},
            "hideEmpty": {"type":"boolean","description":"设为 true 时隐藏有记录但耗时为零的阶段，默认值为 false。"}
          }
        }
      ]
    },
    "telemetry": {"anyOf":[{"const":"phases"},{"$ref":"#/$defs/block","x-kind":"telemetry"}]},
    "hasPrimary": {
      "anyOf": [
        {"properties":{"type":{"enum":["choices","select"]},"field":false}},
        {"required":["children"],"properties":{"children":{"contains":{"$ref":"#/$defs/hasPrimary"}}}}
      ]
    },
    "hasSubmit": {"anyOf":[{"properties":{"type":{"const":"submit"}}},{"required":["children"],"properties":{"children":{"contains":{"$ref":"#/$defs/hasSubmit"}}}}]},
    "hasControl": {"anyOf":[{"required":["event"]},{"required":["children"],"properties":{"children":{"contains":{"$ref":"#/$defs/hasControl"}}}}]},
    "hasContent": {"anyOf":[{"required":["bind"]},{"required":["text"]},{"required":["children"],"properties":{"children":{"contains":{"$ref":"#/$defs/hasContent"}}}}]}
  }
}
```
