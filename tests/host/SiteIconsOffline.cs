using System.IO.Compression;
using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using static System.Buffers.Binary.BinaryPrimitives;

static void Check(bool valid,string name)
{
    if (!valid) throw new InvalidDataException(name);
}
static int Status(IResult result) => ((IStatusCodeHttpResult)result).StatusCode!.Value;
static JsonElement Body(IResult result) => JsonSerializer.SerializeToElement(
    ((IValueHttpResult)result).Value,JsonSerializerOptions.Web);
static HttpResponseMessage Image(byte[] bytes,string? mime="image/x-icon")
{
    var content = new ByteArrayContent(bytes);
    if (mime!=null) content.Headers.ContentType = new MediaTypeHeaderValue(mime);
    return new(HttpStatusCode.OK) {Content=content};
}
static HttpResponseMessage Redirect(string target,int status=302)
{
    var result = new HttpResponseMessage((HttpStatusCode)status);
    result.Headers.Location = new Uri(target,UriKind.RelativeOrAbsolute);
    return result;
}
static HttpResponseMessage Missing() => new(HttpStatusCode.NotFound);
static HttpResponseMessage Html(string html) => Image(Encoding.UTF8.GetBytes(html),"text/html");

foreach (var value in new[] {"0.0.0.0","127.0.0.1","10.0.0.1","169.254.169.254","172.31.0.1",
    "192.168.1.1","100.64.1.2","198.18.1.1","192.0.2.1","224.0.0.1","255.255.255.255","::1","::",
    "fc00::1","fe80::1","::ffff:10.0.0.1","2001:db8::1","2002:7f00:1::","64:ff9b::1","ff00::1"})
    Check(!SiteIconDownload.Public(IPAddress.Parse(value)),value);

// A synthetic 1x1 BGRA DIB inside an ICO file.
var ico = new byte[66];
ico[2] = ico[4] = ico[6] = ico[7] = 1;
ico[14] = 44;
ico[18] = 22;
ico[22] = 40;
ico[26] = ico[34] = 1;
ico[30] = 2;
ico[36] = 32;
ico[64] = 90;
ico[65] = 255;
var clock = new Clock();
var root = Path.Combine(Environment.CurrentDirectory,"one");
const string url = "https://lake.example.org/private?q=书#节";
var request = new SiteIconRequest(url);
var destination = IPAddress.Parse("93.184.216.34");
var clear = RasterSamples.TransparentPng(128,128);
var clearIco = RasterSamples.Ico(RasterSamples.TransparentPng(16,16),clear);
await VerifyDiscovery();
var dns = new List<string>();
var visits = new List<Uri>();
var answers = new Queue<IPAddress[]>();
var replies = new Queue<HttpResponseMessage>();
var download = new SiteIconDownload((host,token)=>{
    dns.Add(host);
    return Task.FromResult(answers.TryDequeue(out var a) ? a : [destination]);
},endpoint=>{
    Check(endpoint.Equals(new IPEndPoint(destination,443)),"pinned endpoint");
    return new Handler(message=>{
        if (message.Method!=HttpMethod.Get || message.Headers.Any() || message.Content!=null)
            throw new Exception("expected GET without extra headers or content");
        visits.Add(message.RequestUri!);
        return replies.Dequeue();
    });
});
var icons = new SiteIcons(root,download,clock);
IResult Read(SiteIcons service,string address=url) => service.Read(new(address));
string? Cached(SiteIcons service,string address=url) =>
    Body(Read(service,address)).TryGetProperty("dataUrl",out var data) ? data.GetString() : null;
async Task<IResult> Fetch(int expected,params HttpResponseMessage[] responses)
{
    foreach (var response in responses) replies.Enqueue(response);
    // Failed favicon requests still get the two independent root probes.
    if (expected==502) { replies.Enqueue(Missing()); replies.Enqueue(Missing()); }
    var result = await icons.Fetch(request,default);
    Check(Status(result)==expected && replies.Count==0,"fetch "+expected);
    if (expected==502)
        Check(visits[^2].AbsoluteUri=="https://lake.example.org/" &&
            visits[^1].AbsoluteUri=="https://lake.example.org/apple-touch-icon.png","fallback after rejection");
    return result;
}
async Task<string> NewTicket()
{
    var reply = await Fetch(200,Image(clearIco));
    return Body(reply).GetProperty("ticket").GetString()!;
}
Check(Cached(icons)==null && dns.Count==0,"cold read offline");
var preview = Body(await Fetch(200,Redirect("https://cdn.example.org/icon.png"),Image(clearIco)));
Check(dns.SequenceEqual(["lake.example.org.","cdn.example.org."]) &&
    visits[0].AbsoluteUri=="https://lake.example.org/favicon.ico" && visits[1].PathAndQuery=="/icon.png","redirect");
var ticket = preview.GetProperty("ticket").GetString()!;
Check(Cached(icons)==null && Status(icons.Confirm(new(url+"x",ticket)))==409,"bound to exact URL");
var confirmed = icons.Confirm(new(url,ticket));
Check(Status(confirmed)==200 && Status(icons.Confirm(new(url,ticket)))==409,"one-use confirmation");
var png = preview.GetProperty("dataUrl").GetString()!;
Check(png.StartsWith("data:image/png;base64,iVBOR") && Cached(icons)==png &&
    Cached(new SiteIcons(root,download,clock),url+"x")==png && Cached(icons,url.Replace("https","http"))==null &&
    Cached(new SiteIcons(root+"2",download,clock))==null && dns.Count==2,"cache scope and restart");

// Reading an old padded icon must neither reframe it in memory nor rewrite it on disk.
var cachedFile = Directory.GetFiles(Path.Combine(root,"site-icons")).Single();
var original = File.ReadAllBytes(cachedFile);
var legacy = RasterSamples.Padded();
File.WriteAllBytes(cachedFile,legacy);
var readBack = Convert.FromBase64String(Cached(icons)!.Split(',')[1]);
Check(ReadInt32BigEndian(readBack.AsSpan(16))==100 && File.ReadAllBytes(cachedFile).SequenceEqual(legacy) &&
    dns.Count==2,"historical icon unchanged");
File.WriteAllBytes(cachedFile,original);

var old = await NewTicket();
var latest = await NewTicket();
Check(Status(icons.Confirm(new(url,old)))==409,"older request superseded");
clock.Advance(31);
Check(Status(icons.Confirm(new(url,latest)))==409,"ticket expiry");
var waiting = new TaskCompletionSource<IPAddress[]>(TaskCreationOptions.RunContinuationsAsynchronously);
int attempts = 0;
var racing = new SiteIcons(root,new SiteIconDownload((_,_)=>++attempts==1 ?
    waiting.Task : Task.FromResult(new[] {destination}),_=>new Handler(_=>Image(clearIco))),clock);
var late = racing.Fetch(request,default);
var changed = await racing.Fetch(new(url+"2"),default);
waiting.SetResult([destination]);
Check(Status(await late)==409 && Status(changed)==200,"late result after address switch");
Check(Status(racing.Confirm(new(url+"2",Body(changed).GetProperty("ticket").GetString()!)))==200,
    "latest ticket survives an earlier completion");
foreach (var target in new[] {"http://lake.example.org/","file:///tmp/a","https://[::1]/","//127.0.0.1/",
    "https://user@lake.example.org/","https://lake.example.org:8443/","https://host.local/","https://localhost/"})
    await Fetch(502,Redirect(target));
await Fetch(502,Redirect("/a"),Redirect("/b"),Redirect("/c"),Redirect("/d"));
answers.Enqueue([destination,IPAddress.Loopback]);
await Fetch(502);
answers.Enqueue([destination]);
answers.Enqueue([IPAddress.Parse("169.254.169.254")]);
await Fetch(502,Redirect("/rebind"));
await Fetch(502,Image(new byte[131073]));
var oversized = Image(new byte[131073]);
oversized.Content.Headers.ContentLength = 1;
await Fetch(502,oversized);
var mismatch = Image(ico);
mismatch.Content.Headers.ContentLength = ico.Length+1;
await Fetch(502,mismatch);
foreach (var mime in new[] {"image/ico","image/icon","binary/octet-stream","application/octet-stream",
    "image/vnd.microsoft.icon",null}) await Fetch(200,Image(clearIco,mime));
foreach (var mime in new[] {"image/svg+xml","text/html","application/javascript","image/gif","image/jpeg","image/webp"})
    await Fetch(502,Image(ico,mime));
var malformed = Image(ico,null);
malformed.Content.Headers.TryAddWithoutValidation("Content-Type","not a mime");
await Fetch(502,malformed);
var encodedImage = Image(clear);
encodedImage.Content.Headers.ContentEncoding.Add("gzip");
await Fetch(502,encodedImage);
await VerifyRoutes();
RasterSamples.Verify(ico);
await Fetch(502,Image("<svg onload='bad()'/>"u8.ToArray(),"image/png"));
var huge = ico.ToArray();
WriteInt32LittleEndian(huge.AsSpan(26),int.MaxValue);
await Fetch(502,Image(huge));
var rawPng = Convert.FromBase64String(png.Split(',')[1]);
await Fetch(200,Image(rawPng,"image/png"));
rawPng[20] ^= 1;
await Fetch(502,Image(rawPng,"image/png"));
await Fetch(502,new HttpResponseMessage(HttpStatusCode.NotFound));
Check(Cached(icons)==png,"failed update keeps image");
foreach (var cancelAt in new[] {2,3})
{
    // Cancellation during discovery or image upgrade must win over the usable low-res fallback.
    using var cancel = new CancellationTokenSource();
    int calls = 0;
    var interrupted = new SiteIconDownload((_,token)=>{
        if (++calls==cancelAt) cancel.Cancel();
        token.ThrowIfCancellationRequested();
        return Task.FromResult(new[] {destination});
    },_=>new Handler(_=>calls==1 ? Image(ico) : Html("<head></head>")));
    if (cancelAt==2)
    {
        try { await interrupted.Fetch(new(url),cancel.Token); throw new Exception("ignored discovery cancellation"); }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested) { }
    }
    else
    {
        var service = new SiteIcons(root,interrupted,clock);
        Check(Status(await service.Fetch(request,cancel.Token))==504 && Cached(service)==png,"cancelled upgrade");
    }
    Check(calls==cancelAt,"no requests after cancellation");
}
var timeout = new SiteIcons(root,new SiteIconDownload(async (_,token)=>{
    await Task.Delay(Timeout.Infinite,token);
    return [];
},_=>throw new Exception()),clock);
Check(Status(await timeout.Fetch(request,default))==504 && Cached(icons)==png,"deadline");
clock.Advance(31);
for (int i=0;i<32;i++)
{
    replies.Enqueue(Image(clearIco));
    Check(Status(await icons.Fetch(new($"https://icon{i}.example.org"),default))==200,"issue");
}
await Fetch(429);
clock.Advance(31);
await Fetch(200,Image(clearIco));
Console.WriteLine("offline icons passed");

async Task VerifyDiscovery()
{
    const string origin = "https://lake.example.org", favicon = origin+"/favicon.ico", home = origin+"/";
    const string cdn = "https://cdn.example.org/icon144.png", apple = origin+"/apple-touch-icon.png";
    const string linked = "<link rel=icon sizes=144x144 href=/linked.png>";
    var small = RasterSamples.TransparentPng(16,16);
    static HttpResponseMessage Icon(int size) => Image(RasterSamples.TransparentPng(size,size),"image/png");

    var lookups = new List<string>();
    async Task Expect(int size,params (string Url,HttpResponseMessage Response)[] steps)
    {
        lookups.Clear();
        var sent = new List<string>();
        var source = new SiteIconDownload((host,_)=>{
            lookups.Add(host);
            return Task.FromResult(host=="private.example.org." ? new[] {IPAddress.Parse("10.0.0.1")} : [destination]);
        },endpoint=>{
            if (!endpoint.Equals(new IPEndPoint(destination,443))) throw new Exception("unapproved endpoint");
            return new Handler(message=>{
                if (message.Method!=HttpMethod.Get || message.Headers.Any() || message.Content!=null)
                    throw new Exception("expected GET without extra headers or content");
                sent.Add(message.RequestUri!.AbsoluteUri);
                if (sent.Count>steps.Length) throw new Exception("extra request "+sent.Last());
                return steps[sent.Count-1].Response;
            });
        });
        var result = await source.Fetch(new(url),default);
        Check(sent.SequenceEqual(steps.Select(s=>s.Url)), "expected "+string.Join(", ",steps.Select(s=>s.Url))+
            " but sent "+string.Join(", ",sent));
        Check(ReadInt32BigEndian(result.AsSpan(16))==size && ReadInt32BigEndian(result.AsSpan(20))==size,
            $"expected {size}x{size} from {sent.Last()}");
    }
    await Expect(128,(favicon,Image(clear)));
    await Expect(128,(favicon,Image(clearIco)));
    static HttpResponseMessage Dib(int size) => Image(RasterSamples.Ico(RasterSamples.BlackDib(size,24)));
    await Expect(128,(favicon,Dib(64)),(home,Html("""
        <head><link rel=icon sizes=513x513 href=/too-big><link rel=icon sizes=180x180 href=/other>
        <link rel=icon sizes=512x512 href=/hd></head>
        """)),(origin+"/hd",Icon(512)));
    await Expect(180,(favicon,Icon(64)),(home,Html("<head>"+linked+"</head>")),(origin+"/linked.png",Icon(180)));
    await Expect(128,(favicon,Dib(160)),(home,Html("<head>"+linked+"</head>")),(origin+"/linked.png",Icon(128)));
    await Expect(128,(favicon,Dib(128)),(home,Html("<head>"+linked+"</head>")),
        (origin+"/linked.png",Icon(96)),(apple,Missing()));
    await Expect(64,(favicon,Dib(96)),(home,Html("<head>"+linked+"</head>")),
        (origin+"/linked.png",Image(RasterSamples.Ico(RasterSamples.TransparentPng(64,64)))),(apple,Dib(112)));
    await Expect(64,(favicon,Image(RasterSamples.TransparentPng(256,32))),(home,Missing()),(apple,Dib(64)));
    await Expect(32,(favicon,Dib(48)),(home,Html("<head><link rel=icon sizes=32x32 href=/small.png></head>")),
        (apple,Missing()),(origin+"/small.png",Icon(32)));
    await Expect(96,(favicon,Image(RasterSamples.TransparentPng(144,64))),(home,Missing()),(apple,Icon(96)));
    await Expect(36,(favicon,Image(RasterSamples.Padded())),(home,Missing()),(apple,Missing()));
    // Match the IDN identity used for DNS and the origin cache, without folding path or query case.
    var idn = new Uri("https://bücher.example.org/");
    var unique = SiteIconHead.Candidates(idn,"""
        <head><link rel=icon sizes=192x192 href=https://xn--bcher-kva.example.org/favicon.ico>
        <link rel=icon sizes=180x180 href="/Hero?q=A">
        <link rel=icon sizes=144x144 href="https://xn--bcher-kva.example.org/Hero?q=A#ignored">
        <link rel=icon sizes=128x128 href="/Hero?q=a">
        <link rel=icon sizes=96x96 href="/hero?q=a">
        <link rel=apple-touch-icon sizes=513x512 href="https://xn--bcher-kva.example.org/apple-touch-icon.png"></head>
        """,new Uri(idn,"/favicon.ico"));
    Check(unique.Select(c=>c.Uri.PathAndQuery).SequenceEqual(["/Hero?q=A","/Hero?q=a","/hero?q=a"]),
        "canonical IDN paths and queries");
    await Expect(144,(favicon,Image(small)),
        (home,Html($"<head><link rel=\"icon\" sizes=\"144x144\" href=\"{cdn}\"></head>")),(cdn,Icon(144)));
    await Expect(180,(favicon,Image(RasterSamples.TransparentPng(128,32))),(home,Html("""
        <head>
        <link rel="icon" sizes="512x513" href="/huge.png">
        <link rel="icon" sizes="256x256" href="/vector.SVG?x=1">
        <link rel="icon" type="image/svg+xml" sizes="256x256" href="/vector">
        <link rel=mask-icon sizes=256x256 href=/mask>
        <link rel=manifest sizes=256x256 href=/manifest>
        <link rel=stylesheet sizes=256x256 href=/style>
        <link rel=icon sizes=256x256 href=data:image/png,bad>
        <link rel=icon sizes=32x32 href=/tiny.png>
        <link rel=icon sizes=180x180 href=/same.ico>
        <LINK REL='SHORTCUT Icon' SIZES='any 32x32 180x180' HREF=/best.png>
        </head>
        """)),(origin+"/best.png",Icon(180)));
    await Expect(144,(favicon,Missing()),(home,Html($"""
        <head>
        <link rel=icon sizes=256x256 href=https://bad.example.org:8443/icon>
        <link rel=icon sizes=255x255 href=http://bad.example.org/icon>
        <link rel=icon sizes=254x254 href=https://user@bad.example.org/icon>
        <link rel=icon sizes=253x253 href=https://private.example.org/icon>
        {linked}
        </head>
        """)),(origin+"/linked.png",Icon(144)));
    Check(lookups.SequenceEqual(["lake.example.org.","lake.example.org.","private.example.org.","lake.example.org."]),
        "private CDN rejected before transport, invalid targets rejected before DNS");

    const string trap = "<link rel=icon sizes=256x256 href=/trap>";
    foreach (var end in new[] {"</HEAD>","<body class=page>"})
        await Expect(144,(favicon,Missing()),(home,Html($"""
            <head><!-- {trap} --><ScRiPt type="text/javascript">{trap}</script>
            <style>{trap}</STYLE><base href='https://cdn.example.org/assets/'>
            <link href="icon.png?a=1&amp;b=2" rel='apple-touch-icon-precomposed' sizes=144x144>
            {end}{trap}
            """)),("https://cdn.example.org/assets/icon.png?a=1&b=2",Icon(144)));
    await Expect(96,(favicon,Missing()),(home,Redirect("https://cdn.example.org/folder/index.html")),
        ("https://cdn.example.org/folder/index.html",Html("""
            <head><base href=http://unsafe.example.org/><link rel=icon sizes=96x96 href=tile.png></head>
            """)),("https://cdn.example.org/folder/tile.png",Icon(96)),("https://cdn.example.org/apple-touch-icon.png",Missing()));
    foreach (var target in new[] {"http://bad.example.org/x","https://bad.example.org:8443/x","https://private.example.org/x"})
    {
        await Expect(64,(favicon,Missing()),(home,Redirect(target)),(apple,Icon(64)));
        await Expect(64,(favicon,Missing()),(home,Html("<head>"+linked+"</head>")),
            (origin+"/linked.png",Redirect(target)),(apple,Icon(64)));
    }

    await Expect(128,(favicon,Missing()),(home,Html("<head></head>")),(apple,Icon(128)));
    await Expect(16,(favicon,Image(small)),(home,Missing()),(apple,Missing()));
    await Expect(16,(favicon,Image(small)),(home,Html("<head>"+linked+"</head>")),
        (origin+"/linked.png",Image([1,2,3])),(apple,Icon(8)));
    await Expect(32,(favicon,Image(small)),(home,Html("""
        <head><link rel=icon sizes=256x256 href=/favicon.ico>
        <link rel=icon sizes=224x224 href=/a><link rel=icon sizes=192x192 href=https://LAKE.example.org:443/a>
        <link rel=icon sizes=128x128 href=/b><link rel=icon sizes=64x64 href=/c></head>
        """)),(origin+"/a",Icon(32)),(origin+"/b",Missing()));
    await Expect(64,(favicon,Missing()),(home,Html("""
        <head><link rel=icon href=/other.ico><link rel=icon href=/other.png></head>
        """)),(apple,Missing()),(origin+"/other.png",Icon(64)));
    await Expect(48,(favicon,Image(small)),(home,Html("""
        <head><link rel=icon sizes=32x32 href=/tiny><link rel=icon sizes=48x48 href=/larger></head>
        """)),(apple,Missing()),(origin+"/larger",Icon(48)));
    await Expect(16,(favicon,Image(small)),(home,Html("<head><link rel=icon sizes=16x16 href=/tiny></head>")),
        (apple,Missing()));
    // The implicit fallback must not erase explicit size or type information.
    foreach (var attributes in new[] {"sizes=16x16","sizes=513x513","type=image/svg+xml"})
        await Expect(16,(favicon,Image(small)),
            (home,Html($"<head><link rel=apple-touch-icon {attributes} href=/apple-touch-icon.png></head>")));
    await Expect(128,(favicon,Missing()),(home,Redirect("https://cdn.example.org/index.html")),
        ("https://cdn.example.org/index.html",Html("<head></head>")),
        ("https://cdn.example.org/apple-touch-icon.png",Icon(128)));
    // Three redirects are available separately to each logical request.
    await Expect(144,(favicon,Redirect("/1")),(origin+"/1",Redirect("/2")),(origin+"/2",Redirect("/3")),
        (origin+"/3",Missing()),(home,Redirect("/4")),(origin+"/4",Redirect("/5")),(origin+"/5",Redirect("/6")),
        (origin+"/6",Html("<head>"+linked+"</head>")),(origin+"/linked.png",Redirect("/7")),
        (origin+"/7",Redirect("/8")),(origin+"/8",Redirect("/9")),(origin+"/9",Icon(144)));

    const int limit = 64*1024;
    foreach (var (mime,coding,status) in new (string?,string?,int)[] {
        (null,null,200),("text/plain",null,200),("text/html","zstd",200),
        ("text/html","gzip, br",200),("text/html",null,206)
    })
    {
        var body = new ObservedStream(Encoding.UTF8.GetBytes("<head>"+linked+"</head>"));
        var response = new HttpResponseMessage((HttpStatusCode)status) {Content=new StreamContent(body)};
        if (mime!=null) response.Content.Headers.ContentType = new(mime);
        if (coding!=null) response.Content.Headers.TryAddWithoutValidation("Content-Encoding",coding);
        await Expect(64,(favicon,Missing()),(home,response),(apple,Icon(64)));
        Check(body.Consumed==0,"ignored HTML response must not be read");
    }

    // The first complete tag ends precisely at byte 65536. A larger icon in the tail must be invisible.
    var boundary = "<head>".PadRight(limit-linked.Length)+linked+trap+new string(' ',1024*1024);
    foreach (var coding in new[] {"","gzip","deflate","raw","br"})
    {
        var body = new ObservedStream(Encode(boundary,coding));
        var response = new HttpResponseMessage(HttpStatusCode.OK) {Content=new StreamContent(body)};
        response.Content.Headers.ContentType = MediaTypeHeaderValue.Parse("application/xhtml+xml; charset=utf-8");
        if (coding!="") response.Content.Headers.ContentEncoding.Add(coding=="raw" ? "deflate" : coding);
        await Expect(144,(favicon,Missing()),(home,response),(origin+"/linked.png",Icon(144)));
        Check(body.Consumed is >0 and <=limit,"input bound "+coding);
    }
    // Uncompressed DEFLATE blocks force decoder read-ahead up to the wire limit.
    foreach (var coding in new[] {"gzip","deflate"})
    {
        var wire = Encode("<head>"+linked+new string(' ',2*limit)+trap,coding,CompressionLevel.NoCompression);
        Check(wire.Length>limit,"oversized wire fixture");
        var body = new ObservedStream(wire);
        var response = new HttpResponseMessage(HttpStatusCode.OK) {Content=new StreamContent(body)};
        response.Content.Headers.ContentType = new("text/html");
        response.Content.Headers.ContentEncoding.Add(coding);
        await Expect(144,(favicon,Missing()),(home,response),(origin+"/linked.png",Icon(144)));
        Check(body.Consumed is >0 and <=limit,"compressed input bound "+coding);
    }

    static byte[] Encode(string html,string coding,CompressionLevel level=CompressionLevel.Fastest)
    {
        var bytes = Encoding.UTF8.GetBytes(html);
        if (coding=="") return bytes;
        using var output = new MemoryStream();
        using (Stream encoder = coding switch {
            "gzip"=>new GZipStream(output,level,true),
            "deflate"=>new ZLibStream(output,level,true),
            "raw"=>new DeflateStream(output,level,true),
            "br"=>new BrotliStream(output,level,true),
            _=>throw new ArgumentException(coding)
        }) encoder.Write(bytes);
        return output.ToArray();
    }
}

async Task VerifyRoutes()
{
    var mode = SiteIconProxyMode.Direct;
    var fake = IPAddress.Parse("198.18.1.1");
    foreach (var ip in new[] {"198.18.0.0","198.19.255.255"})
        Check(SiteIconDownload.IsFakeIp(IPAddress.Parse(ip)) && !SiteIconDownload.Public(IPAddress.Parse(ip)),ip);
    foreach (var ip in new[] {"198.17.255.255","198.20.0.0","::ffff:198.18.1.1","::1"})
        Check(!SiteIconDownload.IsFakeIp(IPAddress.Parse(ip)),ip);
    var proxy = new Uri("http://127.0.0.1:7890");
    using (var transport = SiteIconDownload.Transport(proxy))
    {
        Check(transport.UseProxy && transport.ActivityHeadersPropagator==null &&
            transport.Proxy is WebProxy { UseDefaultCredentials:false } configured &&
            configured.Address==proxy && transport.DefaultProxyCredentials==null && !transport.UseCookies &&
            !transport.AllowAutoRedirect && transport.MaxResponseHeadersLength==16 && transport.MaxResponseDrainSize==0 &&
            transport.AutomaticDecompression==DecompressionMethods.None &&
            transport.SslOptions.CertificateChainPolicy?.DisableCertificateDownloads==true,"proxy transport");
    }
    using (var socks = SiteIconDownload.Transport(new Uri("socks4://localhost:1080")))
        Check((socks.Proxy as WebProxy)?.Address==new Uri("socks4a://localhost:1080"),"proxy resolves domain");
    Uri? route = proxy;
    IPAddress[] ips = [fake];
    var trace = new List<string>();
    var service = new SiteIcons(root,new SiteIconDownload(
        (host,_)=>{ trace.Add("dns "+host); return Task.FromResult(ips); },
        endpoint=>new Handler(_=>{trace.Add("direct "+endpoint); return replies.Dequeue();}),
        ()=>mode,
        uri=>{trace.Add("query "+uri.Host); return uri.Host=="cdn.example.org" ? null : route;},
        via=>new Handler(message=>{
            trace.Add("proxy "+via.Scheme+" "+message.RequestUri);
            if (via!=route || message.Headers.Any()) throw new Exception("unexpected proxy request");
            if (replies.Count==0) throw new HttpRequestException();
            return replies.Dequeue();
        })),clock);
    async Task Expect(int status,string[] expected,params HttpResponseMessage[] responses)
    {
        trace.Clear();
        foreach (var response in responses) replies.Enqueue(response);
        var result = await service.Fetch(request,default);
        Check(Status(result)==status && replies.Count==0 && trace.SequenceEqual(expected),
            "route "+Status(result)+" "+string.Join(", ",trace));
    }
    const string query = "query lake.example.org", lookup = "dns lake.example.org.";
    const string sent = "proxy http https://lake.example.org/favicon.ico";
    string[] blockedProxy = [query,sent,query,"proxy http https://lake.example.org/",
        query,"proxy http https://lake.example.org/apple-touch-icon.png"];
    string[] blockedDns = [query,lookup,query,lookup,query,lookup];
    await Expect(502,[lookup,lookup,lookup]);
    ips = [destination];
    await Expect(200,[lookup,"direct 93.184.216.34:443"],Image(clearIco));
    mode = SiteIconProxyMode.System;
    ips = [fake];
    foreach (var code in new[] {301,302,303,307,308})
        await Expect(200,[query,sent,"query cdn.example.org","dns cdn.example.org.","direct 198.18.1.1:443",
            query,"proxy http https://lake.example.org/b"],Redirect("https://cdn.example.org/a",code),
            Redirect("https://lake.example.org/b"),Image(clearIco));
    await Expect(200,[query,sent,query,"proxy http https://lake.example.org/",
        "query cdn.example.org","dns cdn.example.org.","direct 198.18.1.1:443",
        query,"proxy http https://lake.example.org/image"],
        Image(ico),Html("<head><link rel=icon sizes=64x64 href=https://cdn.example.org/a></head>"),
        Redirect("https://lake.example.org/image"),Image(clearIco));
    foreach (var target in new[] {"http://lake.example.org/","https://localhost/","https://printer.local/","https://127.0.0.1/"})
        await Expect(502,blockedProxy,Redirect(target));
    await Expect(502,blockedProxy); // Proxy failure must not try local DNS.
    foreach (var scheme in new[] {"https","socks4","socks4a","socks5"})
    {
        route = new Uri(scheme+"://localhost:1080");
        await Expect(200,[query,"proxy "+scheme+" https://lake.example.org/favicon.ico"],Image(clearIco));
    }
    foreach (var invalid in new[] {"ftp://localhost:21","http://user@localhost:80","http://localhost:0"})
    {
        route = new Uri(invalid);
        await Expect(502,[query,query,query]);
    }
    route = null;
    await Expect(200,[query,lookup,"direct 198.18.1.1:443"],Image(clearIco));
    foreach (var ip in new[] {"127.0.0.1","10.0.0.1","172.16.0.1","169.254.169.254","192.168.1.1","100.64.1.2","::1","fc00::1"})
    {
        ips = [IPAddress.Parse(ip)];
        await Expect(502,blockedDns);
        ips = [fake,IPAddress.Parse(ip)];
        await Expect(502,blockedDns);
    }
    ips = [];
    await Expect(502,blockedDns);
    ips = Enumerable.Repeat(fake,33).ToArray();
    await Expect(502,blockedDns);

    var page = new Uri(url);
    var env = new Dictionary<string,string> {
        ["HTTPS_PROXY"]="127.0.0.1:7890", ["HTTP_PROXY"]="http://localhost:8080",
        ["ALL_PROXY"]="socks5://localhost:1234", ["NO_PROXY"]="other.org, .example.org:80, ample.org"
    };
    Uri? Resolve(Uri uri) => SiteIconProxy.Resolve(uri,key=>env.GetValueOrDefault(key),_=>throw new Exception());
    Check(Resolve(page)==proxy && Resolve(new("http://lake.example.org"))==null,"proxy precedence and port");
    env.Remove("HTTPS_PROXY");
    Check(Resolve(page)==new Uri(env["ALL_PROXY"]) && Resolve(new("http://other.net"))==new Uri(env["HTTP_PROXY"]),"fallback");
    foreach (var bypass in new[] {"*","example.org",".example.org","lake.example.org:443"})
    {
        env["NO_PROXY"] = bypass;
        Check(Resolve(page)==null,"no_proxy "+bypass);
    }
    env.Clear();
    Check(SiteIconProxy.Resolve(page,key=>env.GetValueOrDefault(key),_=>proxy)==proxy,"system lookup");
    // A PAC resolver may block past cancellation. It must not hold the caller's
    // library lock, and a late bypass result must not start a connection.
    using var cancel = new CancellationTokenSource();
    var entered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
    var slow = new SiteIconDownload((_,_)=>throw new Exception("late DNS"),_=>throw new Exception(),
        ()=>SiteIconProxyMode.System,_=>{
            entered.SetResult();
            if (!release.Task.Wait(TimeSpan.FromSeconds(5))) throw new Exception("blocked caller");
            return null;
        },_=>throw new Exception());
    try
    {
        var fetching = slow.Fetch(page,cancel.Token);
        await entered.Task.WaitAsync(TimeSpan.FromSeconds(5));
        cancel.Cancel();
        try { await fetching.WaitAsync(TimeSpan.FromSeconds(3)); throw new Exception("ignored cancellation"); }
        catch (OperationCanceledException) { }
    }
    finally { release.SetResult(); }

    const string multi = "http=localhost:8080;https=127.0.0.1:7890;socks=localhost:1080";
    foreach (var value in new[] {"http://user:p=1@localhost:7890","user:p=1@localhost:7890"})
    {
        route = SiteIconProxy.Manual(page,value,null);
        await Expect(502,[query,query,query]);
    }
    Check(SiteIconProxy.Manual(page,multi,null)==proxy &&
        SiteIconProxy.Manual(new("http://lake.example.org"),multi,null)?.Port==8080 &&
        SiteIconProxy.Manual(page,"socks=localhost:1080",null)?.Scheme=="socks4" &&
        SiteIconProxy.Manual(page,"127.0.0.1:7890","<local>;*.EXAMPLE.org")==null &&
        SiteIconProxy.Manual(new("http://intranet"),multi,"<local>")==null &&
        SiteIconProxy.Manual(new("https://example.locals"),multi,"<local>")==proxy &&
        SiteIconProxy.Manual(page,multi,"<local>;*.example.org:80")==proxy,"Windows proxy mapping and bypass");
}

sealed class ObservedStream(byte[] bytes) : MemoryStream(bytes,writable:false)
{
    public long Consumed { get; private set; } = -1;
    protected override void Dispose(bool disposing)
    {
        if (CanRead) Consumed = Position;
        base.Dispose(disposing);
    }
}

sealed class Handler(Func<HttpRequestMessage,HttpResponseMessage> reply) : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage message,CancellationToken token)
        => Task.FromResult(reply(message));
}

sealed class Clock : TimeProvider
{
    long timestamp;
    public override long GetTimestamp() => timestamp;
    public void Advance(int seconds) => timestamp += seconds*TimestampFrequency;
}

static class RasterSamples
{
    static byte[] Deflate(byte[] data)
    {
        using var stream = new MemoryStream();
        using (var z = new ZLibStream(stream,CompressionMode.Compress,true)) z.Write(data);
        return stream.ToArray();
    }

    static byte[] Png(int width,int height,byte depth,byte color,params (string Name,byte[] Data)[] chunks)
    {
        using var output = new MemoryStream();
        output.Write([137,80,78,71,13,10,26,10]);
        void Write(string name,byte[] data)
        {
            Span<byte> word = stackalloc byte[4];
            WriteInt32BigEndian(word,data.Length);
            output.Write(word);
            var bytes = System.Text.Encoding.ASCII.GetBytes(name).Concat(data).ToArray();
            output.Write(bytes);
            uint crc = 0xffffffff;
            foreach (var b in bytes)
            {
                crc ^= b;
                for (int i=0;i<8;i++) crc = (crc&1)==0 ? crc>>1 : (crc>>1)^0xedb88320;
            }
            WriteUInt32BigEndian(word,~crc);
            output.Write(word);
        }
        var header = new byte[13];
        WriteInt32BigEndian(header,width);
        WriteInt32BigEndian(header.AsSpan(4),height);
        header[8] = depth;
        header[9] = color;
        Write("IHDR",header);
        foreach (var chunk in chunks) Write(chunk.Name,chunk.Data);
        Write("IEND",[]);
        return output.ToArray();
    }

    static void Pixels(byte[] file,int width,int height,byte[] rgba)
    {
        var png = SiteIconPng.Sanitize(file);
        void Expect(bool ok)
        {
            if (!ok) throw new Exception($"Expected clean {width}x{height} RGBA PNG");
        }
        Expect(png.AsSpan(0,8).SequenceEqual((ReadOnlySpan<byte>)[137,80,78,71,13,10,26,10]));
        Expect(ReadInt32BigEndian(png.AsSpan(8))==13 && png.AsSpan(12,4).SequenceEqual("IHDR"u8) &&
            ReadInt32BigEndian(png.AsSpan(16))==width && ReadInt32BigEndian(png.AsSpan(20))==height &&
            png.AsSpan(24,5).SequenceEqual((ReadOnlySpan<byte>)[8,6,0,0,0]));
        int size = ReadInt32BigEndian(png.AsSpan(33));
        Expect(png.AsSpan(37,4).SequenceEqual("IDAT"u8) && png.Length==57+size &&
            png.AsSpan(45+size,8).SequenceEqual("\0\0\0\0IEND"u8));
        using var z = new ZLibStream(new MemoryStream(png,41,size),CompressionMode.Decompress);
        var row = new byte[width*4];
        for (int y=0;y<height;y++)
        {
            Expect(z.ReadByte()==0);
            z.ReadExactly(row);
            Expect(row.AsSpan().SequenceEqual(rgba.AsSpan(y*row.Length,row.Length)));
        }
        Expect(z.ReadByte()==-1);
    }

    static void Reject(byte[] file)
    {
        try { SiteIconPng.Sanitize(file); }
        catch (InvalidDataException) { return; }
        throw new Exception("Accepted malformed icon");
    }

    public static byte[] Ico(params byte[][] frames)
    {
        int offset = 6+16*frames.Length;
        var file = new byte[offset+frames.Sum(f=>f.Length)];
        file[2] = 1;
        file[4] = (byte)frames.Length;
        for (int i=0;i<frames.Length;i++)
        {
            var entry = file.AsSpan(6+i*16);
            entry[0] = entry[1] = 3; // Deliberately unreliable. Rank by the image headers.
            WriteInt32LittleEndian(entry[8..],frames[i].Length);
            WriteInt32LittleEndian(entry[12..],offset);
            frames[i].CopyTo(file,offset);
            offset += frames[i].Length;
        }
        return file;
    }

    // 3x3, stored bottom-up. Red/blue palette, diagonal AND transparency.
    static byte[] Dib(int bits)
    {
        int start = bits<=8 ? 48 : 40, stride = bits<=8 ? 4 : 12;
        var dib = new byte[start+3*stride+12];
        dib[0] = 40;
        dib[4] = 3;
        dib[8] = 6;
        dib[12] = 1;
        dib[14] = (byte)bits;
        if (bits<=8)
        {
            dib[32] = 2;
            dib[42] = dib[44] = 255;
        }
        int[] indices = [1,0,0, 1,1,1, 0,1,0];
        for (int y=0;y<3;y++)
        {
            int row = start+y*stride;
            for (int x=0;x<3;x++)
            {
                int index = indices[3*y+x];
                if (bits<=8) dib[row+x*bits/8] |= (byte)(index<<(8-bits-(x*bits%8)));
                else dib[row+x*(bits/8)+(index==1 ? 0 : 2)] = 255;
            }
            dib[start+3*stride+y*4] = (byte)(32<<y);
        }
        return dib;
    }

    public static byte[] TransparentPng(int width,int height) =>
        Png(width,height,8,6,("IDAT",Deflate(new byte[(1+width*4)*height])));

    static byte[] Raster(int width,int height,Func<int,int,uint> pixel,bool png=true)
    {
        int prefix = png ? 1 : 0, stride = width*4+prefix;
        var raw = new byte[height*stride];
        for (int y=0;y<height;y++)
            for (int x=0;x<width;x++)
                WriteUInt32BigEndian(raw.AsSpan(y*stride+prefix+x*4),pixel(x,y));
        return png ? Png(width,height,8,6,("IDAT",Deflate(raw))) : raw;
    }

    public static byte[] Padded() => Raster(100,80,(x,y)=>
        x is >=20 and <52 && y is >=14 and <46 ? 0xf04020ffu : 0);

    static void VerifyFraming()
    {
        Pixels(Padded(),36,36,Raster(36,36,(x,y)=>
            x is >=2 and <34 && y is >=2 and <34 ? 0xf04020ffu : 0,false));
        foreach (var fill in new Func<int,int,uint>[] {
            (_,_)=>0xffffffff, (_,_)=>0,
            (x,y)=>x is >=4 and <28 && y is >=4 and <28 ? 0xffffffff : 0, // Exactly 75%.
            (x,y)=>x==0 && y==12 ? 1u : x is >=8 and <24 && y is >=8 and <24 ? 0xffffffff : 0
        })
            Pixels(Raster(32,32,fill),32,32,Raster(32,32,fill,false));

        // Each 4x4 box mixes opaque red, translucent blue and invisible green/black.
        foreach (int height in new[] {512,256})
        {
            var source = Raster(512,height,(x,y)=>((x+y)%4) switch {
                0=>0xff0000ff, 1=>0x0000ff80, 2=>0x00ff0000, _=>0
            });
            Pixels(source,128,height/4,Raster(128,height/4,(_,_)=>0xaa005560,false));
        }
        // Fractional box boundaries split the third source pixel between two outputs.
        Pixels(Raster(257,1,(x,_)=>x==2 ? 0xffffffff : 0),128,1,
            Raster(128,1,(x,_)=>x switch { 0=>0xffffff01, 1=>0xffffff7e, _=>0 },false));
        // A cropped 224px box still came from an HD source and must fit in 128px.
        var padded = Raster(512,512,(x,y)=>x is >=100 and <300 && y is >=50 and <250 ? 0xffffffff : 0);
        var icon = SiteIconPng.SanitizeWithDimensions(padded);
        if (!icon.IsPng || icon.Width!=128 || icon.Height!=128 || icon.Bytes.Length>128*1024)
            throw new Exception("HD crop must preserve the output limit");
        Reject(TransparentPng(513,513));
        Reject(Ico(TransparentPng(512,512)));
    }

    public static byte[] BlackDib(int side,int bits)
    {
        int stride = ((side*bits+31)/32)*4, mask = ((side+31)/32)*4;
        var dib = new byte[40+side*(stride+mask)];
        dib[0] = 40;
        WriteInt32LittleEndian(dib.AsSpan(4),side);
        WriteInt32LittleEndian(dib.AsSpan(8),2*side);
        dib[12] = 1;
        dib[14] = (byte)bits;
        return dib;
    }

    static void VerifyFrameSelection()
    {
        var small = TransparentPng(16,16);
        var large = TransparentPng(64,64);
        var opaque = new byte[48*48*4];
        for (int i=3;i<opaque.Length;i+=4) opaque[i] = 255;
        Pixels(Ico(small,large),64,64,new byte[64*64*4]);
        Pixels(Ico(small,BlackDib(48,32)),48,48,opaque);
        Pixels(Ico(BlackDib(32,24),TransparentPng(32,32)),32,32,new byte[32*32*4]);
        Pixels(Ico(BlackDib(16,32),BlackDib(48,24)),48,48,opaque);
        Pixels(Ico(TransparentPng(96,8),BlackDib(48,24)),48,48,opaque);

        Reject(Ico());
        Pixels(Ico([..Enumerable.Repeat(small,31),TransparentPng(256,256)]),256,256,new byte[256*256*4]);
        var oversized = TransparentPng(257,16);
        var truncated = BlackDib(48,24)[..^1];
        Reject(Ico(oversized,truncated));
        Pixels(Ico(oversized,truncated,small),16,16,new byte[16*16*4]);
        // Valid structure, invalid scanlines. Only the selected frame is decoded.
        var invalidPixels = Png(32,32,8,6,("IDAT",Deflate([5])));
        Pixels(Ico(invalidPixels,large),64,64,new byte[64*64*4]);
        Reject(Ico(small,invalidPixels));
    }

    public static void Verify(byte[] noMask)
    {
        Pixels(noMask,1,1,[90,0,0,255]);
        (string,byte[]) palette = ("PLTE",[10,20,30, 40,50,60, 70,80,90]), alpha = ("tRNS",[0,128]);
        byte[] a = [10,20,30,0], b = [40,50,60,128], c = [70,80,90,255];
        var filtered = Deflate([0,0,1,2, 1,2,255,255, 2,255,255,2, 3,1,2,254, 4,1,254,1]);
        var indexed = Png(3,5,8,3,palette,alpha,("IDAT",filtered[..5]),("IDAT",filtered[5..]),("tEXt",[65,0,66]));
        byte[] expected = [..a,..b,..c, ..c,..b,..a, ..b,..a,..c, ..b,..c,..a, ..c,..a,..b];
        Pixels(indexed,3,5,expected);
        Pixels(Png(3,1,4,3,palette,alpha,("IDAT",Deflate([0,0x12,0x00]))),3,1,[..b,..c,..a]);
        Pixels(Png(3,1,2,3,palette,alpha,("IDAT",Deflate([0,0x90]))),3,1,[..c,..b,..a]);
        Pixels(Png(3,1,1,3,("PLTE",[10,20,30,40,50,60]),alpha,("IDAT",Deflate([0,0x40]))),3,1,[..a,..b,..a]);
        Pixels(Png(2,1,4,0,("tRNS",[0,5]),("IDAT",Deflate([0,0x5a]))),2,1,[85,85,85,0,170,170,170,255]);
        Pixels(Png(2,1,8,0,("tRNS",[0,7]),("IDAT",Deflate([0,7,8]))),2,1,[7,7,7,0,8,8,8,255]);
        Pixels(Png(2,1,8,2,palette,("tRNS",[0,1,0,2,0,3]),("IDAT",Deflate([1,1,2,3,0,0,1]))),
            2,1,[1,2,3,0,1,2,4,255]);
        Pixels(Png(1,1,8,4,("IDAT",Deflate([0,22,99]))),1,1,[22,22,22,99]);
        Pixels(Png(2,1,8,6,("IDAT",Deflate([1,1,2,3,4,5,6,7,8]))),2,1,[1,2,3,4,6,8,10,12]);
        (string,byte[]) idat = ("IDAT",Deflate([0,0]));
        Reject(Png(1,1,8,3,idat));
        Reject(Png(1,1,8,3,palette,palette,idat));
        Reject(Png(1,1,8,3,palette,alpha,alpha,idat));
        Reject(Png(1,1,8,3,alpha,palette,idat));
        Reject(Png(1,1,8,3,palette,idat,alpha));
        Reject(Png(1,1,8,3,palette,("tRNS",[0,0,0,0]),idat));
        Reject(Png(1,1,1,3,palette,idat));
        Reject(Png(1,1,8,3,palette,("IDAT",Deflate([0,3]))));
        Reject(Png(1,1,8,0,idat,("tEXt",[]),("IDAT",[])));
        Reject(Png(1,1,8,0,palette,idat));
        Reject(Png(1,1,8,0,("acTL",new byte[8]),idat));
        Reject(Png(1,1,8,0,("ABCD",[]),idat));
        Reject(Png(1,1,8,0,("IDAT",Deflate([0,1,2]))));
        Reject(Png(1,1,8,0,("IDAT",Deflate([0]))));
        Reject(Png(1,1,8,0,("IDAT",Deflate([0,0])[..^1])));
        Reject(Png(1,1,8,0,("IDAT",[..Deflate([0,0]),0])));
        Reject(Png(1,1,8,0,("IDAT",Deflate([5,0]))));
        Reject(Png(1,1,8,6,alpha,("IDAT",Deflate([0,0,0,0,0]))));
        Reject(Png(1,1,4,0,("tRNS",[0,16]),idat));
        var metadata = Enumerable.Repeat(("tEXt",new byte[]{65,0,66}),125).ToArray();
        Pixels(Png(1,1,8,0,[..metadata,idat]),1,1,[0,0,0,255]);
        Reject(Png(1,1,8,0,[..metadata,metadata[0],idat]));
        Reject(Ico(Enumerable.Repeat(indexed,33).ToArray()));
        byte[] r = [255,0,0,255], t = [255,0,0,0], u = [0,0,255,255], v = [0,0,255,0];
        byte[] masked = [..t,..u,..r, ..u,..v,..u, ..u,..r,..t];
        foreach (int depth in new[]{1,4,8,24,32})
        {
            var dib = Dib(depth);
            Pixels(Ico(dib),3,3,masked);
            if (depth!=32) Reject(Ico(dib[..^1]));
        }
        var bad = Dib(4);
        bad[48] = 0x20;
        Reject(Ico(bad));
        bad = Dib(1);
        bad[32] = 3;
        Reject(Ico(bad));
        bad = Dib(24);
        bad[32] = 1;
        Reject(Ico(bad));
        bad = Dib(24);
        bad[12] = 2;
        Reject(Ico(bad));
        var high = Dib(32);
        high[43] = 100;
        byte[] original = [..t,..v,..t, ..v,..v,..v, 0,0,255,100,..t,..t];
        Pixels(Ico(Dib(24),high,Dib(1)),3,3,original);
        Pixels(Ico(high,indexed,Dib(4)),3,5,expected);
        var broken = Ico(indexed,high);
        WriteInt32LittleEndian(broken.AsSpan(34),int.MaxValue);
        Reject(broken);
        Pixels(Ico(high,[..Dib(32),0]),3,3,masked);
        VerifyFrameSelection();
        VerifyFraming();
    }
}
