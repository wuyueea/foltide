import { Dialog } from '@base-ui/react/dialog'
import { useRef, type ReactNode, type CSSProperties } from 'react'
import './modal.css'

export const ModalTitle = Dialog.Title
export const ModalClose = Dialog.Close

type Props = {
  title:string, className:string, children:ReactNode, close?:(()=>void),
  style?:CSSProperties, initial?:string, finalFocus?:boolean | HTMLElement | (()=>boolean),
  outside?:boolean, dismissHint?:()=>boolean,
}

// The owner unmounts the dialog only after its draft/receipt guard agrees.
export function Modal({title,className,children,close,style,initial,finalFocus,outside=true,dismissHint}:Props) {
  const popup = useRef<HTMLDivElement>(null)
  const composing = useRef(false)
  function focus() {
    const node = popup.current
    if (!node) return false
    const target = node.querySelector<HTMLElement>('[data-return=true]:enabled') ??
      node.querySelector<HTMLElement>(initial ?? '[data-initial]:enabled') ??
      node.querySelector<HTMLElement>('button:enabled,input:enabled,textarea:enabled') ?? node
    // Keep immediate keyboard input on the newly mounted form. Avoid a
    // second focus request on the following frame after the user has moved.
    if (!node.contains(document.activeElement)) target.focus({preventScroll:true})
    return false
  }
  return <Dialog.Root open disablePointerDismissal={!outside || !close}
    onOpenChange={(open,details)=>{
      if (open) return
      const event = details.event
      if (event instanceof KeyboardEvent &&
          (event.repeat || event.isComposing || event.keyCode===229 || composing.current || dismissHint?.())) return
      close?.()
    }}>
    <Dialog.Portal className="modal-layer">
      <Dialog.Backdrop className="modal-backdrop"/>
      <Dialog.Popup ref={popup} className={'modal-popup '+className} style={style}
        aria-modal="true" aria-label={title} initialFocus={focus}
        finalFocus={typeof finalFocus==='object' ? ()=>finalFocus : finalFocus}
        onCompositionStart={()=>{composing.current=true}} onCompositionEnd={()=>{composing.current=false}}
        onKeyDownCapture={event=>{
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode===229 || composing.current) {
            event.stopPropagation()
          } else if (event.key==='Enter' && event.repeat) event.preventDefault()
        }}>
        {children}
      </Dialog.Popup>
    </Dialog.Portal>
  </Dialog.Root>
}
