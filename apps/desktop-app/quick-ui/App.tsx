import { useSyncExternalStore, type ReactNode } from 'react'
import { AlertTriangle, CheckCircle2, ChevronRight, Eraser, Folder,
  Link, LoaderCircle, NotebookPen, Tag, X, type LucideIcon } from 'lucide-react'
import { Mark, usePageTheme } from '../../../packages/design/theme'
import { Collections, Tags } from './Choices'
import { LocaleProvider } from '../../../packages/ui/i18n'
import { Site, IconAction } from './Site'
import { useQuickMessages } from './messages'
import { edit, read, send, subscribe, type State } from './bridge'
import '../../../packages/ui/collections.css'
import './quick.css'

function Caption({state:s}:{state:State}) {
  const m=useQuickMessages()
  return <header onPointerDown={event=>{
    if (event.button!==0 || (event.target as Element).closest('button')) return
    event.preventDefault()
    send({type:'drag'})
  }}>
    <Mark appearance={{mode:s.theme,accent:'pine'}} size={17}/>
    <strong>{m.quick}</strong>
    <button id="clear" aria-label={m.clear} title={m.clear} disabled={!s.draft || s.writing}
      onClick={()=>send({type:'ask-clear'})}><Eraser size={16}/></button>
    <button id="close" aria-label={m.hide} title={m.hide} onClick={()=>send({type:'hide'})}><X size={17}/></button>
  </header>
}

function Fields({state:s}:{state:State}) {
  const m=useQuickMessages()
  return <>
    <div className="fields">
      <label htmlFor="url">{m.url}</label>
      <div className="address">
        <Site state={s}/>
        <input id="url" autoComplete="off" spellCheck={false} placeholder={m.urlHint}
          value={s.url} onChange={e=>edit('url',e.target.value)}
          aria-invalid={!!s.urlError} aria-description={s.urlError || undefined}/>
        <IconAction state={s}/>
      </div>
      <label htmlFor="title">{m.title}</label>
      <input id="title" autoComplete="off" placeholder={m.titleHint}
        value={s.readOnlyTitle??s.title} readOnly={s.readOnlyTitle!=null}
        tabIndex={s.readOnlyTitle!=null?-1:0} onChange={e=>edit('title',e.target.value)}/>
    </div>
    {s.iconError && <p id="icon-error" role="alert">{s.iconError}</p>}
  </>
}

function Status({state:s}:{state:State}) {
  const m=useQuickMessages()
  const warning=s.occupied || s.pending
  const error=!!(s.tagError || s.filterError) || ['failed','offline','missing'].includes(s.mode)
  return <div className="notice" role={error?'alert':'status'} data-tone={warning?'warning':error?'error':'success'}>
    {warning || error ? <AlertTriangle size={15}/> : <CheckCircle2 size={15}/>}
    <span title={s.pendingUrl || s.message}>{s.message}</span>
    {s.openLibrary && <button id="open-library" onClick={()=>send({type:'open-library'})}>
      {s.occupied?m.viewTrash:s.pending?m.library:m.viewLibrary}
    </button>}
  </div>
}

function Confirmation({pending}:{pending:boolean}) {
  const m=useQuickMessages()
  return <div className="veil">
    <section role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div>
        <strong id="modal-title">{pending?m.clearPending:m.clearQuestion}</strong>
        <button id="close-confirm" aria-label={m.closeDialog} onClick={()=>send({type:'cancel-clear'})}><X size={16}/></button>
      </div>
      <footer>
        <button id="cancel" onClick={()=>send({type:'cancel-clear'})}>{m.cancel}</button>
        <button id="confirm" onClick={()=>send({type:'clear'})}>{m.clear}</button>
      </footer>
    </section>
  </div>
}

export function App() {
  const s=useSyncExternalStore(subscribe,read)
  return <LocaleProvider locale={s.locale}><QuickForm state={s}/></LocaleProvider>
}

function QuickForm({state:s}:{state:State}) {
  const m=useQuickMessages()
  const action=s.writing?(s.checkingResult?m.checking:m.saving):s.pending?m.check:
    s.mode==='failed'?m.retry:s.existing?m.append:m.collect
  usePageTheme({mode:s.theme,accent:'pine'},'B')
  function row(field:string, Icon:LucideIcon, label:string, summary:string, children:ReactNode) {
    const expanded=s.expanded===field
    return <div className="property">
      <button className="row-button" id={'row-'+field} aria-expanded={expanded}
        onClick={()=>send({type:'expand',field})}>
        <Icon size={16}/>{label}<span>{summary}</span><ChevronRight size={15}/>
      </button>
      {expanded && children}
    </div>
  }
  const inline=!!s.message && (s.existing || s.occupied) && !s.pending && !s.mode
  return <>
    <main inert={s.confirming} data-compact={s.compact} data-visible={s.visible} spellCheck={false}>
      <Caption state={s}/>
      <div className="viewport" inert={s.writing}>
        <div className="content">
          <Fields state={s}/>
          {inline && <Status state={s}/>}
          {row('collections',Folder,m.collections,s.collectionNames.join(m.separator) || m.choose,<Collections state={s}/>)}
          {row('tags',Tag,m.tags,s.tagNames.map(t=>'#'+t).join('  ') || s.tagInput || m.addTags,<Tags state={s}/>)}
          {s.showBody && row('note',NotebookPen,m.notes,s.note.replace(/\s+/g,' ').trim() || m.write,
            <div className="inner">
              <textarea id="note" aria-label={m.noteContent} rows={3} placeholder={m.noteHint}
                value={s.note} onChange={e=>edit('note',e.target.value)}/>
            </div>)}
          {s.showBody && row('source',Link,m.source,s.sourceName || s.sourceUrl || m.addSource,
            <div className="inner">
              <input id="sourceName" aria-label={m.sourceName} autoComplete="off" placeholder={m.sourceName}
                value={s.sourceName} onChange={e=>edit('sourceName',e.target.value)}/>
              <input id="sourceUrl" aria-label={m.sourceUrl} autoComplete="off" placeholder={m.sourceUrl}
                aria-invalid={!!s.sourceError} aria-description={s.sourceError || m.sourceUrl}
                value={s.sourceUrl} onChange={e=>edit('sourceUrl',e.target.value)}/>
            </div>)}
        </div>
      </div>
      {s.message && !inline && <Status state={s}/>}
      <footer>
        <label><input id="inbox" type="checkbox" checked={s.originalInbox || s.inbox}
          disabled={s.originalInbox || s.writing || s.pending} onChange={()=>send({type:'inbox'})}/>{m.addInbox}</label>
        <button id="save" disabled={!s.saveEnabled} title={s.pending?m.checkHint:m.collectHint}
          onClick={()=>send({type:'submit'})}>
          {s.writing && <LoaderCircle className="spin" size={15}/>}{action}
        </button>
      </footer>
    </main>
    {s.confirming && <Confirmation pending={s.pending}/>}
  </>
}
