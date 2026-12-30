# 插件开发指南

## 试跑一次

1. 在「设置 → 插件 → 插件开发文档」导入「清理段落间距」。回到插件列表，展开它并点「启用」。
2. 打开一章，在两段之间留几行空行，再选中这两段。打开「插件工具」，选择「收起多余空行」和「当前选区」。
3. 点「运行并预览」。确认建议后再点「应用到正文」；如果不满意，可以关掉窗口，已经应用的修改也可以撤销。

内置示例无需找文件，不会覆盖已经安装的同 ID 插件。导入自己的插件时，点「导入插件」并选择插件目录里的 `manifest.json`。应用会读取同目录的 `main.js`，不用再选一次脚本。

## 从哪个示例开始？

- **只用 JSON**：从[清理段落间距的清单](examples/plugins/clean-spacing/manifest.json)复制一份，先改 `id` 和 `name`，再改 `steps`。这种方式不用写代码，桌面和浏览器都能用，但只能组合内置模块。
- **用 JavaScript 写规则**：将[段首前缀的清单](examples/plugins/paragraph-prefix/manifest.json)和[脚本](examples/plugins/paragraph-prefix/main.js)放在同一目录，改清单里的 `id` 和 `name`，再改 `main.js` 里的 `run`。这种方式能自行决定如何修改正文或生成报告，只能在桌面版运行，不能联网或读写文件。

两种方式都不需要 npm 或打包工具，也不能安装 VS Code 的 `.vsix` 扩展。

## 改清单：`manifest.json`

- `apiVersion` 写 `1`；`name` 是插件列表里的名称，`version` 写成 `1.0.0` 这样的三段数字，`description` 可省略。
- `id` 需要自取，例如 `myname.clean-spacing`。插件 ID 与命令 ID 都用小写英文字母、数字、点、下划线或连字符，以字母或数字开头，最多 80 字符。`storyweave.` 是官方插件前缀。
- `commands` 写 1–16 项。每项有唯一的 `id`、在编辑器里显示的 `title`，以及可读取的范围 `scopes`。可以写 `["selection", "chapter"]`，也可以只允许其中一种；不要重复。需要用户输入时，加上 `prompt`，例如 `"prompt": "前缀"`。
- `kind` 写 `pipeline` 时，每条命令须有 1–16 个 `steps`。写 `javascript` 时不要填写 `steps`；同一插件的命令共用 `main.js` 中的 `run`。

文件使用 UTF-8，不添加未列出的字段。清单不超过 64 KiB，脚本不超过 128 KiB。名称、命令标题、输入提示各不超过 120 字节，描述不超过 600 字节。

## JSON：可用的步骤

`steps` 按顺序执行。例如，收掉多余的段落空行：

```json
"steps": [{ "module": "collapse-blank-lines" }]
```

- `trim-line-ends`：删除行尾的空格、制表符和全角空格。
- `collapse-blank-lines`：连续空行只留一行。
- `chinese-punctuation`：把明确处于中文语境的半角 `, ; ? !` 换为全角，保留数字格式、链接和标记为代码的内容。
- `word-frequency`：精确统计用户输入的词，不重叠计数，只出报告。命令须有 `prompt`，此步骤须放在最后。

## JavaScript：从一条报告开始

```js
function run({ text }) {
  const lines = text.split("\n").length
  return { kind: "report", text: `所选范围有 ${lines} 行。` }
}
```

`run` 必须是全局同步函数。它收到 `text`（原文）、`scope`（`selection` 或 `chapter`）和 `options.value`（用户输入，没填时是空串）。没有书名、项目路径或其他章节。

- 返回 `{ kind: "report", text: "检查结果" }`，只显示报告。
- 返回 `{ kind: "replace", text: "新正文" }`，预览替换整个授权范围。如果 `text` 是空串，确认应用会删除该范围的正文。

输入与结果各不超过 512 KiB，参数不超过 1024 字节。不要返回 Promise 或额外字段。脚本没有 DOM、Node.js、Tauri 或模块加载，也受运行时间、内存、栈和并发限制。

## 改完怎么重试？

同一个本地插件 ID 通过文件重新导入时会替换旧版本并停用，启用后再试；导入失败会保留旧版本。找不到命令时先查插件是否启用；只允许选区的命令要先选中文字。预览过期时，关掉面板再运行一次。

卸载不会撤销已应用的修改。插件和启用状态不随项目导出。
