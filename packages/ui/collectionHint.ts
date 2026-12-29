import { activeModal, modalSelector } from './modalState'
// Each library owns one transient hint. Moving the pointer never updates the resource list.
export function createCollectionHint() {
  let timer: number | undefined
  let tip: HTMLDivElement | undefined
  let owner: HTMLElement | undefined
  let observer: ResizeObserver | undefined
  let resize: (() => void) | undefined
  // Body capture runs after document-level filters but before details and
  // selection check defaultPrevented. A modal handles its own Escape.
  function escape(e: KeyboardEvent) {
    if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || e.defaultPrevented ||
        activeModal() || document.querySelector('[role=menu], select:open')) return
    e.preventDefault()
    if (!e.repeat) dismiss()
  }
  function scrolled(list: Element) {
    if (owner && list.contains(owner) && (tip || !owner.matches(':focus-visible'))) close()
  }
  function dismiss() {
    const visible = !!tip?.isConnected
    const current = owner
    close()
    // Ignore movement inside the same target until the pointer or focus leaves it.
    if (visible && current?.matches(':hover')) owner = current
    return visible
  }
  function close() {
    clearTimeout(timer)
    document.body.removeEventListener('keydown', escape, true)
    observer?.disconnect()
    resize = undefined
    tip?.remove()
    tip = undefined
    owner = undefined
  }
  function show(target: HTMLElement, keyboard = false) {
    const immediate = !!tip
    close()
    owner = target
    const name = target.querySelector<HTMLElement>('.truncate')
    function display() {
      if (!target.getClientRects().length || target.matches(':disabled') || target.querySelector('select:open')) return close()
      const label = name ? name.scrollWidth > name.clientWidth && name.textContent : target.getAttribute('aria-label')
      const text = [label, target.getAttribute('aria-description')].filter(Boolean).join(' · ')
      if (!text) {
        document.body.removeEventListener('keydown', escape, true)
        tip?.remove()
        tip = undefined
        return
      }
      const box = (target.closest('.collection-nav') ?? target).getBoundingClientRect()
      const dialog = target.closest(modalSelector)
      if (!tip) {
        tip = document.createElement('div')
        tip.className = 'collection-hint'
        tip.role = 'tooltip'
        const host = dialog ?? document.body
        host.append(tip)
        if (!dialog) document.body.addEventListener('keydown', escape, true)
      }
      if (tip.textContent !== text) tip.textContent = text
      const side = target.closest('nav')?.getBoundingClientRect()
      const pencil = dialog && target.lastElementChild?.getBoundingClientRect()
      const right = pencil ? pencil.left - 6 : innerWidth - 8
      if (pencil) tip.style.maxWidth = Math.min(304, right - 8) + 'px'
      const left = side ? side.right + 6 : Math.max(8, Math.min(box.left, right - tip.offsetWidth))
      const height = tip.offsetHeight
      let top = side ? Math.min(box.top, innerHeight - height - 8) : box.bottom + 6
      if (dialog) {
        const focus = dialog.querySelector('button:focus-visible')?.getBoundingClientRect()
        const avoid = [box, focus, dialog.querySelector('.collection-title button')?.getBoundingClientRect(),
          dialog.querySelector('.collection-footer button')?.getBoundingClientRect()]
        const choices = [top, box.top - height - 6]
        if (focus) choices.push(focus.bottom + 6, focus.top - height - 6)
        const fits = (y:number) => y >= 6 && y + height <= innerHeight - 6
        const clear = (y:number, r?:DOMRect) => !r || y >= r.bottom + 2 || y + height <= r.top - 2
        top = choices.find(y => fits(y) && avoid.every(r => clear(y,r))) ??
          choices.find(y => fits(y) && clear(y,box) && clear(y,focus)) ??
          choices.find(fits) ?? 6
      }
      tip.style.left = left + 'px'
      tip.style.top = top + 'px'
    }
    function start() {
      resize = display
      if (name) {
        observer = new ResizeObserver(display)
        observer.observe(name)
      }
      display()
    }
    if (immediate) start()
    else timer = window.setTimeout(start, keyboard ? 150 : 240)
  }
  function restore(target: HTMLElement) {
    if (target.matches(':focus-visible')) show(target, true)
  }
  return { close, dismiss, scrolled, restore, resize:()=>resize?.(), trigger: {
    onFocus(e: React.FocusEvent<HTMLElement>) {
      if (e.target.matches(':focus-visible')) show(e.currentTarget, true)
    },
    onBlurCapture: close,
    onKeyDownCapture(e: React.KeyboardEvent<HTMLElement>) {
      if (e.target instanceof HTMLSelectElement && (['Enter',' ','F4'].includes(e.key) || e.altKey)) close()
    },
    // A resize can fire pointerenter under a stationary mouse. Only real movement
    // should replace a keyboard hint, and only on a change of target.
    onPointerMove(e: React.PointerEvent<HTMLElement>) {
      if (owner !== e.currentTarget && !e.buttons) show(e.currentTarget)
    },
    onPointerLeave(e: React.PointerEvent<HTMLElement>) {
      const row = e.currentTarget.closest('.collection-nav')
      if (row && e.relatedTarget instanceof Element && row.contains(e.relatedTarget)) return
      if (owner === e.currentTarget) close()
    },
    onPointerDown: close
  }}
}
