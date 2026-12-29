import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { App } from './App'
import { apply, listen, read } from './bridge'
import { control } from './control'
import { focusField, measure, revealField } from './interaction'

const root=createRoot(document.getElementById('root')!)
const observer=new ResizeObserver(()=>{
  measure()
  revealField()
})

listen(message=>{
  if (message.type==='control') {
    control(message.id,message.command)
    return
  }
  if (message.type!=='state') return
  const previous=read()
  // A state push can replace the focused control. Commit before moving
  // focus or measuring, including while the prewarmed window is hidden.
  flushSync(()=>{
    apply(message.state)
    if (!previous) root.render(<App/>)
  })
  if (!previous) {
    observer.observe(document.querySelector('.content')!)
    observer.observe(document.documentElement)
  }
  measure()
  if (message.focus) focusField(message.focus)
  else if (message.state.confirming && !previous?.confirming) focusField('cancel')
  else if (document.activeElement?.id==='tags') revealField()
})
