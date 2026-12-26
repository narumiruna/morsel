import { Cross2Icon, DotsHorizontalIcon, ExclamationTriangleIcon } from "@radix-ui/react-icons"
import { VisuallyHidden } from "@radix-ui/themes"
import {
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import { DocumentActions, type DocumentActionsProps } from "./DocumentActions"
import "../styles/html-tools.css"

const arrows = new Map<string, [number, number]>([
  ["ArrowUp", [0, -16]],
  ["ArrowDown", [0, 16]],
  ["ArrowLeft", [-16, 0]],
  ["ArrowRight", [16, 0]],
])

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(value, max))
}

function placePanel(trigger: HTMLElement, panel: HTMLElement) {
  const { left, right, top, bottom, width, height } = trigger.getBoundingClientRect()
  const gap = 8
  const spaceRight = window.innerWidth - right
  const spaceBelow = window.innerHeight - bottom
  const panelWidth = panel.offsetWidth
  if (Math.max(left, spaceRight) >= panelWidth + 2 * gap) {
    panel.style.maxBlockSize = ""
    const x = left > spaceRight ? left - panelWidth - gap : right + gap
    const y = top + (height - panel.offsetHeight) / 2
    panel.style.left = `${x}px`
    panel.style.top = `${clamp(y, gap, window.innerHeight - panel.offsetHeight - gap)}px`
  } else {
    // A centered trigger on a phone needs the list above or below it, not over it.
    panel.style.maxBlockSize = `${Math.max(top, spaceBelow) - 2 * gap}px`
    const x = left + (width - panelWidth) / 2
    const y = top > spaceBelow ? top - panel.offsetHeight - gap : bottom + gap
    panel.style.left = `${clamp(x, gap, window.innerWidth - panelWidth - gap)}px`
    panel.style.top = `${y}px`
  }
}

type Drag = { id: number; x: number; y: number; left: number; top: number }

export function HtmlTools({
  badges,
  onToggle,
  ...document
}: DocumentActionsProps & { badges?: ReactNode }) {
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDialogElement>(null)
  const drag = useRef<Drag | null>(null)
  const moved = useRef(false)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ x: 1, y: 0.72 })
  const [announcement, setAnnouncement] = useState("")

  function move(left: number, top: number) {
    // Fractions of the available travel keep the button reachable on rotation.
    setPosition({
      x: clamp((left - 14) / Math.max(1, window.innerWidth - 44 - 28), 0, 1),
      y: clamp((top - 12) / Math.max(1, window.innerHeight - 44 - 24), 0, 1),
    })
  }

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0 || drag.current) return
    moved.current = false
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch (error) {
      if (error instanceof DOMException && error.name === "NotFoundError") return
      throw error
    }
    const { left, top } = event.currentTarget.getBoundingClientRect()
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top }
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current
    if (!start || start.id !== event.pointerId) return
    const dx = event.clientX - start.x
    const dy = event.clientY - start.y
    if (!moved.current && Math.hypot(dx, dy) < 5) return
    moved.current = true
    move(start.left + dx, start.top + dy)
  }

  function endDrag(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerId !== drag.current?.id) return
    drag.current = null
    if (moved.current) setAnnouncement("HTML tools moved")
  }

  function dismiss() {
    panel.current?.close()
  }

  useLayoutEffect(() => {
    const button = trigger.current
    const tools = panel.current
    if (!open || !button || !tools) return
    tools.showModal()
    tools.scrollTop = 0
    const place = () => {
      placePanel(button, tools)
      tools.querySelector(":focus")?.scrollIntoView({ block: "nearest" })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(tools)
    window.addEventListener("resize", place)

    // Fallback for browsers without dialog light dismissal.
    const outside = (event: MouseEvent) => {
      if (event.target !== tools) return
      const { left, right, top, bottom } = tools.getBoundingClientRect()
      if (
        event.clientX < left ||
        event.clientX > right ||
        event.clientY < top ||
        event.clientY > bottom
      ) {
        tools.close()
      }
    }
    if (!("closedBy" in HTMLDialogElement.prototype)) tools.addEventListener("click", outside)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", place)
      tools.removeEventListener("click", outside)
    }
  }, [open])

  const side = position.x < 0.5 ? "right" : "left"
  return (
    <>
      <button
        ref={trigger}
        className="html-tools-trigger"
        style={{ "--x": position.x, "--y": position.y } as CSSProperties}
        type="button"
        aria-label="HTML tools"
        aria-describedby={`${id}-help`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={id}
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onClick={(event) => {
          if (moved.current && event.detail !== 0) return
          event.currentTarget.focus({ preventScroll: true })
          setOpen(true)
        }}
        onKeyDown={(event) => {
          const delta = arrows.get(event.key)
          if (!delta) return
          event.preventDefault()
          const { left, top } = event.currentTarget.getBoundingClientRect()
          move(left + delta[0], top + delta[1])
          setAnnouncement(`HTML tools moved ${event.key.slice(5).toLowerCase()}`)
        }}
      >
        <DotsHorizontalIcon aria-hidden="true" width="24" height="24" />
      </button>
      <VisuallyHidden aria-live="polite">{announcement}</VisuallyHidden>
      <dialog
        id={id}
        ref={panel}
        className="html-tools"
        aria-label="HTML tools"
        closedby="any"
        onClose={() => setOpen(false)}
      >
        <div className="document-meta">{badges}</div>
        <DocumentActions
          {...document}
          onToggle={() => {
            dismiss()
            onToggle()
          }}
        />
        <nav aria-label="Main navigation">
          <a href="/" aria-label="Morsel home">
            Morsel
          </a>
          <a href="/manage/shares">Shares</a>
          <a href="/settings">Settings</a>
        </nav>
        <div className="html-tools-move">
          <span id={`${id}-help`}>Drag or use arrow keys to move.</span>
          <button
            type="button"
            onClick={() => {
              setPosition({ x: side === "left" ? 0 : 1, y: position.y })
              setAnnouncement(`HTML tools moved ${side}`)
              dismiss()
            }}
          >
            Move {side}
          </button>
        </div>
        <p className="html-tools-warning">
          <ExclamationTriangleIcon aria-hidden="true" />
          This page runs code from the author. Do not enter sensitive information. Downloaded HTML
          runs outside this sandbox.
        </p>
        <button
          type="button"
          className="html-tools-close"
          aria-label="Close HTML tools"
          onClick={dismiss}
        >
          <Cross2Icon aria-hidden="true" />
        </button>
      </dialog>
    </>
  )
}
