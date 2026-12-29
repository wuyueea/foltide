import { useSyncExternalStore, type ReactNode } from 'react'
import { AlertTriangle, Check, CheckCircle2, ChevronRight, Eraser, Folder, Image,
  Link, LoaderCircle, RefreshCw, NotebookPen, Tag, X, type LucideIcon } from 'lucide-react'
import { Mark, usePageTheme } from '../../../packages/design/theme'
import { Collections, Tags } from './Choices'
import { Site } from './Site'
import { edit, read, send, subscribe, type State } from './bridge'
import '../../../packages/ui/collections.css'
import './quick.css'

function Caption({state:s}:{state:State}) {
  return <header onPointerDown={event=>{
    if (event.button!==0 || (event.target as Element).closest('button')) return
    event.preventDefault()
    send({type:'drag'})
  }}>
    <Mark appearance={{mode:s.theme,accent:'pine'}} size={17}/>
    <strong>快捷收藏</strong>
    <button id="clear" aria-label="清空草稿" title="清空草稿" disabled={!s.draft || s.writing}
      onClick={()=>send({type:'ask-clear'})}><Eraser size={16}/></button>
    <button id="close" aria-label="隐藏快捷窗" title="隐藏快捷窗" onClick={()=>send({type:'hide'})}><X size={17}/></button>
  </header>
}

function Fields({state:s}:{state:State}) {
  return <>
    <div className="fields">
      <label htmlFor="url">网址</label>
      <div className="address">
        <Site state={s}/>
        <input id="url" autoComplete="off" spellCheck={false} placeholder="输入或粘贴网址"
          value={s.url} onChange={e=>edit('url',e.target.value)}
          aria-invalid={!!s.urlError} aria-description={s.urlError || undefined}/>
        <button id="getIcon" title={s.icon} aria-label={s.icon} disabled={!s.iconEnabled} onClick={()=>send({type:'icon'})}>
          {s.fetching?<LoaderCircle className="spin" size={14}/>:s.icon==='已更新'?<Check size={14}/>:
            s.image?<RefreshCw size={13}/>:<Image size={14}/>}
          <span>{s.icon}</span>
        </button>
      </div>
      <label htmlFor="title">名称</label>
      <input id="title" autoComplete="off" placeholder="留空自动命名"
        value={s.readOnlyTitle??s.title} readOnly={s.readOnlyTitle!=null}
        tabIndex={s.readOnlyTitle!=null?-1:0} onChange={e=>edit('title',e.target.value)}/>
    </div>
    {s.iconError && <p id="icon-error" role="alert">{s.iconError}</p>}
  </>
}

function Status({state:s}:{state:State}) {
  const warning=s.occupied || s.pending
  const error=!!(s.tagError || s.filterError) || ['failed','offline','missing'].includes(s.mode)
  return <div className="notice" role={error?'alert':'status'} data-tone={warning?'warning':error?'error':'success'}>
    {warning || error ? <AlertTriangle size={15}/> : <CheckCircle2 size={15}/>}
    <span title={s.pendingUrl || s.message}>{s.message}</span>
    {s.openLibrary && <button id="open-library" onClick={()=>send({type:'open-library'})}>
      {s.occupied?'查看回收站':s.pending?'资源库':'在资源库中查看'}
    </button>}
  </div>
}

function Confirmation({pending}:{pending:boolean}) {
  return <div className="veil">
    <section role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div>
        <strong id="modal-title">{pending?'清空草稿并保留核对入口？':'清空草稿？'}</strong>
        <button id="close-confirm" aria-label="关闭确认" onClick={()=>send({type:'cancel-clear'})}><X size={16}/></button>
      </div>
      <footer>
        <button id="cancel" onClick={()=>send({type:'cancel-clear'})}>取消</button>
        <button id="confirm" onClick={()=>send({type:'clear'})}>清空草稿</button>
      </footer>
    </section>
  </div>
}

export function App() {
  const s=useSyncExternalStore(subscribe,read)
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
          {row('collections',Folder,'集合',s.collectionNames.join('、') || '选择集合',<Collections state={s}/>)}
          {row('tags',Tag,'标签',s.tagNames.map(t=>'#'+t).join('  ') || s.tagInput || '添加标签',<Tags state={s}/>)}
          {s.showBody && row('note',NotebookPen,'备注',s.note.replace(/\s+/g,' ').trim() || '写备注',
            <div className="inner">
              <textarea id="note" aria-label="备注内容" rows={3} placeholder="记下收藏的理由…　Ctrl + Enter 换行"
                value={s.note} onChange={e=>edit('note',e.target.value)}/>
            </div>)}
          {s.showBody && row('source',Link,'发现来源',s.sourceName || s.sourceUrl || '添加来源',
            <div className="inner">
              <input id="sourceName" aria-label="来源名称" autoComplete="off" placeholder="来源名称"
                value={s.sourceName} onChange={e=>edit('sourceName',e.target.value)}/>
              <input id="sourceUrl" aria-label="来源网址" autoComplete="off" placeholder="来源网址"
                aria-invalid={!!s.sourceError} aria-description={s.sourceError || '来源网址'}
                value={s.sourceUrl} onChange={e=>edit('sourceUrl',e.target.value)}/>
            </div>)}
        </div>
      </div>
      {s.message && !inline && <Status state={s}/>}
      <footer>
        <label><input id="inbox" type="checkbox" checked={s.originalInbox || s.inbox}
          disabled={s.originalInbox || s.writing || s.pending} onChange={()=>send({type:'inbox'})}/>加入收集箱</label>
        <button id="save" disabled={!s.saveEnabled} title={s.pending?'核对写入结果':'Enter 收藏，Shift + Enter 同时加入收集箱'}
          onClick={()=>send({type:'submit'})}>
          {s.writing && <LoaderCircle className="spin" size={15}/>}{s.saveLabel}
        </button>
      </footer>
    </main>
    {s.confirming && <Confirmation pending={s.pending}/>}
  </>
}
