import spacing from "../../../Docs/examples/plugins/clean-spacing/manifest.json?raw"
import prefixManifest from "../../../Docs/examples/plugins/paragraph-prefix/manifest.json?raw"
import prefixScript from "../../../Docs/examples/plugins/paragraph-prefix/main.js?raw"

export const pluginExamples = [
  {
    id: "example.clean-spacing",
    name: "清理段落间距",
    format: "JSON",
    description: "把连续空行缩成一行。",
    files: [{ name: "manifest.json", path: "examples/plugins/clean-spacing/manifest.json", source: spacing }],
  },
  {
    id: "example.paragraph-prefix",
    name: "段首前缀",
    format: "JSON + JavaScript",
    description: "给每段开头加上你输入的文字。",
    files: [
      { name: "manifest.json", path: "examples/plugins/paragraph-prefix/manifest.json", source: prefixManifest },
      { name: "main.js", path: "examples/plugins/paragraph-prefix/main.js", source: prefixScript },
    ],
  },
] as const

export type PluginExampleId = typeof pluginExamples[number]["id"]
