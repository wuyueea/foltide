using System.Diagnostics;
using System.Globalization;
using System.Net;
using System.Net.Http.Json;
using System.Reflection;
using System.Text.Json;

CultureInfo.CurrentUICulture=CultureInfo.GetCultureInfo("zh-CN");
if (args is ["入口",var scenario,..])
{
    ProbeProcess.Scenario=scenario;
    Environment.ExitCode=DesktopEntry.Run(args[2..]);
    return;
}

if (args is ["延迟退出"])
{
    Console.WriteLine("ready");
    Console.ReadLine();
    await Task.Delay(12000);
    return;
}

const string url="https://print.example/花?版=中#山";
var draft=new QuickDraft(url,"画集","原文",SourceName:"刊物",SourceUrl:"https://source.example/",
    CollectionIds:["g2","g1"],TagIds:["t1"],NewCollections:["山色"],NewTags:["C#"],LibraryId:"lib");
using var host=new HostClient("",false);
var wire=new Wire();
// The handler replaces transport only inside this test process.
typeof(HostClient).GetField("http",BindingFlags.Instance|BindingFlags.NonPublic)!.SetValue(host,
    new HttpClient(wire){BaseAddress=new Uri("http://127.0.0.1")});
var session=new QuickSession(host);
session.SetDraft(draft);

static void Require(bool condition,string reason)
{
    if (!condition) throw new InvalidDataException(reason);
}

switch (args.Single())
{
    case "语言解析与切换":
        foreach (var (ui,expected) in new[] {("zh-TW","zh-CN"),("zh-Hans","zh-CN"),("en-US","en"),("fr-FR","en")})
        {
            CultureInfo.CurrentUICulture=CultureInfo.GetCultureInfo(ui);
            Require(DesktopLocale.Resolve(null)==expected && DesktopLocale.Resolve("system")==expected,"系统语言回退错误");
            Require(DesktopLocale.Resolve("en")=="en" && DesktopLocale.Resolve("zh-CN")=="zh-CN","显式语言应优先");
        }
        DesktopLocale.Apply("en");
        session.SetDraft(new QuickDraft("invalid",LibraryId:"lib"));
        var invalidResult=await session.Submit();
        Require(invalidResult.Message=="Check the URL. Your draft was kept.","英文网址校验");
        DesktopLocale.Apply("zh-CN");
        Require(invalidResult.Message=="请检查网址，已保留草稿。","切换后已有结果应同步更新");
        break;
    case "强杀后仍未退出":
        foreach (var error in new Exception?[]{null,new InvalidOperationException(),new System.ComponentModel.Win32Exception(),new AggregateException()})
        {
            using var client=new HostClient("",false);
            var process=await ProbeProcess.Prepare(client);
            process.KillError=error;
            typeof(HostClient).GetField("http",BindingFlags.Instance|BindingFlags.NonPublic)!.SetValue(client,new BrokenClient());
            client.Dispose();
            client.Dispose();
            Require(process.Calls.SequenceEqual(["input","wait:5000","kill:True","wait:2000","dispose"]),"强杀后必须再次等待并释放进程");
            Require(client.ExitCode==1 && !client.CanSend && client.StopTimedOut,"二次等待超时未保留失败状态");
        }
        break;
    case "重启失败不重开":
        foreach (var code in new int?[]{null,42})
        {
            using var client=new HostClient("",false);
            var process=await ProbeProcess.Prepare(client);
            process.Code=code;
            process.Input.Dispose();
            if (code==42) process.InputError=new ObjectDisposedException("stdin");
            try { await client.Restart(); throw new InvalidDataException("重启未报告失败"); }
            catch (IOException ex)
            {
                Require(code!=null || ex.Message=="本机服务未能退出。","重启超时文案");
            }
            Require(client.ExitCode==(code ?? 1) && client.StopTimedOut==(code==null) &&
                ReferenceEquals(process,ProbeProcess.Current(client)),"失败后重开宿主或退出状态错误");
        }
        break;
    case "输入流已关闭与重复释放":
        foreach (var error in new Exception?[]{null,new IOException(),new InvalidOperationException(),new ObjectDisposedException("stdin")})
        {
            using var client=new HostClient("",false);
            var process=await ProbeProcess.Prepare(client);
            process.InputError=error;
            process.Code=0;
            process.Input.Dispose();
            client.Dispose();
            client.Dispose();
            Require(process.Calls.SequenceEqual(["input","wait:5000","code","dispose"]) && client.ExitCode==0,
                "输入流提前关闭后未等待宿主或重复释放");
        }
        break;
    case "重启超时":
    case "退出超时":
    {
        // The child deliberately ignores EOF. Its own deadline also bounds a failing test.
        using var client=new HostClient("",false);
        var process=(Process)typeof(HostClient).GetField("host",BindingFlags.Instance|BindingFlags.NonPublic)!.GetValue(client)!;
        process.StartInfo=new ProcessStartInfo(Environment.ProcessPath!) {
            ArgumentList={Assembly.GetExecutingAssembly().Location,"延迟退出"},
            RedirectStandardInput=true,RedirectStandardOutput=true,UseShellExecute=false,CreateNoWindow=true
        };
        process.Start();
        typeof(HostClient).GetField("started",BindingFlags.Instance|BindingFlags.NonPublic)!.SetValue(client,true);
        using var observer=Process.GetProcessById(process.Id);
        Require(await process.StandardOutput.ReadLineAsync()=="ready","替身未就绪");
        var elapsed=Stopwatch.StartNew();
        if (args[0]=="重启超时")
        {
            try { await client.Restart(); throw new InvalidDataException("强制退出后不应静默重开"); }
            catch (IOException) { }
        }
        else client.Dispose();
        Require(elapsed.ElapsedMilliseconds is >=4500 and <9500,"等待未遵守正常退出宽限期与超时上限");
        Require(observer.HasExited && client.ExitCode!=0 && !client.StopTimedOut,"超时后未清理宿主或误报退出状态");
        break;
    }
    case "入箱失败与取消":
        using (var offline=new HostClient("",false))
        {
            var unavailable=new QuickSession(offline);
            unavailable.SetDraft(draft);
            Require((await unavailable.Submit(true)).State=="failed" && unavailable.Pending==null &&
                unavailable.Draft.Inbox,"未建立客户端时不应承诺已发送");
        }
        foreach (bool cancel in new[]{false,true})
        {
            session.SetDraft(draft);
            wire.Fail(400);
            var failed=await session.Submit(true);
            Require(failed.State=="failed" && session.Pending==null && session.Draft.Inbox &&
                session.Draft.Note==draft.Note && session.Draft.SourceName==draft.SourceName,"失败未保留草稿及入箱选择");
            if (cancel) session.SetDraft(session.Draft with {Inbox=false});
            wire.Accept();
            Require((await session.Submit()).State=="saved" && !session.HasDraft && session.CanPrefill,"重试未完成");
            Require(wire.Last.Inbox==!cancel && wire.Last.NewTags.SequenceEqual(["C#"]),"重试丢失当前意图");
        }
        Require(wire.Paths.SequenceEqual(Enumerable.Repeat("capture",4)),"重试出现额外写入");
        break;
    case "清空后只读核对":
        wire.Reply=_=>throw new HttpRequestException();
        Require((await session.Submit(true)).State=="unknown","丢响应误报明确失败");
        var first=wire.Bodies.Single();
        session.Pending!.CollectionIds[0]="tampered";
        draft.TagIds![0]="tampered";
        session.Clear();
        Require(!session.HasDraft && !session.CanPrefill && session.Pending?.Url==url,"清空丢失核对目标");
        await session.Submit();
        foreach (var code in new[]{503,409})
        {
            wire.Fail(code);
            Require((await session.Check()).State=="unknown" && session.Pending!=null,"不确定结果取消了核对");
        }
        wire.Accept();
        Require((await session.Check()).State=="saved" && session.Pending==null && session.CanPrefill,"原回执未解除锁定");
        await session.Check();
        Require(wire.Paths.SequenceEqual(["capture","check-capture","check-capture","check-capture"]) &&
            wire.Bodies.All(body=>body==first),"核对补写或变更载荷");
        wire.Fail(503);
        session.SetDraft(draft);
        await session.Submit();
        session.Clear();
        wire.Fail(404);
        Require((await session.Check()).State=="failed" && !session.HasDraft && session.Pending==null,"404 补建或复活已清空输入");
        Require(wire.Paths.Count==6 && wire.Paths.Last()=="check-capture","404 后自动重提");
        session.SetDraft(draft);
        wire.Fail(503);
        await session.Submit();
        session.SetDraft(session.Draft);
        wire.Accept();
        Require((await session.Check()).State=="saved" && !session.HasDraft,"重唤回填相同草稿导致核对失效");
        session.SetDraft(draft);
        wire.Fail(503);
        await session.Submit();
        var missed=wire.Bodies.Last();
        wire.Fail(404);
        Require((await session.Check()).State=="failed" && session.HasDraft,"核对无回执丢失原输入");
        wire.Accept();
        Require((await session.Submit()).State=="saved" && wire.Bodies.Last()==missed,"明确重试改变了相同请求的操作号");
        break;
    case "旧回执与迟到":
        var delay=new TaskCompletionSource<HttpResponseMessage>();
        wire.Reply=_=>delay.Task;
        var submit=session.Submit();
        Require(session.Busy && (await session.Submit(true)).State=="busy" && wire.Paths.Count==1,"双击产生第二次写入");
        session.Clear();
        session.SetDraft(draft with {Url=url+"二"});
        delay.SetResult(Wire.Ok(Wire.Saved(wire.Last)));
        Require((await submit).State=="ignored" && session.Draft.Url==url+"二","迟到覆盖新输入");
        wire.Accept(c=>Wire.Saved(c) with {Op=Guid.NewGuid()});
        Require((await session.Submit()).State=="unknown","接受错误操作号");
        wire.Accept(c=>Wire.Saved(c) with {Item=Wire.Saved(c).Item with {Url=url}});
        Require((await session.Check()).State=="unknown","接受其他片段的回执");
        wire.Accept(c=>Wire.Saved(c) with {Item=Wire.Saved(c).Item with {Note=null}});
        Require((await session.Check()).State=="unknown","新资源缺少本次备注却清空草稿");
        wire.Accept();
        Require((await session.Check()).State=="saved" && session.CanPrefill,"核对原操作失败");
        break;
    case "同址正文":
        foreach (var input in new[]{draft with {Note="   原文\n"},draft with {SourceName="刊物 "},
            draft with {Title="不同"},draft with {SourceUrl="https://source.example/2"}})
        {
            session.SetDraft(input with {ExpectedId="original"});
            wire.Accept(c=>Wire.Saved(c) with {Item=new SavedItem("original",url.Replace("花","%E8%8A%B1"),
                draft.Title,draft.Note,1,draft.SourceName,draft.SourceUrl)});
            var result=await session.Submit();
            Require(result.State=="retained" && session.Draft.Note==input.Note && session.Draft.Title==input.Title &&
                session.Draft.SourceName==input.SourceName && session.Draft.SourceUrl==input.SourceUrl,"同址未保留正文差异");
            Require(wire.Last.ExpectedId=="original" && wire.Last.LibraryId=="lib","丢失原目标");
            var count=wire.Paths.Count;
            session.SetDraft(session.Draft);
            await session.Submit();
            Require(wire.Paths.Count==count && session.HasDraft,"同址未采纳正文重复追加");
            session.Clear();
        }
        wire.Accept(c=>Wire.Saved(c) with {State="deleted",Op=null});
        session.SetDraft(draft);
        Require((await session.Submit()) is {State:"deleted",Message:"该资源已在回收站。"} && session.HasDraft,"回收占用文案或保留输入错误");
        break;
    case "原对象与换库":
        session.SetDraft(draft with {ExpectedId="original"});
        wire.Value(new {libraryId="lib",collections=new[]{new {id="g2",name="改名"},new {id="g1",name="原名"}},tags=Array.Empty<Tag>()});
        var renamed=await host.Status();
        Require(renamed.Collections[0].Id==session.Draft.CollectionIds![0],"集合改名后丢失身份");
        session.SetDraft(session.Draft with {ExpectedId="replacement"});
        wire.Fail(409);
        Require((await session.Submit()).State=="failed" && session.HasDraft && wire.Last.LibraryId=="lib" &&
            wire.Last.ExpectedId=="original" && wire.Last.CollectionIds.SequenceEqual(["g2","g1"]) &&
            wire.Last.TagIds!.Single()=="t1","冲突时重定向对象");
        session.SetDraft(session.Draft with {LibraryId="lib2"});
        wire.Accept();
        await session.Submit();
        Require(wire.Paths.Count==2 && session.HasDraft,"换库后复用旧身份");
        session.Clear();
        session.SetDraft(draft with {LibraryId=null});
        Require((await session.Submit()).State=="failed" && wire.Paths.Count==2,"未绑定库也能提交");
        break;
    case "状态与站标":
        wire.Value(new {libraryId="lib",collections=new[]{new {id="g1",name="改名"}},tags=new[]{new {id="t1",name="C#"}}});
        var status=await host.Status();
        Require(status.LibraryId=="lib" && status.Collections.Single().Id=="g1" && status.Tags.Single().Name=="C#","状态解析");
        wire.Value(new {state="none"});
        Require((await host.Lookup(url,"lib")).Groups.Length==0,"无匹配归属应为空");
        wire.Value(new {url,dataUrl="png",ticket="local"});
        var image=await host.FetchIcon(url,"lib");
        wire.Value(new {url,dataUrl="png"});
        await host.ConfirmIcon(url,image.Ticket!,"lib");
        Require(wire.Paths.SequenceEqual(["status","lookup","site-icon","site-icon/confirm"]) &&
            wire.Bodies.Skip(1).All(b=>JsonDocument.Parse(b).RootElement.GetProperty("libraryId").GetString()=="lib"),"站标未绑定库");
        break;
    default: throw new ArgumentException();
}

// Normal tests delegate to Process. The simulated path never starts a process.
sealed class ProbeProcess : Process
{
    public static string Scenario="退出超时";
    const BindingFlags Private=BindingFlags.Instance|BindingFlags.NonPublic;
    public static ProbeProcess Current(HostClient client) =>
        (ProbeProcess)typeof(HostClient).GetField("host",Private)!.GetValue(client)!;
    public static Task<ProbeProcess> Prepare(HostClient client)
    {
        if (Scenario=="启动失败") throw new IOException();
        var process=Current(client);
        process.simulate=true;
        process.Code=Scenario switch {"正常退出"=>0,"异常退出"=>42,_=>(int?)null};
        typeof(HostClient).GetField("started",Private)!.SetValue(client,true);
        return Task.FromResult(process);
    }
    bool simulate;
    public int? Code;
    public Exception? InputError,KillError;
    public List<string> Calls=[];
    public StreamWriter Input=new(Stream.Null);
    public new StreamWriter StandardInput
    {
        get
        {
            if (!simulate) return base.StandardInput;
            Calls.Add("input");
            if (InputError!=null) throw InputError;
            return Input;
        }
    }
    public new bool WaitForExit(int milliseconds)
    {
        if (!simulate) return base.WaitForExit(milliseconds);
        Calls.Add($"wait:{milliseconds}");
        return Code!=null;
    }
    public new void Kill(bool entireProcessTree)
    {
        if (!simulate) { base.Kill(entireProcessTree); return; }
        Calls.Add($"kill:{entireProcessTree}");
        if (KillError!=null) throw KillError;
    }
    public new int ExitCode
    {
        get
        {
            if (!simulate) return base.ExitCode;
            Calls.Add("code");
            return Code ?? throw new InvalidOperationException();
        }
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing && simulate) Calls.Add("dispose");
        base.Dispose(disposing);
    }
}

sealed class BrokenClient : HttpClient
{
    protected override void Dispose(bool disposing)
    {
        base.Dispose(disposing);
        if (disposing) throw new IOException();
    }
}

static class ApplicationConfiguration { public static void Initialize() {} }
static class Application { public static void Run(DesktopContext app) {} }
static class MessageBox { public static void Show(string dialog,string title) => DesktopEntry.Emit(new {dialog}); }
sealed class DesktopContext : IDisposable
{
    public DesktopContext(HostClient client,bool integrate,string directory,bool silent)
    {
        if (ProbeProcess.Scenario=="初始化失败") throw new IOException();
    }
    public void Dispose() {}
}

sealed class Wire : HttpMessageHandler
{
    public List<string> Paths {get;}=[];
    public List<string> Bodies {get;}=[];
    public Capture Last => JsonSerializer.Deserialize<Capture>(Bodies.Last(),JsonSerializerOptions.Web)!;
    public Func<Capture,Task<HttpResponseMessage>> Reply = _=>throw new InvalidOperationException();
    public void Fail(int status) => Reply=_=>Task.FromResult(new HttpResponseMessage((HttpStatusCode)status));
    public static HttpResponseMessage Ok(object value) => new(HttpStatusCode.OK){Content=JsonContent.Create(value)};
    public void Value(object value) => Reply=_=>Task.FromResult(Ok(value));
    public static Receipt Saved(Capture c) => new("active",c.Op,c.ExpectedId==null ? 1 : 0,c.ExpectedId!=null,
        new(c.ExpectedId ?? "r",c.Url,c.Title,c.Note,1,c.SourceName,c.SourceUrl),c.CollectionIds,c.Inbox,c.TagIds);
    public void Accept(Func<Capture,Receipt>? result=null) => Reply=c=>Task.FromResult(Ok((result ?? Saved)(c)));

    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
    {
        Paths.Add(request.RequestUri!.AbsolutePath["/api/desktop/".Length..]);
        Bodies.Add(await request.Content!.ReadAsStringAsync(token));
        return await Reply(Last);
    }
}
