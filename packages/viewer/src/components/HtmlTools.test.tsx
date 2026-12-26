import * as Tooltip from "@radix-ui/react-tooltip"
import { fireEvent, render, screen } from "@testing-library/react"
import { expect, it, vi } from "vitest"
import { HtmlTools } from "./HtmlTools"

it.each(["pointerCancel", "lostPointerCapture"] as const)(
  "ends movement on %s and ignores stale pointer events",
  (end) => {
    render(
      <Tooltip.Provider>
        <HtmlTools
          content="Test"
          filename="morsel.html"
          format="html"
          onToggle={vi.fn()}
          raw={false}
        />
      </Tooltip.Provider>,
    )
    const trigger = screen.getByRole("button", { name: "HTML tools" })
    expect(trigger).toHaveAccessibleDescription(/arrow keys/)
    const capture = vi.spyOn(trigger, "setPointerCapture").mockImplementation(() => {})
    const pointer = { pointerId: 3, button: 0, isPrimary: true, clientX: 20, clientY: 20 }
    fireEvent.pointerDown(trigger, pointer)
    expect(capture).toHaveBeenCalledWith(3)
    fireEvent.pointerMove(trigger, { ...pointer, clientX: 100 })
    const position = trigger.style.cssText
    fireEvent[end](trigger, pointer)
    fireEvent.pointerMove(trigger, { ...pointer, clientX: 500 })
    expect(trigger.style.cssText).toBe(position)
    fireEvent.click(trigger, { detail: 1 })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    fireEvent.pointerDown(trigger, pointer)
    expect(capture).toHaveBeenCalledTimes(2)
  },
)
