// 从 Frontend 运行 node src/features/chapters/writingAssist.bench.mjs。
// 仅在内存中构建，Chrome 使用临时配置目录；不加载应用、仓库或用户数据。
import { spawn } from "node:child_process"
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { build, version } from "vite"

function fixture() {
  const frame = () => new Promise(resolve => requestAnimationFrame(() => resolve()))
  const settle = async () => { await frame(); await frame(); await frame() }
  const row = "林舟在窗下等阿舟，林舟远还在渡口。" + "雨又下了起来。".repeat(4) + "\n\n"
  let view, people, basis, slot, index, assist
  const peopleOf = () => Array.from({ length: 200 }, (_, i) => ({
    id: String(i), name: ["林舟", "林舟远"][i] ?? `甲某${i}`, aliases: [i < 2 ? "阿舟" : `乙某${i}`],
    role: "过客", status: "在场", background: "夜渡", personality: "", goal: "", birthDate: "1990",
  }))
  const update = (namesChanged) => {
    if (assist) return assist.update(view, people, basis, true)
    if (namesChanged) index = indexNames(people)
    closeCompletion(view)
    view.dispatch({ effects: slot.reconfigure(writingAssist(index, basis)) })
  }
  document.body.innerHTML = `<style>.cm-editor {width:800px;height:540px;font:16px/1.6 sans-serif}
    .cm-scroller {overflow:auto}</style>`
  window.reset = () => { window.stats = { scans: 0, chars: 0, indexes: 0 } }
  reset()
  window.mount = async (size) => {
    view?.destroy()
    slot = new Compartment()
    people = peopleOf()
    basis = { label: "章节", date: "2020" }
    assist = makeAssist?.(id => window.pinned = id, id => window.inspected = id)
    window.assist = assist
    window.updateAssist = enabled => assist.update(view, people, basis, enabled)
    window.hasCompletion = () => completionStatus(view.state)
    if (!assist) index = indexNames(people)
    window.view = view = new EditorView({
      parent: document.body,
      doc: row.repeat(Math.ceil(size / row.length)).slice(0, size),
      extensions: [minimalSetup, autocompletion(), assist?.extension ?? slot.of(writingAssist(index, basis)), EditorView.lineWrapping],
    })
    assist?.update(view, people, basis, true)
    view.focus()
    await settle()
    return { size, ranges: view.visibleRanges }
  }
  window.runBatch = async kind => {
    for (let i = 0; i < 20; i++) {
      if (kind === "edit") view.dispatch({ changes: { from: 6 + i, insert: "雪" } })
      else {
        if (kind === "date") basis = { ...basis, date: String(2021 + i) }
        else people = people.map((p, j) => j ? p : { ...p, background: `夜渡${i}` })
        update(kind === "description")
      }
      await frame()
    }
    await settle()
    return stats
  }
  window.target = async (selector = ".cm-person-name", n = 0) => {
    await settle()
    const r = document.querySelectorAll(selector)[n].getBoundingClientRect()
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  }
  document.addEventListener("mousemove", () => window.moved = performance.now(), true)
  window.shown = async () => {
    while (performance.now() - moved < 1500) {
      await frame()
      const card = document.querySelector(".cm-person-info")
      if (!card) continue
      const r = card.getBoundingClientRect()
      if (document.elementFromPoint(r.left + 5, r.top + 5)?.closest(".cm-person-info"))
        return Math.round(performance.now() - moved)
    }
    throw Error("悬浮卡未显示")
  }
}

const entry = fileURLToPath(new URL("writingAssist.fixture.js", import.meta.url))
const { output } = await build({
  configFile: false, logLevel: "error",
  build: { write: false, target: "esnext", rollupOptions: { input: entry, output: { format: "iife" } } },
  plugins: [{
    name: "assist-bench", enforce: "pre",
    resolveId: id => id === entry ? entry : null,
    load: id => id === entry ? `
      import { minimalSetup } from "codemirror"
      import { EditorView } from "@codemirror/view"
      import { Compartment } from "@codemirror/state"
      import { autocompletion, closeCompletion, completionStatus } from "@codemirror/autocomplete"
      import { indexNames } from "./characterNames"
      import * as api from "./writingAssist"
      const { writingAssist, createWritingAssist: makeAssist } = api
      ;(${fixture})()` : null,
    transform(code, id) {
      if (!id.endsWith("/characterNames.ts")) return
      const scan = code.includes("function matchNames(") ? "matchNames" : "mentions"
      return code.replace(new RegExp(`function ${scan}\\([^\\n]+\\{`), "$& window.stats.scans++; window.stats.chars += to - from;")
        .replace(/function indexNames\([^\n]+\{/, "$& window.stats.indexes++;")
    },
  }],
})

const profile = await mkdtemp(join(tmpdir(), "assist-bench-"))
const chrome = spawn(process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [
  "--headless", "--remote-debugging-pipe", `--user-data-dir=${profile}`, "--no-first-run",
  "--disable-background-networking", "--disable-sync", "--window-size=1280,800", "about:blank",
], { stdio: ["ignore", "ignore", "inherit", "pipe", "pipe"] })
let seq = 0, buffer = "", sessionId
const requests = new Map()
chrome.stdio[4].setEncoding("utf8").on("data", chunk => {
  const parts = (buffer + chunk).split("\0")
  buffer = parts.pop()
  for (const part of parts) {
    const { id, result, error } = JSON.parse(part)
    if (!id) continue
    const { resolve, reject } = requests.get(id)
    requests.delete(id)
    if (error) reject(Error(error.message))
    else resolve(result)
  }
})
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++seq
    requests.set(id, { resolve, reject })
    chrome.stdio[3].write(JSON.stringify({ id, sessionId, method, params }) + "\0")
  })
}
async function evaluate(expression) {
  const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
  if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
  return result.result.value
}
const move = point => send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point })
async function click(selector, n = 0, from) {
  const coords = await evaluate(`target("${selector}", ${n})`)
  if (from) {
    for (let i = 1; i < 24; i++) await move({
      x: from.x + i * (coords.x - from.x) / 24, y: from.y + i * (coords.y - from.y) / 24,
    })
  }
  await move(coords)
  for (const type of ["mousePressed", "mouseReleased"])
    await send("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, ...coords })
}
async function checkInteractions() {
  await evaluate("mount(2000)")
  const show = async n => {
    const point = await evaluate(`target('.cm-person-name', ${n})`)
    await move(point)
    await evaluate("shown()")
    return point
  }
  const alias = await show(1)
  await click(".cm-person-info [aria-pressed]", 1, alias)
  assert.equal(await evaluate("view.hasFocus && document.querySelector('.cm-person-info strong').textContent.includes('林舟远')"), true)
  await click(".cm-person-info > button")
  assert.equal(await evaluate("view.hasFocus && window.pinned"), "1")
  await show(0)
  await evaluate("runBatch('date')")
  await evaluate("runBatch('description')")
  assert.match(await evaluate("document.querySelector('.cm-person-info').textContent"), /夜渡19.*2040/)
  await click(".cm-person-info > button", 1)
  assert.equal(await evaluate("view.hasFocus && window.inspected"), "0")
  await show(0)
  assert.deepEqual(await evaluate("[assist.close(view), assist.close(view)]"), [true, false])
  await show(1)
  await evaluate("view.scrollDOM.scrollTop += 100; target()")
  assert.equal(await evaluate("!!document.querySelector('.cm-person-info')"), false)
  await move({ x: 920, y: 600 })
  await send("Input.imeSetComposition", { text: "林", selectionStart: 1, selectionEnd: 1 })
  await evaluate("new Promise(r => setTimeout(r, 200))")
  assert.deepEqual(await evaluate("[view.compositionStarted, hasCompletion()]"), [true, null])
  await send("Input.insertText", { text: "林" })
  await evaluate("new Promise(r => setTimeout(r, 200))")
  assert.equal(await evaluate("view.state.doc.sliceString(0, 3)"), "林林舟")
  assert.equal(await evaluate("hasCompletion()"), "active")
  await evaluate("updateAssist(false)")
  assert.equal(await evaluate("!!hasCompletion() || !!document.querySelector('.cm-person-name')"), false)
  await evaluate("updateAssist(true)")
  assert.equal(await evaluate("!!document.querySelector('.cm-person-name')"), true)
  await send("Input.imeSetComposition", { text: "舟", selectionStart: 1, selectionEnd: 1 })
  await send("Input.insertText", { text: "舟" })
  await evaluate("new Promise(r => setTimeout(r, 200))")
  assert.equal(await evaluate("view.state.doc.sliceString(0, 4)"), "林舟林舟")
  assert.equal(await evaluate("view.posAtDOM(document.querySelector('.cm-person-name'))"), 0)
  console.log("同名、固定、查看档案、焦点、实时资料、滚动、IME 与开关检查通过")
}
const task = async () => (await send("Performance.getMetrics")).metrics.find(m => m.name === "TaskDuration").value * 1000
const exited = new Promise(resolve => chrome.once("exit", resolve))
try {
  console.log((await send("Browser.getVersion")).product, process.arch, "Vite", version)
  const { targetInfos } = await send("Target.getTargets")
  const { targetId } = targetInfos.find(t => t.type === "page")
  sessionId = (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId
  await send("Performance.enable")
  await evaluate(output[0].code)
  for (const size of process.argv.includes("--check") ? [] : [2000, 100000]) {
    console.log(await evaluate(`mount(${size})`))
    const hoverMs = [], taskMs = []
    for (let i = 0; i < 5; i++) {
      await move({ x: 920, y: 600 })
      const point = await evaluate("target()")
      const start = await task()
      await move(point)
      hoverMs.push(await evaluate("shown()"))
      taskMs.push(+(await task() - start).toFixed(2))
    }
    console.log({ hoverMs, taskMs })
    await move({ x: 920, y: 600 })
    await evaluate("target()")
    for (const kind of ["edit", "date", "description"]) {
      await evaluate("reset()")
      const start = await task()
      const counts = await evaluate(`runBatch("${kind}")`)
      console.log(kind, { ...counts, taskMs: +(await task() - start).toFixed(2) })
      if (kind === "edit") assert(counts.scans > 0 && counts.chars > 0, "匹配插桩未生效")
    }
  }
  if (process.argv.includes("--check") || await evaluate("!!window.assist")) await checkInteractions()
} finally {
  chrome.kill()
  await exited
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
