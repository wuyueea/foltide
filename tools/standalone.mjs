import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync, lstatSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildDesktop, env } from './host.mjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const sdk = env.DOTNET_ROOT_X64
const desktop = join(root,'apps','desktop-app')
const host = join(root,'apps','host')
const dotnet = join(sdk,'dotnet.exe')
function run(exe,args,cwd) {
  const result = spawnSync(exe,args,{env:{...env,NuGetAudit:'false'},cwd,stdio:'inherit',windowsHide:true})
  if (result.status!==0) throw result.error ?? Error('构建失败')
}
function restore(project) {
  run(dotnet,['restore','--source',env.NUGET_PACKAGES,'--locked-mode'],project)
}

function includeNotices(out) {
  for (const file of ['LICENSE','PRIVACY.md','THIRD_PARTY.md',
    'licenses/Apache-2.0.txt','licenses/Microsoft.Data.Sqlite.MIT.txt'])
    cpSync(join(root,file),join(out,file))
  const notices = join(out,'licenses')
  for (const file of ['Geist-LICENSE.txt','Lucide-LICENSE.txt'])
    cpSync(join(root,'apps','browser-extension',file),join(notices,file))
  cpSync(join(root,'packages','design','tabler-license.txt'),join(notices,'tabler-license.txt'))
  cpSync(join(root,'node_modules','tailwindcss','LICENSE'),join(notices,'Tailwind-LICENSE.txt'))
  const lock = JSON.parse(readFileSync(join(desktop,'packages.lock.json'),'utf8'))
  const version = lock.dependencies['net10.0-windows7.0']['Microsoft.Web.WebView2'].resolved
  for (const file of ['LICENSE.txt','NOTICE.txt'])
    cpSync(join(env.NUGET_PACKAGES,'microsoft.web.webview2',version,file),join(notices,'WebView2-'+file))
  for (const app of ['web','quick'])
    if (!existsSync(join(out,app,'.vite','license.md'))) throw Error('缺少前端许可 '+app)
}

function assemble(out,update = false) {
  mkdirSync(out,{recursive:true})
  if (lstatSync(out).isSymbolicLink()) throw Error('目标目录不能是符号链接。')
  const existing = readdirSync(out)
  const programEntries = existing.filter(name=>name.toLowerCase()!=='data')
  if (programEntries.length) {
    if (!update) throw Error('请用 --out 指定空目录，或加 --update 仅更新程序文件（保留 data 目录）。')
    for (const name of programEntries) rmSync(join(out,name),{recursive:true,force:true})
  }
  for (const entry of ['apps/desktop-app/quick-ui','apps/web'])
    run(process.execPath,['node_modules/vite/bin/vite.js','build',entry,'--config','vite.config.ts'],root)
  restore(host)
  restore(desktop)
  for (const project of [host,desktop])
    run(dotnet,['publish','--no-restore','-c','Release','-o',out,'-p:DebugType=None',
      ...(project===desktop ? ['-p:AppHostRelativeDotNet=runtime'] : [])],project)
  cpSync(join(root,'apps/web/dist'),join(out,'web'),{recursive:true})

  cpSync(join(desktop,'quick-ui/dist'),join(out,'quick'),{recursive:true})
  for (const dependency of ['quick/index.html','runtimes/win-x64/native/WebView2Loader.dll',
    'Microsoft.Web.WebView2.Core.dll','Microsoft.Web.WebView2.WinForms.dll'])
    if (!existsSync(join(out,dependency))) throw Error('缺少快捷窗依赖 '+dependency)

  // Strip build/hosting metadata and non-win-x64 native libraries for clean Winget/Scoop packaging.
  for (const extra of ['NuGet.Config','web.config','packages.lock.json'])
    rmSync(join(out,extra),{force:true})
  const runtimes = join(out,'runtimes')
  if (existsSync(runtimes)) {
    for (const rid of readdirSync(runtimes)) {
      if (rid.toLowerCase()!=='win-x64') rmSync(join(runtimes,rid),{recursive:true,force:true})
    }
  }

  // Use only the installed x64 runtimes. Never copy SDK, CLI home or developer profiles.
  const version = readdirSync(join(sdk,'host/fxr')).filter(v=>/^10\.0\.\d+$/.test(v))
    .sort((a,b)=>Number(b.split('.')[2])-Number(a.split('.')[2]))[0]
  if (!version) throw Error('需要本机 x64 .NET 10 运行时')
  const runtime = join(out,'runtime')
  const frameworks = ['Microsoft.NETCore.App','Microsoft.AspNetCore.App','Microsoft.WindowsDesktop.App']
  for (const file of ['dotnet.exe','LICENSE.txt','ThirdPartyNotices.txt','host/fxr/'+version,
    ...frameworks.map(name=>join('shared',name,version))])
    cpSync(join(sdk,file),join(runtime,file),{recursive:true})

  includeNotices(out)
  writeFileSync(join(out,'readme.txt'),[
    'foltide · Windows x64 便携目录',
    'Copyright (c) 2026 wuyueea · GPL-3.0-only · 不提供担保。详见 LICENSE 和 PRIVACY.md。',
    '对应源码 https://github.com/wuyueea/foltide/tree/v0.1.0',
    '运行前请阅读 THIRD_PARTY.md 及 runtime/LICENSE.txt。仅在同意适用的第三方条款时使用或再分发这些组件。',
    '保留整个目录，双击 foltide.exe 打开。关闭浏览器后仍常驻托盘，右击托盘可快捷收藏或退出。',
    '快捷收藏需要 Microsoft Edge WebView2 Evergreen 运行时。请保留 quick 目录和 WebView2 组件。',
    '启动前请确认数据目录。已有库请先独立备份。',
    '  1. 显式 --data-dir "<路径>" 优先；',
    '  2. 若程序同级目录存在 data\\ 目录或 portable 标记文件，则使用 <程序目录>\\data。',
    '  3. 其余情况默认使用 %LOCALAPPDATA%\\foltide\\data。',
    'PowerShell 版本校验：.\\foltide.exe --version | Out-Host',
    '隔离联测：foltide.exe --data-dir "<独立绝对路径>" --no-os-integration --control-stdio（使用重定向标准流）。',
  ].join('\r\n'))
  console.log('便携目录',out)
}

const args = process.argv.slice(2)
if (args.length===1 && args[0]==='--build') {
  buildDesktop()
} else if ((args.length===2 || (args.length===3 && args[2]==='--update')) && args[0]==='--out' && args[1]) {
  assemble(resolve(args[1]),args[2]==='--update')
} else throw Error('请显式指定输出目录，严禁无参覆写默认目录。用法：node tools/standalone.mjs --out <目录> [--update] | --build')
