import {useMessages} from './messages'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Dialog } from '@base-ui/react/dialog'
import { Group, Panel, Separator, type PanelImperativeHandle } from 'react-resizable-panels'
import './detail-split.css'

// A single portal target and popup keep the editor, selection and scroll
// position alive. Only the narrow presentation owns a modal focus scope.
export function Inspector({sheet,bin=false,children,close,escape=close}:{
  sheet:boolean,bin?:boolean,children:ReactNode,close:()=>void,escape?:()=>void
}) {
  const m=useMessages()
  const host = useRef<HTMLDivElement>(null)
  const pane = useRef<HTMLDivElement>(null)
  function focus() {
    const node = pane.current
    if (!node || node.contains(document.activeElement)) return false
    return node.querySelector<HTMLElement>('[data-close-detail]') ?? node
  }
  useLayoutEffect(()=>{
    if (sheet) {
      const target = focus()
      if (target) target.focus({preventScroll:true})
    }
  },[sheet])
  return <div className="inspector-host" ref={host}>
    <Dialog.Root open={sheet}
      onOpenChange={(open,{event})=>{
        if (open || !sheet) return
        if (event instanceof KeyboardEvent) {
          if (!event.repeat && !event.isComposing && event.keyCode!==229) escape()
        } else close()
      }}>
      <Dialog.Portal keepMounted container={host}>
        {sheet && <Dialog.Backdrop className={bin?'bin-shade':'detail-shade'}/>}
        <Dialog.Popup render={<aside/>} hidden={false} ref={pane} initialFocus={sheet?focus:false} finalFocus={false}
          role={sheet?'dialog':'complementary'} aria-modal={sheet || undefined}
          aria-label={bin?m.trashDetails:m.resourceDetails} className={bin?'restore-drawer':'library-detail'}>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  </div>
}

type Props = {
  bin:boolean, sheet:boolean, open:boolean, width:number, remember:(size:number)=>void,
  list:ReactNode, children:ReactNode
}

export function DetailSplit({bin,sheet,open,width,remember,list,children}:Props) {
  const m=useMessages()
  const panel = useRef<PanelImperativeHandle>(null)
  const kind = bin?'bin':'library'
  const split = open && !sheet
  const sizes = bin ? {list:444,min:300,max:456} : {list:400,min:320,max:480}
  // Keep the list and editor mounted across the breakpoint. The fixed sheet
  // lives in the same panel, but takes no space from the list.
  return <Group className="detail-split" disabled={!split} orientation="horizontal"
    onLayoutChanged={(_,meta)=>{
      if (meta.isUserInteraction && split && panel.current) {
        remember(panel.current.getSize().inPixels)
      }
    }}>
    <Panel className="list-pane" minSize={split?sizes.list:0} style={{overflow:'visible'}}>
      {list}
    </Panel>
    {split && <Separator className="detail-seam" aria-label={m.resizeDetail} title={m.dragDetail}/>}
    {open && <Panel id={kind+'-inspector'} panelRef={panel} className="inspector-pane"
      groupResizeBehavior="preserve-pixel-size" style={{overflow:'visible'}}
      defaultSize={sheet?0:width} minSize={sheet?0:sizes.min} maxSize={sheet?0:sizes.max}>
      {children}
    </Panel>}
  </Group>
}
