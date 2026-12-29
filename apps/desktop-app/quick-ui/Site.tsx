import { useState } from 'react'
import { flushSync } from 'react-dom'
import { Globe } from 'lucide-react'
import { analyzeSiteIcon } from '../../../packages/ui/siteContrast'
import { address } from '../../web/address'
import type { State } from './bridge'

function ImageMark({src,theme}:{src:string,theme:State['theme']}) {
  const [contrast,setContrast]=useState<ReturnType<typeof analyzeSiteIcon>>()
  const backing=contrast?.[theme] ? (theme==='dark'?'light':'dark') : 'none'
  return <span className="site-slot" data-backing={backing}>
    <img alt="" src={src} onLoad={e=>flushSync(()=>setContrast(analyzeSiteIcon(e.currentTarget,src)))}/>
  </span>
}

const hues=['pine','purple','blue','orange','rose','lime']
export function Site({state:s}:{state:State}) {
  if (s.image?.startsWith('data:image/png;base64,'))
    return <ImageMark key={s.image} src={s.image} theme={s.theme}/>
  const letter=s.site || address(s.url.trim())?.host[0]?.toUpperCase()
  return <span className="site-slot" aria-hidden="true">
    {letter ? <span className="site-letter" data-color={hues[s.siteColor]}>{letter}</span> : <Globe size={16}/>}
  </span>
}
