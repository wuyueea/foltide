using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

static class McpStdio
{
    public static async Task<int> RunAsync()
    {
        var url = Environment.GetEnvironmentVariable("FOLTIDE_MCP_URL") ?? "";
        var token = Environment.GetEnvironmentVariable("FOLTIDE_MCP_TOKEN");
        // Validate the original string before Uri can normalize a different target.
        var match = Regex.Match(url,@"\Ahttp://127\.0\.0\.1:([1-9][0-9]{0,4})/mcp\z");
        if (!match.Success || !ushort.TryParse(match.Groups[1].Value,out _) ||
            token is not {Length:64} || !token.All(char.IsAsciiHexDigit)) return 1;

        using var client = new HttpClient(new HttpClientHandler {
            UseProxy=false, AllowAutoRedirect=false, UseCookies=false
        }) { Timeout=TimeSpan.FromSeconds(30) };
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer",token);
        client.DefaultRequestHeaders.Accept.ParseAdd("application/json, text/event-stream");
        try
        {
            Console.InputEncoding = Console.OutputEncoding = new UTF8Encoding(false,true);
            while (await Console.In.ReadLineAsync() is { } line)
            {
                var reply = await Forward(client,url,line);
                if (reply == null) continue;
                await Console.Out.WriteLineAsync(reply);
                await Console.Out.FlushAsync();
            }
            return 0;
        }
        catch (Exception e) when (e is IOException or DecoderFallbackException) { return 1; }
    }

    static async Task<string?> Forward(HttpClient client,string url,string line)
    {
        try
        {
            using var body = new StringContent(line,Encoding.UTF8,"application/json");
            using var response = await client.PostAsync(url,body);
            if (response.StatusCode == HttpStatusCode.Accepted) return null;
            if (response.StatusCode == HttpStatusCode.OK)
            {
                using var document = JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync());
                var reply = document.RootElement;
                if (reply.ValueKind == JsonValueKind.Object &&
                    reply.TryGetProperty("jsonrpc",out var version) && version.ValueKind == JsonValueKind.String &&
                    version.ValueEquals("2.0") &&
                    reply.TryGetProperty("id",out _) &&
                    (reply.TryGetProperty("result",out _) ^ reply.TryGetProperty("error",out _)))
                    return JsonSerializer.Serialize(reply);
            }
        }
        catch (Exception e) when (e is HttpRequestException or OperationCanceledException or IOException
            or JsonException or InvalidOperationException) { }

        // Never echo HTTP error bodies, request parameters or exception details.
        try
        {
            using var request = JsonDocument.Parse(line);
            var root = request.RootElement;
            if (root.ValueKind == JsonValueKind.Object && root.TryGetProperty("id",out var id) &&
                id.ValueKind is JsonValueKind.Number or JsonValueKind.String or JsonValueKind.Null)
                return JsonSerializer.Serialize(new {jsonrpc="2.0",id,
                    error=new {code=-32000,message="Foltide MCP request failed"}});
        }
        catch (Exception e) when (e is JsonException or InvalidOperationException) { }
        return null;
    }
}
