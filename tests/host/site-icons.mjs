import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { env } from '../../tools/host.mjs'

// Compile only the icon service in a private temporary project. There is no
// network test route, mock DNS switch or debug credential on the actual host.
test('01C · 站标逐跳校验、解码上限、确认时序和分库缓存（离线）',async t=>{
  const cwd = await mkdtemp(join(tmpdir(),'foltide-icons-'))
  t.after(() => rm(cwd, { recursive:true, force:true, maxRetries:5 }))
  for (const file of ['SiteIconDownload.cs','SiteIconPng.cs','SiteIcons.cs'])
    await copyFile(new URL('../../apps/host/'+file,import.meta.url),join(cwd,file))
  await copyFile(new URL('./SiteIconsOffline.cs',import.meta.url),join(cwd,'Program.cs'))
  await writeFile(join(cwd,'Offline.csproj'),`<Project Sdk="Microsoft.NET.Sdk.Web">
    <PropertyGroup>
      <TargetFramework>net10.0</TargetFramework><Nullable>enable</Nullable>
      <ImplicitUsings>enable</ImplicitUsings><UseAppHost>false</UseAppHost>
    </PropertyGroup>
  </Project>`)
  await writeFile(join(cwd,'NuGet.Config'),'<configuration><packageSources><clear/></packageSources></configuration>')
  const result = spawnSync(join(env.DOTNET_ROOT,'dotnet.exe'),['run','--project','Offline.csproj'],{
    cwd, env:{...env,DOTNET_CLI_WORKLOAD_UPDATE_NOTIFY_DISABLE:'true'},windowsHide:true,encoding:'utf8',timeout:180000,
  })
  if (result.error) throw result.error
  assert.equal(result.status,0,result.stderr+result.stdout)
  assert.match(result.stdout,/offline icons passed/)
})
