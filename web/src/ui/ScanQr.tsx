import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, ImageUp } from 'lucide-react'
import { totpProblem } from '../lib/items'
import { decodeImage, decodeVideo, loadDecoder } from '../lib/qr'
import { ErrorText, Modal, Spinner } from './kit'

/** Reads a one-time-code QR from the camera, an image file or a pasted screenshot. */
export function ScanQrModal({ onClose, onResult }: { onClose: () => void; onResult: (link: string) => void }) {
  const [mode, setMode] = useState<'image' | 'camera'>('image')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const accept = (text: string | null) => {
    if (!text) return setError('No QR code found. Try a sharper or closer image.')
    const problem = totpProblem(text)
    if (problem) return setError(problem)
    onResult(text.trim())
  }

  const fromFile = async (file: Blob | undefined | null) => {
    if (!file) return
    if (!file.type.startsWith('image/')) return setError('Choose an image file.')
    setBusy(true); setError(null)
    try { accept(await decodeImage(file)) } catch { setError('That image couldn’t be read.') } finally { setBusy(false) }
  }

  // Paste a screenshot anywhere while the dialog is open
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((i) => i.type.startsWith('image/'))
      if (item) { e.preventDefault(); void fromFile(item.getAsFile()) }
      else {
        const text = e.clipboardData?.getData('text') ?? ''
        if (/^otpauth/i.test(text.trim())) { e.preventDefault(); setError(null); accept(text) }
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })

  // Portal: the dialog is often opened from inside a <label> or <form>
  return createPortal(
    <Modal title="Scan QR Code" onClose={onClose}>
      <div className="segmented" role="group" aria-label="Scan from" style={{ marginBottom: 14 }}>
        <button aria-pressed={mode === 'image'} onClick={() => { setMode('image'); setError(null) }}><ImageUp size={16} />Image</button>
        <button aria-pressed={mode === 'camera'} onClick={() => { setMode('camera'); setError(null) }}><Camera size={16} />Camera</button>
      </div>
      {mode === 'image' ? (
        <button type="button" className={`dropzone ${dragging ? 'over' : ''}`} onClick={() => input.current?.click()} disabled={busy}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)}
          onDrop={(e) => { e.preventDefault(); setDragging(false); void fromFile(e.dataTransfer.files[0]) }}
          style={{ width: '100%', minHeight: 180 }}>
          {busy ? <Spinner /> : <ImageUp size={26} />}
          <strong>Choose a screenshot or photo</strong>
          <span className="muted small">or drop it here, or paste it with {navigator.platform.includes('Mac') ? '⌘V' : 'Ctrl+V'}</span>
        </button>
      ) : <CameraScan onText={(t) => { setError(null); accept(t) }} onError={setError} />}
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { void fromFile(e.target.files?.[0]); e.target.value = '' }} />
      <ErrorText>{error}</ErrorText>
      <p className="muted small" style={{ marginTop: 12 }}>
        Use the QR code a site shows when you turn on two-factor authentication. The image never leaves your browser.
      </p>
    </Modal>,
    document.body,
  )
}

function CameraScan({ onText, onError }: { onText: (t: string) => void; onError: (e: string) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const [ready, setReady] = useState(false)
  const last = useRef('')
  const cb = useRef({ onText, onError })
  cb.current = { onText, onError }
  useEffect(() => {
    let stream: MediaStream | null = null
    let timer = 0
    let stopped = false
    ;(async () => {
      try {
        await loadDecoder()
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false })
        if (stopped) return stream.getTracks().forEach((t) => t.stop())
        const v = video.current!
        v.srcObject = stream
        await v.play()
        setReady(true)
        timer = window.setInterval(() => {
          const text = decodeVideo(v)
          if (text && text !== last.current) { last.current = text; cb.current.onText(text) }
        }, 250)
      } catch (e) {
        const name = (e as DOMException).name
        cb.current.onError(name === 'NotAllowedError' ? 'Camera access was blocked. Allow it in your browser’s site settings, or use an image.'
          : name === 'NotFoundError' ? 'No camera found. Use an image instead.' : 'The camera couldn’t be started.')
      }
    })()
    return () => { stopped = true; window.clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()) }
  }, [])
  return (
    <div className="qr-camera">
      <video ref={video} muted playsInline />
      {ready ? <span className="qr-frame" aria-hidden /> : <Spinner />}
    </div>
  )
}
