// Cache the original encoded bytes by image identity. A resized canvas has a
// distinct identity so only unchanged images can bypass the canvas encoder.
const encoded = new WeakMap()

export function rememberImages(gltf, json, bin) {
  for (const [texture, link] of gltf.parser.associations) {
    if (!texture.isTexture || !texture.image || encoded.has(texture.image)) continue
    const image = json.images?.[json.textures?.[link.textures]?.source]
    if (!image || !['image/jpeg', 'image/png'].includes(image.mimeType)) continue
    const view = json.bufferViews[image.bufferView]
    if (!view) continue
    const begin = view.byteOffset || 0
    const bytes = bin.subarray(begin, begin + view.byteLength)
    encoded.set(texture.image, new Blob([bytes], { type: image.mimeType }))
  }
}

// Three r180 has a texture hook only after image encoding. Wrap the writer
// locally to keep unchanged JPEG and data maps lossless over repeated edits.
export function reuseImages(writer) {
  const fallback = writer.processImage.bind(writer),
    indices = new Map()
  writer.processImage = (image, format, flipY, mime) => {
    const blob = encoded.get(image)
    if (!blob || flipY) return fallback(image, format, flipY, mime)
    if (!indices.has(image)) {
      const entry = { mimeType: blob.type }
      const i = (writer.json.images ??= []).push(entry) - 1
      indices.set(image, i)
      writer.pending.push(
        writer.processBufferViewImage(blob).then((view) => {
          entry.bufferView = view
          writer.json.bufferViews[view].byteLength = blob.size
        }),
      )
    }
    return indices.get(image)
  }
  return {}
}

// Canvas PNG output repeats the noise in RGB and adds alpha. Emit true
// 8-bit grayscale (PNG color type 0) so only one sample is stored per pixel.
export async function grayPng(canvas) {
  const { width, height } = canvas
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data
  const rows = new Uint8Array(height * (width + 1))
  for (let y = 0; y < height; y++) {
    const start = y * (width + 1) + 1
    for (let x = 0; x < width; x++) rows[start + x] = pixels[4 * (y * width + x)]
  }
  const stream = new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))
  const data = new Uint8Array(await new Response(stream).arrayBuffer())
  const out = new Uint8Array(57 + data.length),
    dv = new DataView(out.buffer)
  out.set([137, 80, 78, 71, 13, 10, 26, 10])
  let offset = 8
  const crcTable = Uint32Array.from({ length: 256 }, (_, x) => {
    for (let i = 0; i < 8; i++) x = (x >>> 1) ^ (x & 1 ? 0xedb88320 : 0)
    return x
  })
  function chunk(type, bytes) {
    dv.setUint32(offset, bytes.length)
    out.set(new TextEncoder().encode(type), offset + 4)
    out.set(bytes, offset + 8)
    let crc = 0xffffffff
    const end = offset + 8 + bytes.length
    for (let i = offset + 4; i < end; i++) crc = crcTable[(crc ^ out[i]) & 255] ^ (crc >>> 8)
    dv.setUint32(end, ~crc)
    offset = end + 4
  }
  const header = new Uint8Array(13),
    fields = new DataView(header.buffer)
  fields.setUint32(0, width)
  fields.setUint32(4, height)
  header[8] = 8
  chunk('IHDR', header)
  chunk('IDAT', data)
  chunk('IEND', new Uint8Array())
  return out
}
