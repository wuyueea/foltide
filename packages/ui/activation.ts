import { useRef, type KeyboardEvent } from 'react'

function composing(event: KeyboardEvent) {
  return event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229
}

// Attach only to discrete commands or their group. A held key can follow
// focus into a new command before the user releases it.
export function singleEnter(event: KeyboardEvent) {
  if (event.key !== 'Enter' || !event.repeat || composing(event)) return
  if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement) event.preventDefault()
}

// Bind both phases to the same group of native controls. The caller's
// reveal returns false if the target needed to be brought back into view.
export function useSpaceRelease(selector: string, reveal: (target: HTMLElement) => boolean) {
  const pressed = useRef<HTMLElement | null>(null)
  function cancel() { pressed.current = null }
  function space(event: KeyboardEvent) {
    const target = event.target
    if (event.key !== ' ' || !(target instanceof HTMLElement) || !target.matches(selector)) return
    // A covering layer may have consumed the repeat to reveal the target.
    if (event.defaultPrevented || composing(event)) return cancel()
    const visible = reveal(target)
    if (event.type === 'keydown') {
      if (!visible) cancel()
      else if (!event.repeat) pressed.current = target
      if (!visible || event.repeat) event.preventDefault()
      return
    }
    const activate = visible && pressed.current === target
    cancel()
    if (activate) return
    event.preventDefault()
    // Chromium otherwise leaves the cancelled control :active after keyup.
    if (target.matches(':focus:active')) {
      target.blur()
      if (document.activeElement === document.body) target.focus({preventScroll:true})
    }
  }
  return { handlers:{ onKeyDownCapture:space, onKeyUpCapture:space, onBlur:cancel }, pressed, cancel }
}
