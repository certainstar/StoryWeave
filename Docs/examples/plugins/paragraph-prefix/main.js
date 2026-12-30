// 当范围是选区时，选区里的第一段也被视为一个段落起点。
function run({ text, options }) {
  const prefix = options.value.trim()
  if (!prefix) return { kind: "report", text: "没有填写前缀。" }
  const replacement = text.replace(/(^|\r?\n[ \t]*\r?\n)(?=\S)/g,
    (_, separator) => separator + prefix)
  return { kind: "replace", text: replacement }
}
