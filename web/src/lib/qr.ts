/** QR decoding for one-time-code setup (from an image file, a pasted screenshot or the camera). */
type JsQR = typeof import('jsqr').default
let decoder: JsQR | null = null

/** Loads the decoder (kept out of the main bundle). */
export async function loadDecoder(): Promise<void> {
  decoder ??= (await import('jsqr')).default
}

const MAX_SIDE = 1600

function decodeCanvas(source: CanvasImageSource, width: number, height: number): string | null {
  const scale = Math.min(1, MAX_SIDE / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w; canvas.height = h
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(source, 0, 0, w, h)
  const data = ctx.getImageData(0, 0, w, h)
  return decoder!(data.data, w, h, { inversionAttempts: 'attemptBoth' })?.data ?? null
}

/** The QR code's text in an image, or null when there isn't one. */
export async function decodeImage(file: Blob): Promise<string | null> {
  await loadDecoder()
  const bitmap = await createImageBitmap(file)
  try { return decodeCanvas(bitmap, bitmap.width, bitmap.height) } finally { bitmap.close() }
}

/** One frame of a playing video. Call `loadDecoder` first. */
export function decodeVideo(video: HTMLVideoElement): string | null {
  if (!video.videoWidth || !decoder) return null
  return decodeCanvas(video, video.videoWidth, video.videoHeight)
}
