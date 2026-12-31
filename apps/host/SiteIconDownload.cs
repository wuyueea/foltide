using System.Buffers.Binary;
using System.Globalization;
using System.IO.Compression;
using System.IO.Enumeration;
using System.Net;
using System.Net.Http.Headers;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using System.Text;

enum SiteIconProxyMode { System, Direct }

sealed class SiteIconDownload
{
    const int ByteLimit = 128 * 1024;
    readonly Func<string,CancellationToken,Task<IPAddress[]>> resolve;
    readonly Func<IPEndPoint,HttpMessageHandler> handler;
    readonly SemaphoreSlim proxySlots = new(4);
    readonly Func<SiteIconProxyMode> mode;
    readonly Func<Uri,Uri?> resolveProxy;
    readonly Func<Uri,HttpMessageHandler> proxyHandler;

    public SiteIconDownload(Func<SiteIconProxyMode> mode) : this(Dns.GetHostAddressesAsync,Direct,mode,
        SiteIconProxy.Current,via=>Transport(via)) { }
    internal SiteIconDownload(Func<string,CancellationToken,Task<IPAddress[]>> resolve,
        Func<IPEndPoint,HttpMessageHandler> handler) : this(resolve,handler,()=>SiteIconProxyMode.Direct,
            _=>throw new InvalidOperationException(),_=>throw new InvalidOperationException()) { }
    internal SiteIconDownload(Func<string,CancellationToken,Task<IPAddress[]>> resolve,
        Func<IPEndPoint,HttpMessageHandler> handler,Func<SiteIconProxyMode> mode,Func<Uri,Uri?> resolveProxy,
        Func<Uri,HttpMessageHandler> proxyHandler)
    {
        this.resolve = resolve;
        this.handler = handler;
        this.mode = mode;
        this.resolveProxy = resolveProxy;
        this.proxyHandler = proxyHandler;
    }

    internal static SocketsHttpHandler Transport(Uri? proxy)
    {
        // .NET's SOCKS4 resolves the destination locally. Domain targets require 4a.
        if (proxy?.Scheme=="socks4") proxy = new UriBuilder(proxy) { Scheme="socks4a" }.Uri;
        return new() {
            UseProxy=proxy!=null, Proxy=proxy==null ? null : new WebProxy(proxy) { UseDefaultCredentials=false },
            DefaultProxyCredentials=null, UseCookies=false, ActivityHeadersPropagator=null,
            AllowAutoRedirect=false, MaxResponseHeadersLength=16,
            MaxResponseDrainSize=0, AutomaticDecompression=DecompressionMethods.None,
            SslOptions = new() { CertificateChainPolicy = new X509ChainPolicy {
                DisableCertificateDownloads=true, RevocationMode=X509RevocationMode.NoCheck
            }}
        };
    }

    // Pin direct connections without replacing the URI used for TLS or Host.
    static HttpMessageHandler Direct(IPEndPoint target)
    {
        var transport = Transport(null);
        transport.ConnectCallback=async (_,token) => {
            var socket = new Socket(target.AddressFamily,SocketType.Stream,ProtocolType.Tcp);
            try
            {
                await socket.ConnectAsync(target,token);
                if (!target.Equals(socket.RemoteEndPoint)) throw new IOException();
                return new NetworkStream(socket,ownsSocket:true);
            }
            catch { socket.Dispose(); throw; }
        };
        return transport;
    }

    internal static bool IsFakeIp(IPAddress address) =>
        address.GetAddressBytes() is [198,18 or 19,_,_];

    // Conservative subset of global unicast. Never unwrap mapped, translation,
    // tunnel or scoped addresses into an alternative destination.
    internal static bool Public(IPAddress address)
    {
        var b = address.GetAddressBytes();
        if (b.Length==4) return b[0] switch {
            0 or 10 or 127 or >=224 => false,
            100 => b[1] is <64 or >127,
            169 => b[1]!=254,
            172 => b[1] is <16 or >31,
            192 => b[1] is not (0 or 168) &&
                (b[1],b[2]) is not ((31,196) or (52,193) or (88,99) or (175,48)),
            198 => b[1] is not (18 or 19) && !(b[1]==51 && b[2]==100),
            203 => !(b[1]==0 && b[2]==113),
            _ => true
        };
        return address.ScopeId==0 && (b[0]&0xe0)==0x20 &&
            !(b[0]==0x20 && (b[1]==2 || b[1]==1 && (b[2]<2 || b[2]==0xd && b[3]==0xb8))) &&
            !(b[0]==0x3f && (b[1]&0xf0)==0xf0) &&
            !b.AsSpan().StartsWith((ReadOnlySpan<byte>)[0x26,0x20,0,0x4f,0x80,0]);
    }

    internal static bool Allowed(Uri uri)
    {
        if (uri.Scheme is not ("https" or "http") || !uri.IsDefaultPort ||
            uri.HostNameType!=UriHostNameType.Dns || uri.UserInfo.Length!=0 ||
            uri.AbsoluteUri.Length>8192) return false;
        var host = uri.IdnHost.ToLowerInvariant();
        var labels = host.Split('.');
        return labels.Length>=2 && labels.All(label=>label.Length is >0 and <=63 &&
            label[0]!='-' && label[^1]!='-' && label.All(c=>char.IsAsciiLetterOrDigit(c) || c=='-')) &&
            labels[^1] is not ("localhost" or "local" or "internal" or "lan" or "home" or "arpa" or "onion" or "invalid" or "test" or "example") &&
            !labels[^1].All(char.IsAsciiDigit);
    }

    // PAC resolution is synchronous and can outlive the request. Leave the caller's
    // library lock promptly and retain the slot until the actual lookup finishes.
    async Task<Uri?> LookupProxy(Uri uri,CancellationToken token)
    {
        await proxySlots.WaitAsync(token);
        return await Task.Run(()=>{
            try
            {
                token.ThrowIfCancellationRequested();
                return resolveProxy(uri);
            }
            finally { proxySlots.Release(); }
        }).WaitAsync(token);
    }

    async Task<HttpMessageHandler> Route(Uri uri,bool system,CancellationToken token)
    {
        var proxy = system ? await LookupProxy(uri,token) : null;
        token.ThrowIfCancellationRequested();
        if (proxy!=null)
        {
            if (!proxy.IsAbsoluteUri || proxy.Scheme is not ("http" or "https" or "socks4" or "socks4a" or "socks5") ||
                proxy.Host.Length==0 || proxy.Port<=0 || proxy.UserInfo.Length!=0 ||
                proxy.AbsolutePath is not ("" or "/") || proxy.Query.Length!=0 || proxy.Fragment.Length!=0)
                throw new InvalidDataException();
            return proxyHandler(proxy);
        }
        var addresses = await resolve(uri.IdnHost+".",token);
        if (addresses.Length is 0 or >32 || !addresses.All(a=>Public(a) || system && IsFakeIp(a)))
            throw new InvalidDataException();
        var address = addresses.FirstOrDefault(a=>a.AddressFamily==AddressFamily.InterNetwork) ?? addresses[0];
        return handler(new(address,uri.Port));
    }

    static bool ImageType(HttpContentHeaders headers)
    {
        // Missing is permitted. A malformed or ambiguous header is not missing.
        if (!headers.NonValidated.TryGetValues("Content-Type",out var values)) return true;
        return values.Count==1 && MediaTypeHeaderValue.TryParse(values.Single(),out var type) &&
            type.MediaType?.ToLowerInvariant() is "image/png" or "image/x-icon" or "image/vnd.microsoft.icon" or
                "image/ico" or "image/icon" or "application/octet-stream" or "binary/octet-stream";
    }

    const int RequestLimit = 4;
    const int HeadLimit = 64*1024;

    public async Task<byte[]> Fetch(Uri page,CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
        var system = mode()==SiteIconProxyMode.System;
        var favicon = new Uri(page,"/favicon.ico");
        var best = await Request(favicon,system,ReadIcon,token);
        if (best is { IsHighResolutionPng:true }) return best.Value.Bytes;

        var root = new Uri(page,"/");
        var head = await Request(root,system,ReadHead,token);
        var candidates = SiteIconHead.Candidates(head?.Uri ?? root,head?.Html ?? "",favicon);
        int remaining = RequestLimit-2; // favicon and root each consume a slot, even on failure.
        foreach (var candidate in candidates)
        {
            if (candidate.Small && best is { } found &&
                (found.ShortSide>=64 || found.IsPng && candidate.Area<=found.Area)) continue;
            if (remaining--==0) break;
            var icon = await Request(candidate.Uri,system,ReadIcon,token);
            if (icon is { } next && (best is not { } current || next.BetterThan(current)))
                best = next;
            if (best is { IsHighResolutionPng:true }) break;
        }
        token.ThrowIfCancellationRequested();
        return best?.Bytes ?? throw new InvalidDataException();
    }

    // All probes share the same routing policy, manual redirect loop and deadline.
    async Task<T?> Request<T>(Uri uri,bool system,Func<Uri,HttpContent,CancellationToken,Task<T>> read,
        CancellationToken token) where T : struct
    {
        try
        {
            for (var hop=0;hop<=3;hop++)
            {
                token.ThrowIfCancellationRequested();
                if (!Allowed(uri)) break;
                using var client = new HttpMessageInvoker(await Route(uri,system,token));
                using var request = new HttpRequestMessage(HttpMethod.Get,uri);
                using var response = await client.SendAsync(request,token);
                if ((int)response.StatusCode is 301 or 302 or 303 or 307 or 308)
                {
                    if (response.Headers.Location is not { } location ||
                        !Uri.TryCreate(uri,location,out var next) || uri.Scheme=="https" && next.Scheme!="https")
                        break;
                    uri = next;
                    continue;
                }
                if (response.StatusCode!=HttpStatusCode.OK) break;
                var result = await read(uri,response.Content,token);
                token.ThrowIfCancellationRequested();
                return result;
            }
        }
        catch (Exception e) when (e is HttpRequestException or IOException or InvalidDataException or
            SocketException or FormatException or ArgumentException)
        {
            // An unavailable or malformed source does not invalidate an earlier image.
        }
        token.ThrowIfCancellationRequested();
        return null;
    }

    static async Task<DecodedSiteIcon> ReadIcon(Uri uri,HttpContent content,CancellationToken token)
    {
        var headers = content.Headers;
        if (headers.ContentLength>ByteLimit || headers.NonValidated.Contains("Content-Encoding") || !ImageType(headers))
            throw new InvalidDataException();
        using var stream = await content.ReadAsStreamAsync(token);
        var bytes = new byte[ByteLimit+1];
        var count = await stream.ReadAtLeastAsync(bytes,bytes.Length,throwOnEndOfStream:false,cancellationToken:token);
        if (count>ByteLimit || headers.ContentLength is long expected && expected!=count)
            throw new InvalidDataException();
        return SiteIconPng.SanitizeWithDimensions(bytes.AsSpan(0,count));
    }

    static async Task<(Uri Uri,string Html)> ReadHead(Uri uri,HttpContent content,CancellationToken token)
    {
        var headers = content.Headers.NonValidated;
        if (!headers.TryGetValues("Content-Type",out var types) || types.Count!=1 ||
            !MediaTypeHeaderValue.TryParse(types.Single(),out var type) ||
            type.MediaType?.ToLowerInvariant() is not ("text/html" or "application/xhtml+xml"))
            return (uri,"");
        string? coding = null;
        if (headers.TryGetValues("Content-Encoding",out var values))
        {
            if (values.Count!=1) return (uri,"");
            coding = values.Single().Trim().ToLowerInvariant();
            if (coding is not ("gzip" or "deflate" or "br")) return (uri,"");
        }

        using var stream = await content.ReadAsStreamAsync(token);
        using var raw = new HeadStream(stream);
        using Stream decoded = coding switch {
            "gzip"=>new GZipStream(raw,CompressionMode.Decompress),
            "br"=>new BrotliStream(raw,CompressionMode.Decompress),
            "deflate"=>await raw.OpenDeflate(token),
            _=>raw
        };
        var bytes = new byte[HeadLimit];
        try
        {
            var count = await decoded.ReadAtLeastAsync(bytes,HeadLimit,throwOnEndOfStream:false,cancellationToken:token);
            return (uri,Encoding.UTF8.GetString(bytes,0,count));
        }
        catch (InvalidOperationException) when (coding=="br") // Invalid Brotli data.
        {
            return (uri,"");
        }
    }

    // Bound input independently of output, including the decoder's read-ahead.
    sealed class HeadStream(Stream source) : Stream
    {
        int remaining = HeadLimit;
        Memory<byte> prefix;

        public async Task<Stream> OpenDeflate(CancellationToken token)
        {
            // HTTP deflate normally has a zlib wrapper. Some servers use raw DEFLATE.
            prefix = new byte[2];
            await source.ReadExactlyAsync(prefix,token);
            remaining -= prefix.Length;
            int header = BinaryPrimitives.ReadUInt16BigEndian(prefix.Span);
            return (header & 0x0f00)==0x0800 && header%31==0
                ? new ZLibStream(this,CompressionMode.Decompress)
                : new DeflateStream(this,CompressionMode.Decompress);
        }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer,CancellationToken token=default)
        {
            if (!prefix.IsEmpty)
            {
                int n = Math.Min(buffer.Length,prefix.Length);
                prefix[..n].CopyTo(buffer);
                prefix = prefix[n..];
                return n;
            }
            if (remaining==0) return 0;
            int count = await source.ReadAsync(buffer[..Math.Min(buffer.Length,remaining)],token);
            remaining -= count;
            return count;
        }

        public override bool CanRead => true;
        public override bool CanWrite => false;
        public override bool CanSeek => false;
        public override long Length => throw new NotSupportedException();
        public override long Position { get=>throw new NotSupportedException(); set=>throw new NotSupportedException(); }
        public override void Flush() { }
        public override int Read(byte[] buffer,int offset,int count) => throw new NotSupportedException();
        public override long Seek(long offset,SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer,int offset,int count) => throw new NotSupportedException();
    }
}

// Deliberately limited to declarations. No DOM, external resources or script execution.
static class SiteIconHead
{
    // Match DNS and cache identity across Unicode and Punycode spellings.
    static (string,string,int,string) Key(Uri uri) =>
        (uri.Scheme,uri.IdnHost.ToLowerInvariant(),uri.Port,uri.PathAndQuery);

    internal readonly record struct Candidate(Uri Uri,int Rank,int Area,bool Apple)
    {
        public bool Small => Rank==3;
        public bool Ico => Uri.AbsolutePath.EndsWith(".ico",StringComparison.OrdinalIgnoreCase);
    }

    public static IEnumerable<Candidate> Candidates(Uri document,string html,Uri favicon)
    {
        Uri? basis = null;
        var links = new List<Dictionary<string,string>>();
        foreach (var (name,attrs) in Tags(html))
        {
            if (name=="base") basis ??= Resolve(document,attrs.GetValueOrDefault("href"));
            else links.Add(attrs);
        }

        var items = new List<Candidate>();
        var faviconKey = Key(favicon);
        var fallback = new Uri(document,"/apple-touch-icon.png");
        var fallbackKey = Key(fallback);
        bool declared = false;
        foreach (var link in links)
        {
            var rel = Words(link.GetValueOrDefault("rel"));
            if (rel.Any(r=>r is "mask-icon" or "manifest" or "stylesheet")) continue;
            bool apple = rel.Any(r=>r is "apple-touch-icon" or "apple-touch-icon-precomposed");
            if (!apple && !rel.Contains("icon")) continue;
            var uri = Resolve(basis ?? document,link.GetValueOrDefault("href"));
            if (uri==null) continue;
            var key = Key(uri);
            if (key==faviconKey) continue;
            bool isFallback = key==fallbackKey;
            if (isFallback) declared = true;
            var type = link.GetValueOrDefault("type")?.Split(';',2)[0].Trim();
            if (string.Equals(type,"image/svg+xml",StringComparison.OrdinalIgnoreCase) ||
                Uri.UnescapeDataString(uri.AbsolutePath).EndsWith(".svg",StringComparison.OrdinalIgnoreCase)) continue;
            if (Rank(uri,apple || isFallback,link.GetValueOrDefault("sizes")) is { } candidate) items.Add(candidate);
        }
        if (!declared) items.Add(new(fallback,1,0,true));
        // Rank before deduplication so a later, more precise declaration can win.
        return items.OrderBy(c=>c.Rank).ThenByDescending(c=>c.Area)
            .ThenByDescending(c=>c.Apple).ThenBy(c=>c.Ico).DistinctBy(c=>Key(c.Uri));
    }

    static Uri? Resolve(Uri basis,string? href)
    {
        href = href?.Trim();
        if (string.IsNullOrEmpty(href) || href[0]=='#' || !Uri.TryCreate(basis,href,out var uri) ||
            basis.Scheme=="https" && uri.Scheme!="https") return null;
        try
        {
            if (!SiteIconDownload.Allowed(uri)) return null;
            return uri.Fragment.Length==0 ? uri : new Uri(uri.GetLeftPart(UriPartial.Query));
        }
        catch (UriFormatException) { return null; }
    }

    static string[] Words(string? value) =>
        value?.ToLowerInvariant().Split((char[]?)null,StringSplitOptions.RemoveEmptyEntries) ?? [];

    static Candidate? Rank(Uri uri,bool apple,string? sizes)
    {
        int large = 0, small = 0;
        bool oversized = false;
        foreach (var size in Words(sizes))
        {
            int x = size.IndexOf('x');
            if (x<=0 || !Dimension(size.AsSpan(0,x),out int w) || !Dimension(size.AsSpan(x+1),out int h)) continue;
            if (Math.Max(w,h)>SiteIconPng.MaxPngSide) oversized = true;
            else if (Math.Min(w,h)>=64) large = Math.Max(large,w*h);
            else small = Math.Max(small,w*h);
        }
        if (large>0) return new(uri,0,large,apple);
        if (small>0) return new(uri,3,small,apple);
        return oversized ? null : new(uri,apple ? 1 : 2,0,apple);
    }

    static bool Dimension(ReadOnlySpan<char> text,out int value) =>
        int.TryParse(text,NumberStyles.None,CultureInfo.InvariantCulture,out value) && value>0;

    static IEnumerable<(string,Dictionary<string,string>)> Tags(string html)
    {
        int i = 0;
        while ((i=html.IndexOf('<',i))>=0)
        {
            if (html.AsSpan(i).StartsWith("<!--"))
            {
                int end = html.IndexOf("-->",i+4,StringComparison.Ordinal);
                if (end<0) yield break;
                i = end+3;
                continue;
            }
            int start = ++i;
            if (i<html.Length && html[i]=='/') i++;
            while (i<html.Length && !char.IsWhiteSpace(html[i]) && html[i] is not ('>' or '/')) i++;
            var name = html[start..i].ToLowerInvariant();
            if (name is "/head" or "body") yield break;
            var attrs = name is "link" or "base" ? new Dictionary<string,string>() : null;
            if (!Attributes(html,ref i,attrs)) yield break;
            if (attrs!=null) yield return (name,attrs);
            if (name is "script" or "style" or "title")
            {
                var close = "</"+name;
                do
                {
                    int end = html.IndexOf(close,i,StringComparison.OrdinalIgnoreCase);
                    if (end<0) yield break;
                    i = end+close.Length;
                } while (i<html.Length && !char.IsWhiteSpace(html[i]) && html[i] is not ('>' or '/'));
                if (!Attributes(html,ref i,null)) yield break;
            }
        }
    }

    // Consume complete tags only. Quotes may contain '>' or text resembling another tag.
    static bool Attributes(string html,ref int i,Dictionary<string,string>? attrs)
    {
        while (i<html.Length)
        {
            if (html[i]=='>') { i++; return true; }
            if (char.IsWhiteSpace(html[i]) || html[i] is '/' or '=') { i++; continue; }
            int start = i;
            while (i<html.Length && !char.IsWhiteSpace(html[i]) && html[i] is not ('>' or '/' or '=')) i++;
            string? key = attrs==null ? null : html[start..i].ToLowerInvariant();
            while (i<html.Length && char.IsWhiteSpace(html[i])) i++;
            if (i==html.Length || html[i]!='=') continue;
            i++;
            while (i<html.Length && char.IsWhiteSpace(html[i])) i++;
            if (i==html.Length) return false;
            char quote = html[i] is '"' or '\'' ? html[i++] : '\0';
            start = i;
            if (quote!='\0')
            {
                i = html.IndexOf(quote,i);
                if (i<0) return false;
            }
            else while (i<html.Length && !char.IsWhiteSpace(html[i]) && html[i]!='>') i++;
            if (key is "href" or "rel" or "type" or "sizes")
                attrs!.TryAdd(key,WebUtility.HtmlDecode(html[start..i]));
            if (quote!='\0') i++;
        }
        return false;
    }
}

static class SiteIconProxy
{
    public static Uri? Current(Uri uri) => Resolve(uri,Environment.GetEnvironmentVariable,WindowsProxy);

    internal static Uri? Resolve(Uri uri,Func<string,string?> environment,Func<Uri,Uri?> system)
    {
        string? Read(string key)
        {
            var value = environment(key.ToLowerInvariant()) ?? environment(key);
            return string.IsNullOrWhiteSpace(value) ? null : value.Trim();
        }
        if (Bypassed(uri,Read("NO_PROXY"),true)) return null;
        var http = Read("HTTP_PROXY");
        var https = Read("HTTPS_PROXY");
        var selected = (uri.Scheme=="https" ? https : http) ?? Read("ALL_PROXY");
        if (selected!=null) return Parse(selected);
        return http==null && https==null ? system(uri) : null;
    }

    static Uri Parse(string value,string scheme="http")
    {
        var endpoint = value.Contains("://") ? value : scheme+"://"+value;
        if (!Uri.TryCreate(endpoint,UriKind.Absolute,out var proxy)) throw new InvalidDataException();
        return proxy;
    }

    static bool Bypassed(Uri uri,string? list,bool environment)
    {
        if (string.IsNullOrWhiteSpace(list)) return false;
        var host = uri.IdnHost;
        foreach (var item in list.Split([';',',',' ','\t'],StringSplitOptions.RemoveEmptyEntries))
        {
            var rule = item;
            if (rule.Equals("<local>",StringComparison.OrdinalIgnoreCase))
            {
                if (!host.Contains('.')) return true;
                continue;
            }
            int colon = rule.LastIndexOf(':');
            if (colon>=0)
            {
                if (rule[(colon+1)..]!="*" && (!int.TryParse(rule.AsSpan(colon+1),out int port) || port!=uri.Port))
                    continue;
                rule = rule[..colon];
            }
            if (environment)
            {
                rule = rule.TrimStart('.');
                if (host.EndsWith("."+rule,StringComparison.OrdinalIgnoreCase)) return true;
            }
            if (FileSystemName.MatchesSimpleExpression(rule,host,ignoreCase:true)) return true;
        }
        return false;
    }

    internal static Uri? Manual(Uri uri,string? servers,string? bypass)
    {
        if (string.IsNullOrWhiteSpace(servers) || Bypassed(uri,bypass,false)) return null;
        string? socks = null;
        foreach (var entry in servers.Split([';',' ','\t'],StringSplitOptions.RemoveEmptyEntries))
        {
            var pair = entry.Split('=',2);
            if (pair.Length==1) return Parse(entry);
            var key = pair[0].ToLowerInvariant();
            if (key==uri.Scheme) return Parse(pair[1]);
            if (key=="socks") socks = pair[1];
            else if (key is not ("http" or "https" or "ftp" or "gopher")) return Parse(entry);
        }
        return socks==null ? null : Parse(socks,"socks4");
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProxyConfig
    {
        public int AutoDetect;
        public IntPtr AutoConfigUrl,Proxy,ProxyBypass;
    }

    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("winhttp.dll",ExactSpelling=true,SetLastError=true)]
    static extern bool WinHttpGetIEProxyConfigForCurrentUser(out ProxyConfig config);

    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("kernel32.dll",ExactSpelling=true)]
    static extern IntPtr GlobalFree(IntPtr memory);

    static Uri? WindowsProxy(Uri uri)
    {
        if (!OperatingSystem.IsWindows()) return null;
        if (!WinHttpGetIEProxyConfigForCurrentUser(out var config))
        {
            if (Marshal.GetLastPInvokeError()==2) return null; // No settings for this user.
            throw new IOException();
        }
        try
        {
            // Only PAC delegates to the runtime. Manual settings must reflect tray-time changes.
            if (config.AutoConfigUrl!=IntPtr.Zero)
            {
                var selected = HttpClient.DefaultProxy.GetProxy(uri);
                return selected==uri ? null : selected;
            }
            return Manual(uri,Marshal.PtrToStringUni(config.Proxy),Marshal.PtrToStringUni(config.ProxyBypass));
        }
        finally
        {
            if (config.Proxy!=IntPtr.Zero) GlobalFree(config.Proxy);
            if (config.ProxyBypass!=IntPtr.Zero) GlobalFree(config.ProxyBypass);
            if (config.AutoConfigUrl!=IntPtr.Zero) GlobalFree(config.AutoConfigUrl);
        }
    }
}
