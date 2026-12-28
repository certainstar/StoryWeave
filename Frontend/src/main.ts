import { createApp } from "vue"  // 创建应用
import { createPinia } from "pinia"  // 状态管理
import App from "./App.vue"  // 应用组件
import { router } from "./router"  // 路由
import "./styles/main.scss"  // 样式

const app = createApp(App)  // 创建应用
const pinia = createPinia()
app.use(pinia)  // 使用状态管理
app.use(router)  // 使用路由

import { useWorkspace } from "./stores/workspace"
import { VIEWS } from "./domain/types"
router.beforeEach(async (to, from) => {
  if (!from.name) return true
  const store = useWorkspace()
  if (to.name === "home" && store.project) return store.closeProject()
  if (!store.project) return true
  if (typeof to.params.id === "string" && to.params.id !== store.project.id) {
    if (!await store.loadProject(to.params.id)) return false
  }
  const target = VIEWS.find(view => view.id === to.name)
  if (target && !store.enabled(target.id)) return { name: "overview", params: to.params, replace: true }
  if (to.name === from.name) return true
  return store.guardLeave()
})

app.mount("#app")  // 挂载应用
