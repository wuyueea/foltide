import {useMessages} from './messages'
import {useContext, useState, type ReactNode} from 'react'
import {Menu} from '@base-ui/react/menu'
import {ActionMenu} from '../../packages/ui/ResourceActions'
import {CollectionMark, Collections} from '../../packages/ui/Collections'
import './management.css'

type Action={label:string,icon:ReactNode,run:()=>void,danger?:boolean,disabled?:boolean}
type ObjectTarget={origin:HTMLElement,x:number,y:number,actions:Action[]}

// The hook owner creates the provider. Resolve the name and icon inside it.
function CollectionTitle({id}:{id:string}) {
  const m=useMessages()
  const collection=useContext(Collections)[id]
  return collection && <div className="collection-object-title"><CollectionMark item={collection} size={17}/>
    {m.collection}<strong className="truncate" title={collection.name}>{collection.name}</strong></div>
}

export function useObjectMenu() {
  const m=useMessages()
  const [menu,setMenu]=useState<ObjectTarget>()
  const collection=menu?.origin.dataset.collection
  function dismiss() {
    if (!menu) return false
    setMenu(undefined)
    menu.origin.focus({preventScroll:true})
    return true
  }
  function controls(actions:Action[],edit:()=>void) {
    function open(e:React.MouseEvent|React.KeyboardEvent) {
      e.preventDefault()
      e.stopPropagation()
      const origin=e.currentTarget as HTMLElement
      const bounds=origin.getBoundingClientRect()
      const pointer='clientX' in e && (e.clientX || e.clientY)
      setMenu({origin,actions,x:pointer ? e.clientX : bounds.left,y:pointer ? e.clientY : bounds.bottom})
    }
    return {
      onContextMenu:open,
      onKeyDown(e:React.KeyboardEvent) {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode===229 || e.repeat) return
        if (e.key==='F2') {e.preventDefault();e.stopPropagation();edit()}
        if (e.key==='ContextMenu' || e.key==='F10' && e.shiftKey) open(e)
      },
    }
  }
  const node=menu && <ActionMenu origin={menu.origin} point={menu} dismiss={dismiss} leave={()=>setMenu(undefined)}
    className={collection?'object-menu collection-object':'object-menu'} label={m.objectMenu}>
    {collection && <CollectionTitle id={collection}/>}
    {menu.actions.map(action=><Menu.Item key={action.label} nativeButton render={<button type="button"/>}
      disabled={action.disabled} data-danger={action.danger}
      onClick={()=>{dismiss();action.run()}}>{action.icon}{action.label}</Menu.Item>)}
  </ActionMenu>
  return {controls,node,dismiss}
}
