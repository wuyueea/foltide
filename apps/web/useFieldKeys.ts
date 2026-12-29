import { useRef, type KeyboardEvent } from 'react'

// A repeated Enter can arrive after navigation moves focus. Only repeat
// a newline that began in this textarea. Composition owns all candidate keys.
export function useFieldKeys(composing:boolean, multiline:boolean, submit:()=>void) {
  const newline = useRef(false)
  return {
    onBlur() { newline.current = false },
    onKeyUp(event:KeyboardEvent<HTMLTextAreaElement>) {
      if (event.key === 'Enter') newline.current = false
    },
    onKeyDown(event:KeyboardEvent<HTMLTextAreaElement>) {
      if (composing || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
        event.stopPropagation()
        return
      }
      if (event.key !== 'Enter') return
      if (multiline && !event.ctrlKey) {
        if (!event.repeat) newline.current = true
        else if (!newline.current) event.preventDefault()
        return
      }
      event.preventDefault()
      if (!event.repeat) submit()
    },
  }
}
