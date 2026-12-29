import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createInterface } from 'node:readline'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
export const dev = join(process.env.LOCALAPPDATA, 'Foltide.Dev')
const sdk = join(dev, 'tools', 'dotnet')
const dotnet = join(sdk, 'dotnet.exe')
const project = join(root, 'apps', 'host')
export const env = {
  ...process.env, DOTNET_ROOT: sdk, DOTNET_ROOT_X64: sdk,
  DOTNET_CLI_HOME: join(dev, 'cache', 'cli'),
  DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false',
  NUGET_PACKAGES: join(dev, 'cache', 'packages'),
  NUGET_HTTP_CACHE_PATH: join(dev, 'cache', 'http'),
}

function build(cwd,restore,environment) {
  for (const args of [['restore',...restore], ['build','--no-restore']]) {
    const result = spawnSync(dotnet,args,{cwd,env:environment,stdio:'inherit',windowsHide:true})
    if (result.error || result.status) throw result.error ?? Error('构建失败')
  }
}

export function buildHost() {
  build(project,['--locked-mode','--configfile','NuGet.Config'],env)
}

export function restoreDesktop() {
  const cwd = join(root,'apps','desktop-app')
  const result = spawnSync(dotnet,['restore','--locked-mode','--configfile','NuGet.Config'],
    {cwd,env,stdio:'inherit',windowsHide:true})
  if (result.error || result.status) throw result.error ?? Error('桌面依赖还原失败')
}

export function buildDesktop() {
  build(join(root,'apps','desktop-app'),['--source',env.NUGET_PACKAGES,'--locked-mode'],{...env,NuGetAudit:'false'})
}

// Some Windows dynamic ranges include ports forbidden by Fetch.
// https://fetch.spec.whatwg.org/#port-blocking
const blocked = new Set([1719,1720,1723,2049,3659,4045,4190,5060,5061,6000,6566,
  6665,6666,6667,6668,6669,6679,6697,10080])
export function browserPort(port) {
  return port >= 1024 && !blocked.has(port)
}

export async function startHost(library, create = false) {
  for (let i=0; i<5; i++) {
    const host = await spawnHost(library,create && i===0)
    if (browserPort(Number(new URL(host.origin).port))) return host
    await host.stop()
  }
  throw Error('无法分配浏览器可用的回环端口')
}

async function spawnHost(library, create) {
  const ticket = randomBytes(32).toString('hex')
  const child = spawn(dotnet, [
    join(project,'bin','Debug','net10.0','Foltide.Host.dll'),
    library, create ? 'create' : 'open',
  ], {cwd:root,env:{...env,ASPNETCORE_ENVIRONMENT:'Production',DOTNET_ENVIRONMENT:'Production'},
    windowsHide:true,stdio:['pipe','pipe','inherit']})
  const closed = new Promise(resolve => child.on('close', resolve))
  const output = createInterface({input:child.stdout})
  child.stdin.on('error', () => {}) // Startup rejection can close the pipe first.
  try {
    const ready = new Promise((resolve,reject) => {
      child.once('error',reject)
      output.once('line', resolve)
      closed.then(() => reject(Error('本机服务未能启动，请检查开发库、实例和工具链。')))
    })
    const timer = setTimeout(() => child.kill(), 30000)
    child.stdin.write(ticket+'\n')
    const origin = await ready.finally(() => clearTimeout(timer))
    if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('无效的本机服务地址')
    return {origin,ticket,pid:child.pid,closed,async stop() {
      if (!child.stdin.writableEnded) child.stdin.end()
      if (await closed !== 0) throw Error('本机服务异常退出')
    }}
  } catch (error) {
    child.stdin.end()
    await closed
    throw error
  } finally {
    output.close()
  }
}
