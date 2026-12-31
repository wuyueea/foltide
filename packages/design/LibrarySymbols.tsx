// Tabler pin, MIT, Paweł Kuna. Ship its notice with the icon.
import license from '../../licenses/tabler-license.txt?raw'

export function DiagonalPin({size=18,className}: {size?:number,className?:string}) {
  return <svg aria-hidden="true" className={'library-symbol '+(className ?? '')} width={size} height={size}
    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
    <path d="m15 4.5l-4 4L7 10l-1.5 1.5l7 7L14 17l1.5-4l4-4M9 15l-4.5 4.5M14.5 4L20 9.5"/>
  </svg>
}

export function RecentClock() {
  return <svg aria-hidden="true" className="library-symbol" width="18" height="18"
    viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round">
    <circle cx="12" cy="12" r="9.5"/><path d="M12 6v6l4 2.5"/>
  </svg>
}

export function TablerLicense() {
  return <link rel="license" title="Tabler Icons · MIT" href={'data:text/plain;charset=utf-8,'+encodeURIComponent(license)}/>
}
