export const MAX_BYTES = 2 * 1024 * 1024
export const MAX_SIDE = 4096
const MAX_SOURCE = 32 * 1024 * 1024
const badImage = "底图损坏或格式不符，请选择 PNG、JPEG 或 WebP 图片。"

export function checkSize(width: number, height: number) {
  if (!(width > 0 && height > 0)) throw new Error(badImage)
  if (Math.max(width, height) > 16384 || width * height > 40_000_000) {
    throw new Error("原图超过 4000 万像素或单边超过 16384 像素，请先缩小图片。")
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// 在交给浏览器分配解码缓冲区前，先按文件头校验真实格式与原始像素量。
export function checkHeader(data: ArrayBuffer, mime: string) {
  if (data.byteLength < 24) throw new Error(badImage)
  const view = new DataView(data)
  const byte = (i: number) => view.getUint8(i)
  const word = (i: number) => view.getUint16(i, true)
  const tag = (i: number) => view.getUint32(i)
  if (mime === "image/png" && tag(0) === 0x89504e47 && tag(4) === 0x0d0a1a0a && tag(12) === 0x49484452) {
    return checkSize(tag(16), tag(20))
  }
  if (mime === "image/webp" && tag(0) === 0x52494646 && tag(8) === 0x57454250 && data.byteLength >= 30) {
    switch (tag(12)) {
      case 0x56503858: // VP8X
        return checkSize(1 + word(24) + byte(26) * 65536, 1 + word(27) + byte(29) * 65536)
      case 0x5650384c: // VP8L
        return checkSize(1 + (word(21) & 0x3fff), 1 + ((view.getUint32(21, true) >>> 14) & 0x3fff))
      case 0x56503820: // VP8
        return checkSize(word(26) & 0x3fff, word(28) & 0x3fff)
    }
  }
  if (mime === "image/jpeg" && view.getUint16(0) === 0xffd8) {
    let i = 2
    while (i + 8 < data.byteLength && byte(i) === 0xff) {
      const kind = byte(i + 1)
      if (kind === 0xff) { i++; continue }
      if (kind === 0xda || kind === 0xd9) break
      const size = view.getUint16(i + 2)
      if (size < 2 || i + 2 + size > data.byteLength) break
      if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind) && size >= 7) {
        return checkSize(view.getUint16(i + 7), view.getUint16(i + 5))
      }
      i += size + 2
    }
  }
  throw new Error(badImage)
}

function encode(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      // 不支持 WebP 编码的 WebView 会回退到 PNG，保留透明通道并继续按体积缩小。
      if (!blob?.size || !["image/webp", "image/png", "image/jpeg"].includes(blob.type)) {
        reject(new Error("无法压缩底图，请尝试较小的图片。"))
      } else resolve(blob)
    }, "image/webp", quality)
  })
}

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(new Error("无法读取压缩后的图片。"))
    reader.readAsDataURL(blob)
  })
}

export async function prepareAsset(file: File) {
  if (file.size > MAX_SOURCE) throw new Error("原图不能超过 32 MiB，请先压缩图片。")
  checkHeader(await file.arrayBuffer(), file.type)
  const url = URL.createObjectURL(file)
  const canvas = document.createElement("canvas")
  try {
    const image = new Image()
    image.src = url
    await image.decode().catch(() => { throw new Error(badImage) })
    // 解码器会应用 EXIF 旋转，最终纸张比例以实际解码结果为准。
    let { width, height } = checkSize(image.naturalWidth, image.naturalHeight)
    const context = canvas.getContext("2d")
    if (!context) throw new Error("当前环境无法处理图片。")
    while (Math.max(width, height) >= 1) {
      canvas.width = width
      canvas.height = height
      context.imageSmoothingQuality = "high"
      context.drawImage(image, 0, 0, width, height)
      for (const quality of [0.92, 0.8, 0.68]) {
        const blob = await encode(canvas, quality)
        if (blob.size <= MAX_BYTES) return { url: await dataUrl(blob), bytes: blob.size, width, height }
        if (blob.type === "image/png") break
      }
      if (Math.max(width, height) <= 512) break
      width = Math.max(1, Math.floor(width * 0.78))
      height = Math.max(1, Math.floor(height * 0.78))
    }
    throw new Error("压缩后仍超过 2 MiB，请选择较小的底图。")
  } finally {
    URL.revokeObjectURL(url)
    canvas.width = canvas.height = 0
  }
}
