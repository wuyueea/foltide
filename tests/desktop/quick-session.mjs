import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { env } from '../../tools/host.mjs'

// Compile the production session/client without WinForms, system integration or a running host.
test('快捷窗业务与桌面请求', async t => {
  const cwd = await mkdtemp(join(tmpdir(), 'foltide-quick-session-'))
  t.after(() => rm(cwd, { recursive:true, force:true, maxRetries:5 }))
  for (const path of ['apps/desktop-app/QuickSession.cs','apps/desktop-app/DesktopLocale.cs',
    'apps/host/ResourceAddress.cs', 'tests/desktop/QuickSessionTests.cs']) {
    await copyFile(new URL('../../'+path, import.meta.url), join(cwd, path.split('/').at(-1)))
  }
  // Only this build shadows Process and replaces WinForms. The existing EOF tests
  // still use real children. Exercise the actual entry point with a synthetic startup.
  const source = file => readFile(new URL('../../apps/desktop-app/'+file, import.meta.url), 'utf8')
  await writeFile(join(cwd,'HostClient.cs'), 'using Process = ProbeProcess;\n'+await source('HostClient.cs'))
  const program = await source('Program.cs')
  const entry = program.slice(program.indexOf('static class Program'),program.indexOf('sealed class DesktopContext'))
    .replaceAll('Program','DesktopEntry').replace('static int Main(', 'public static int Run(')
    .replace('host.Start()', 'ProbeProcess.Prepare(host)')
  await writeFile(join(cwd,'DesktopEntry.cs'),
    'using System.Security.Cryptography; using System.Text; using System.Text.Json;\n'+entry)
  await writeFile(join(cwd,'NuGet.Config'), '<configuration><packageSources><clear/></packageSources></configuration>')
  await writeFile(join(cwd,'Session.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
    <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework>
      <ImplicitUsings>enable</ImplicitUsings><Nullable>enable</Nullable>
      <TreatWarningsAsErrors>true</TreatWarningsAsErrors>
    </PropertyGroup></Project>`)
  const run = (...args) => execFileSync(join(env.DOTNET_ROOT,'dotnet.exe'), args,
    { cwd, env, stdio:'inherit', windowsHide:true, timeout:60000 })
  run('build','--configfile','NuGet.Config','-p:NuGetAudit=false','--nologo')
  for (const name of ['语言解析与切换','重启超时','退出超时','强杀后仍未退出','重启失败不重开','输入流已关闭与重复释放',
    '入箱失败与取消','清空后只读核对','旧回执与迟到','同址正文','原对象与换库','状态与站标']) {
    await t.test(name, () => run('bin/Debug/net10.0/Session.dll', name))
  }
  await t.test('启动和退出提示', () => {
    const startup = [1,'桌面程序启动失败','无法启动本机服务。请检查程序文件、资源库占用与目录权限。']
    for (const [scenario,code,error,dialog] of [
      ['启动失败',...startup],['初始化失败',...startup],
      ['退出超时',1,'本机服务未能退出','本机服务未能及时退出，请稍候再重新打开 Foltide。'],
      ['正常退出',0],['异常退出',42]
    ]) {
      for (const integrate of [false,true]) {
        const args = ['bin/Debug/net10.0/Session.dll','入口',scenario,'--data-dir',join(cwd,'library')]
        if (!integrate) args.push('--control-stdio','--no-os-integration')
        const result = spawnSync(join(env.DOTNET_ROOT,'dotnet.exe'), args,
          {cwd,env,windowsHide:true,encoding:'utf8',timeout:10000})
        assert.equal(result.status,code,scenario+result.stderr)
        assert.deepEqual(error ? JSON.parse(result.stdout) : result.stdout, error ? (integrate ? {dialog} : {error}) : '')
      }
    }
  })
})
