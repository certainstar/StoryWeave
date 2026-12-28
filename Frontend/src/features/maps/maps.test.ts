import { effectScope, reactive } from "vue"
import { afterEach, describe, expect, it, vi } from "vitest"
import { advance, begin, complete } from "./drawing"
import { checkHeader, checkSize, MAX_BYTES, prepareAsset } from "./mapAsset"
import {
  editable, locate, MapHistory, newLayer, newMap, project, putFeature, reorder, stamps,
  trace, translate, updateLayer, zoomAt, type MapFeature, type StoryMap,
} from "./model"
import { useMapDocument } from "./useMapDocument"

function fixture() {
  const map = newMap()
  const layer = map.layers[0]
  const feature: MapFeature = {
    id: "town", type: "place", points: [[80, 100]], label: "城门", chapterId: "ch1", worldId: "world1",
  }
  layer.features.push(feature)
  return { map, layer, feature }
}

describe("地图坐标与画笔", () => {
  it("平移后围绕指针缩放，指针下的地图坐标保持不变", () => {
    const camera = { x: -120, y: 25, scale: .5 }
    const next = zoomAt(camera, [120, 180], 4)
    expect(project([120, 180], camera)).toEqual([480, 310])
    expect(project([120, 180], next)).toEqual([480, 310])
  })

  it("笔刷按路径长度采样，线条可闭合，重复点不会破坏采样", () => {
    expect(stamps([[1, 0], [4, 0], [4, 0], [9, 0]], 4)).toEqual([[1, 0], [5, 0], [9, 0]])
    expect(trace([[0, 0], [50, 50], [0, 50]], true)).toMatch(/^M0,0 C.* Z$/)
    expect(trace([[0, 0], [50, 50]], false)).not.toContain("NaN")
  })

  it.each(["road", "river", "route", "region"] as const)("%s 只提交完整笔画，临时点不进入地图", type => {
    const { map, layer } = fixture()
    const stroke = begin(map, layer.id, type, [20, 10])!
    expect(complete(map, stroke)).toBe(map)
    advance(map, stroke, [100, 100])
    if (type === "region") expect(complete(map, stroke)).toBe(map)
    advance(map, stroke, [5000, -5])
    expect(layer.features).toHaveLength(1)
    const drawn = complete(map, stroke)
    expect(drawn.layers[0].features[1].points).toEqual([[20, 10], [100, 100], [1200, 0]])
    expect(map.layers[0].features).toHaveLength(1)
  })

  it("移动保留关联，顶点改形不移动其他点，撞边不改变相对距离", () => {
    const { map, layer, feature } = fixture()
    const select = begin(map, layer.id, "select", [80, 100], feature.id)!
    advance(map, select, [121, 249])
    expect(locate(complete(map, select), feature.id)?.feature).toEqual({ ...feature, points: [[121, 249]] })
    expect(feature.points).toEqual([[80, 100]])
    const path: MapFeature = { id: "p", points: [[10, 50], [80, 100]], type: "road", label: "" }
    const updated = putFeature(map, layer.id, path)
    const reshape = begin(updated, layer.id, "select", [13, 51], path.id, 0)!
    advance(updated, reshape, [13, 51])
    expect(complete(updated, reshape)).toBe(updated)
    advance(updated, reshape, [33, 61])
    expect(locate(complete(updated, reshape), path.id)?.feature.points).toEqual([[30, 60], [80, 100]])
    expect(translate(path.points, [-20, 800], map)).toEqual([[0, 790], [70, 840]])
  })

  it.each([{ locked: true }, { visible: false }, { opacity: 0 }])("只读层 %o 仍可被反向定位，不能画、拖、擦或改关联", patch => {
    const { map, layer, feature } = fixture()
    const next = updateLayer(map, layer.id, patch)
    expect(editable(next.layers[0])).toBe(false)
    expect(locate(next, feature.id)?.feature.label).toBe("城门")
    expect(begin(next, layer.id, "forest", [30, 40])).toBeNull()
    expect(begin(next, layer.id, "select", [30, 40], feature.id)).toBeNull()
    expect(putFeature(next, layer.id, { ...feature, chapterId: "new" })).toBe(next)
    const clear = begin(next, layer.id, "erase", [0, 0], feature.id)!
    expect(complete(next, clear)).toBe(next)
  })

  it("一次擦除跨越多层，撤销恢复原顺序与所有地点，分支编辑废弃重做", () => {
    const { map, layer, feature } = fixture()
    const top = newLayer("道路")
    top.features.push({ ...feature, id: "b" })
    map.layers.push(top)
    const next = reorder(map, layer.id, 1)
    expect(next.layers[0]).toBe(top)
    expect(reorder(next, layer.id, 1)).toBe(next)
    const clear = begin(next, top.id, "erase", [0, 0], "b")!
    advance(next, clear, [30, 40], feature.id)
    const erased = complete(next, clear)
    expect(erased.layers.flatMap(item => item.features)).toEqual([])
    const history = new MapHistory()
    history.record({ map: next })
    expect(history.step({ map: erased })?.map).toEqual(next)
    expect(history.step({ map: next }, true)?.map).toEqual(erased)
    history.step({ map: erased })
    history.record({ map: next })
    expect(history.step({ map }, true)).toBeUndefined()
  })
})

function documents() {
  const store = reactive({
    maps: [] as StoryMap[],
    scheduleStudio: vi.fn(),
    saveMapAsset: vi.fn(),
    mapAsset: vi.fn(async (_id: string): Promise<string | null> => null),
    deleteStudio: vi.fn(async () => true),
  })
  const scope = effectScope()
  const doc = scope.run(() => useMapDocument(store))!
  return { store, doc, scope }
}

describe("地图草稿和底图队列", () => {
  it("打开空白图、空格标题、预设图层均不落档，完整笔画只排队一次，连续标题输入合并为一次撤销", () => {
    const { doc, store, scope } = documents()
    doc.open()
    doc.change({ ...doc.map.value, title: " " })
    doc.change(updateLayer(doc.map.value, doc.map.value.layers[0].id, { name: "山脉" }))
    const map = doc.map.value
    const gesture = begin(map, map.layers[0].id, "mountain", [10, 15])!
    advance(map, gesture, [80, 30])
    expect(store.maps).toHaveLength(0)
    expect(store.scheduleStudio).not.toHaveBeenCalled()
    expect(store.mapAsset).not.toHaveBeenCalled()
    doc.change(complete(map, gesture))
    expect(store.scheduleStudio).toHaveBeenCalledExactlyOnceWith("map", map.id)
    doc.change({ ...doc.map.value, title: "雪" }, "title")
    doc.change({ ...doc.map.value, title: "雪山" }, "title")
    expect(store.maps).toHaveLength(1)
    doc.step()
    expect(store.maps[0].title).toBe("未命名地图 1")
    doc.step(true)
    expect(store.maps[0].title).toBe("雪山")
    expect(store.saveMapAsset).not.toHaveBeenCalled()
    scope.stop()
  })

  it("切图时隔离迟到的底图，普通撤销不会清掉底图，清除用 null 并可重做", async () => {
    const { doc, store, scope } = documents()
    store.maps.push(newMap(), newMap())
    let done!: (value: string) => void
    store.mapAsset.mockImplementationOnce(() => new Promise(resolve => { done = resolve }))
      .mockResolvedValueOnce("data:image/png;base64,YQ==")
    doc.open(store.maps[0])
    doc.open(store.maps[1])
    await Promise.resolve()
    done("stale")
    await Promise.resolve()
    expect(doc.asset.value).toBe("data:image/png;base64,YQ==")
    doc.change({ ...doc.map.value, title: "江南" })
    doc.step()
    expect(store.saveMapAsset).not.toHaveBeenCalled()
    doc.change(doc.map.value, undefined, null)
    doc.step()
    doc.step(true)
    expect(store.saveMapAsset.mock.calls).toEqual([
      [store.maps[1].id, null], [store.maps[1].id, "data:image/png;base64,YQ=="], [store.maps[1].id, null],
    ])
    scope.stop()
  })

  it("底图读取失败不阻止笔画撤销，删除失败保留原地图", async () => {
    const { doc, store, scope } = documents()
    store.maps.push(fixture().map)
    store.mapAsset.mockRejectedValueOnce(new Error("read"))
    store.deleteStudio.mockResolvedValueOnce(false)
    doc.open(store.maps[0])
    await Promise.resolve()
    expect(doc.loadFailed.value).toBe(true)
    doc.change(updateLayer(doc.map.value, doc.map.value.layers[0].id, { visible: false }))
    expect(doc.canStep()).toBe(true)
    doc.step()
    expect(store.maps[0].layers[0].visible).toBe(true)
    expect(await doc.remove()).toBe(false)
    expect(doc.stored.value).toBe(true)
    expect(store.saveMapAsset).not.toHaveBeenCalled()
    scope.stop()
  })
})

describe("底图校验与压缩", () => {
  afterEach(() => { vi.unstubAllGlobals() })
  it("拒绝伪造 MIME、零尺寸、解码过大或超限的原图，按比例缩至长边 4096", async () => {
    const header = new ArrayBuffer(24)
    const data = new DataView(header)
    data.setUint32(0, 0x89504e47)
    data.setUint32(4, 0x0d0a1a0a)
    data.setUint32(12, 0x49484452)
    data.setUint32(16, 8192)
    data.setUint32(20, 4096)
    expect(checkHeader(header, "image/png")).toEqual({ width: 4096, height: 2048 })
    expect(() => checkHeader(header, "image/jpeg")).toThrow(/格式/)
    expect(() => checkHeader(new ArrayBuffer(2), "image/png")).toThrow(/损坏/)
    expect(() => checkSize(0, 30)).toThrow()
    expect(() => checkSize(8192, 8192)).toThrow(/像素/)
    await expect(prepareAsset({ size: 33 * 1024 * 1024 } as File)).rejects.toThrow(/32 MiB/)
  })

  it("识别 JPEG 变长段及 WebP 扩展头，压缩始终以编码后字节数为限", async () => {
    const header = new Uint8Array(32)
    header.set([255, 216, 255, 224, 0, 4, 1, 2, 255, 194, 0, 17, 8, 0, 32, 0, 64])
    expect(checkHeader(header.buffer, "image/jpeg")).toEqual({ width: 64, height: 32 })
    header.set(new TextEncoder().encode("RIFF....WEBPVP8X"))
    header.set([255, 1, 0, 255, 0, 0], 24)
    expect(checkHeader(header.buffer, "image/webp")).toEqual({ width: 512, height: 256 })
    const encode = vi.fn((cb: (blob: Partial<Blob>) => void, type: string, quality: number) =>
      cb({ type, size: quality > .8 ? MAX_BYTES + 1 : MAX_BYTES }))
    vi.stubGlobal("Image", class { naturalWidth = 512; naturalHeight = 256; async decode() {} })
    vi.stubGlobal("FileReader", class {
      result = "data:image/webp;base64,YQ=="
      onload!: () => void
      readAsDataURL() { this.onload() }
    })
    vi.stubGlobal("document", { createElement: () => ({
      getContext: () => ({ drawImage: vi.fn() }), toBlob: encode,
    }) })
    const result = await prepareAsset(new File([header], "image.webp", { type: "image/webp" }))
    expect(result.bytes).toBe(MAX_BYTES)
    expect(encode).toHaveBeenCalledTimes(2)
  })
})
