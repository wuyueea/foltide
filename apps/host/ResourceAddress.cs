using System.Text.RegularExpressions;

static class ResourceAddress
{
    // Preserve historical keys. Only compare UTF-8 bytes in the suffix, never
    // unescape ASCII separators or reinterpret a host through IDNA.
    static readonly Regex Utf8 = new(@"[^\x00-\x7f]+|%[89a-fA-F][0-9a-fA-F]");
    public static int PathStart(string key)
    {
        var scheme = key.IndexOf("://",StringComparison.Ordinal);
        return scheme < 0 ? -1 : key.IndexOf('/',scheme+3);
    }
    public static string ComparisonKey(string key)
    {
        var start = PathStart(key);
        if (start < 0) return key;
        return Utf8.Replace(key,m=>m.Value[0]=='%' ? m.Value.ToUpperInvariant() : Uri.EscapeDataString(m.Value),-1,start);
    }

    public static (string Key, string Title)? Parse(string url)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https") ||
            !url.StartsWith(uri.Scheme + "://", StringComparison.OrdinalIgnoreCase) ||
            uri.UserInfo.Length > 0 || url.Any(c => char.IsWhiteSpace(c) || char.IsControl(c) || c is '\\' or '\uFEFF'))
            return null;
        // Never rebuild the path, query or fragment from a normalizing URI parser.
        var end = url.IndexOfAny(['/', '?', '#'], uri.Scheme.Length + 3);
        var authority = url[(uri.Scheme.Length + 3)..(end < 0 ? url.Length : end)];
        if (authority.Contains('@') || authority.Contains('%') || authority.Length == 0) return null;
        // Browser URL parsing treats a numeric final label as an IPv4 candidate.
        if (uri.HostNameType == UriHostNameType.Dns)
        {
            string ascii;
            try { ascii = uri.IdnHost; }
            catch (UriFormatException) { return null; }
            var last = ascii.TrimEnd('.').Split('.')[^1];
            if (last.All(char.IsAsciiDigit) ||
                (last.StartsWith("0x",StringComparison.OrdinalIgnoreCase) && last[2..].All(char.IsAsciiHexDigit)))
                return null;
        }
        var suffix = end < 0 ? "/" : url[end..];
        if (suffix[0] != '/') suffix = "/" + suffix;
        return (uri.GetLeftPart(UriPartial.Authority) + suffix, uri.Host + suffix);
    }
}
