import type { Environment } from "vitest/environments"

// 只让 Vite 编译客户端事件（默认 Node 环境输出 SSR 模板），宿主节点由测试渲染器提供。
export default {
  name: "map-renderer",
  viteEnvironment: "client",
  setup() {
    return { teardown() {} }
  },
} satisfies Environment
