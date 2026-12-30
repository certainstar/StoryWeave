import { validateInput, validateResult, type PluginCommand, type PluginResult } from "./manifest"

const punctuation: Record<string, string> = { ",": "，", ";": "；", "?": "？", "!": "！" }

function trimLineEnds(text: string) {
  return text.replace(/[^\r\n]+/g, line => {
    let end = line.length
    while (end && (line[end - 1] === " " || line[end - 1] === "\t" || line[end - 1] === "\u3000")) end--
    return line.slice(0, end)
  })
}

function chinesePunctuation(text: string) {
  let fence: string | undefined
  // 只处理明确的中文上下文；整行跳过代码、链接和缩进行，宁可少改。
  return text.replace(/[^\r\n]+/g, line => {
    const marker = /^\s*(`{3,}|~{3,})(.*)$/.exec(line)
    if (marker) {
      if (!fence) fence = marker[1]
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = undefined
      return line
    }
    if (fence || /`|:\/\/|(?:www\.|mailto:)|^\s*(?:\t| {4})/i.test(line)) return line
    return line
      .replace(/(\p{Script=Han})([,;?!])(?=\p{Script=Han})/gu,
        (_, prefix: string, mark: string) => prefix + punctuation[mark])
      .replace(/(\p{Script=Han})([?!])(?=[”’」』）】]*[ \t]*$)/gu,
        (_, prefix: string, mark: string) => prefix + punctuation[mark])
  })
}

export function runPipeline(command: PluginCommand, text: string, value: string): PluginResult {
  validateInput(text, value)
  for (const step of command.steps ?? []) {
    switch (step.module) {
      case "trim-line-ends":
        text = trimLineEnds(text)
        break
      case "collapse-blank-lines":
        text = text.replace(/(\r?\n)(?:[ \t\u3000]*\r?\n){2,}/g, "$1$1")
        break
      case "chinese-punctuation":
        text = chinesePunctuation(text)
        break
      case "word-frequency": {
        const word = value.trim()
        if (!word) throw new Error("请填写要统计的词。")
        let count = 0
        let from = 0
        for (let at = text.indexOf(word, from); at !== -1; at = text.indexOf(word, from)) {
          count++
          from = at + word.length
        }
        return { kind: "report", text: `「${word}」出现 ${count} 次（按原文精确匹配，不重复计数）。` }
      }
    }
  }
  return validateResult({ kind: "replace", text })
}
