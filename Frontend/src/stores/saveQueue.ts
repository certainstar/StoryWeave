type Save = (isCurrent: () => boolean) => Promise<void>

interface Entry {
  save: Save
  version: number
  timer?: ReturnType<typeof setTimeout>
  running?: Promise<void>
  failure?: { error: unknown }
}

/** 不同对象可以并行。同一对象只保留最新写入，已发出的请求由所有等待者共享。 */
export function createSaveQueue(delay: number, onChange: (cancelled?: boolean) => void) {
  const entries = new Map<string, Entry>()
  let version = 0

  function schedule(key: string, save: Save) {
    const entry: Entry = entries.get(key) ?? { save, version }
    entries.set(key, entry)
    entry.save = save
    entry.version = ++version
    entry.failure = undefined
    clearTimeout(entry.timer)
    if (!entry.running) entry.timer = setTimeout(() => start(key, entry), delay)
    onChange()
  }

  async function run(key: string, entry: Entry) {
    // 等待期间若又有编辑，旧的成功或失败都不能结算新版本。
    while (true) {
      const { save, version } = entry
      const isCurrent = () => entry.version === version
      try {
        await save(isCurrent)
        if (!isCurrent()) continue
        entries.delete(key)
      } catch (error) {
        if (!isCurrent()) continue
        entry.failure = { error }
      }
      entry.running = undefined
      onChange()
      return
    }
  }

  function start(key: string, entry: Entry) {
    if (entry.running) return entry.running
    clearTimeout(entry.timer)
    entry.failure = undefined
    entry.running = run(key, entry)
    onChange()
    return entry.running
  }

  async function flush(): Promise<boolean> {
    // 仅重试调用前已失败的任务；等待过程中新增的 key 也必须落盘。
    let firstPass = true
    while (entries.size) {
      const work: Promise<void>[] = []
      for (const [key, entry] of entries) {
        if (firstPass || !entry.failure) work.push(start(key, entry))
      }
      if (!work.length) return false
      firstPass = false
      await Promise.all(work)
    }
    return true
  }

  /** 只撤回尚未发出的草稿；已提交的请求必须等待仓库返回。 */
  function cancelPending(key: string) {
    const entry = entries.get(key)
    if (!entry || entry.running) return
    clearTimeout(entry.timer)
    entries.delete(key)
    version++
    onChange(true)
  }

  return {
    schedule,
    flush,
    cancelPending,
    get version() { return version },
    get pending() { return entries.size > 0 },
    get writing() {
      for (const entry of entries.values()) {
        if (entry.running) return true
      }
      return false
    },
    get failure() {
      for (const entry of entries.values()) {
        if (entry.failure) return entry.failure
      }
    },
  }
}
