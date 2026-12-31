using System.Text.Json;
using System.Text.Json.Serialization;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record PreferencesQuery();

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
record Preferences(string Theme, string Accent, string Density, string HomeCollectionsSide, string StartView,
    string? RecycleRetention = null, string? TrayClick = null, bool? QuickClipboard = null,
    string? QuickHotkey = null, bool? LaunchAtLogin = null, int? ServicePort = null,
    string? SiteIconProxy = null, string? Language = null, int? DefaultsVersion = null)
{
    public static readonly Preferences Defaults = new("system", "pine", "standard", "right", "library");
    public static readonly Preferences NewLibraryDefaults = Defaults with {SiteIconProxy="direct", DefaultsVersion=2};
    public const int LegacyDefaultPort = 42731;
    public const int CurrentDefaultPort = 12345;

    public int EffectiveDefaultPort() => DefaultsVersion == 2 ? CurrentDefaultPort : LegacyDefaultPort;
    public int EffectiveServicePort() => ServicePort ?? EffectiveDefaultPort();
    public string EffectiveSiteIconProxy() => SiteIconProxy ?? (DefaultsVersion == 2 ? "direct" : "system");

    public static bool BrowserPort(int port) => port is >= 1024 and <= 65535 and not
        (1719 or 1720 or 1723 or 2049 or 3659 or 4045 or 4190 or 5060 or 5061 or 6000 or 6566 or
         6665 or 6666 or 6667 or 6668 or 6669 or 6679 or 6697 or 10080);

    public bool Valid() => Theme is "system" or "light" or "dark" &&
        Accent is "pine" or "indigo" && Density is "standard" or "compact" &&
        HomeCollectionsSide is "right" or "left" && StartView is "library" or "home" &&
        TrayClick is null or "library" or "home" &&
        SiteIconProxy is null or "system" or "direct" &&
        Language is null or "system" or "zh-CN" or "en" &&
        DefaultsVersion is null or 2 &&
        (ServicePort is null || BrowserPort(ServicePort.Value)) &&
        QuickHotkey is null or "" or "Alt+Shift+F" or "Ctrl+Alt+F" or "Ctrl+Shift+Y" &&
        (RecycleRetention is null or "forever" || int.TryParse(RecycleRetention, out var days) &&
            days is >= 1 and <= 3650 && days.ToString() == RecycleRetention);
}

sealed partial class Library
{
    string PreferencesPath => Path.Combine(Path.GetDirectoryName(instance.Name)!, "preferences.json");
    static readonly JsonSerializerOptions PreferencesJson = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        AllowDuplicateProperties = false
    };

    // A missing file keeps legacy defaults. An existing file that cannot be verified
    // cannot authorize destructive actions using fallback defaults.
    Preferences VerifiedPreferences()
    {
        FileAttributes attributes;
        try { attributes = File.GetAttributes(PreferencesPath); }
        catch (FileNotFoundException) { return Preferences.Defaults; }
        if ((attributes & (FileAttributes.ReparsePoint | FileAttributes.Directory))!=0)
            throw new InvalidDataException();
        using var input = File.OpenRead(PreferencesPath);
        if (input.Length>64*1024) throw new InvalidDataException();
        using var document = JsonDocument.Parse(input);
        var body = document.RootElement;
        // Legacy files omit the retention field. An explicit null must not
        // silently authorize the default policy. Keep unrelated legacy nulls.
        if (body.ValueKind!=JsonValueKind.Object ||
            body.TryGetProperty("recycleRetention",out var retention) && retention.ValueKind==JsonValueKind.Null)
            throw new InvalidDataException();
        var value = body.Deserialize<Preferences>(PreferencesJson);
        return value?.Valid()==true ? value : throw new InvalidDataException();
    }

    public Preferences ReadPreferences()
    {
        lock (gate)
        {
            try { return VerifiedPreferences(); }
            catch (Exception e) when (e is JsonException or IOException or UnauthorizedAccessException or InvalidDataException)
            {
                return Preferences.Defaults;
            }
        }
    }

    static Preferences? ParsePreferences(JsonElement body)
    {
        var value = body.Deserialize<Preferences>(PreferencesJson);
        if (value?.Valid() != true || body.EnumerateObject().Any(p=>p.Value.ValueKind==JsonValueKind.Null &&
            !p.NameEquals("servicePort") && !p.NameEquals("siteIconProxy") && !p.NameEquals("language") &&
            !p.NameEquals("defaultsVersion")))
            return null;
        return value;
    }

    public IResult SavePreferences(JsonElement body)
    {
        // Use the same case-sensitive contract for disk and HTTP without changing other APIs.
        Preferences? value;
        try { value = ParsePreferences(body); }
        catch (JsonException) { return Results.BadRequest(); }
        if (value == null) return Results.BadRequest();

        lock (gate)
        {
            var prior = ReadPreferences();
            value = value with {
                DefaultsVersion=prior.DefaultsVersion,
                Language=body.TryGetProperty("language",out _) ? value.Language : prior.Language,
                ServicePort=body.TryGetProperty("servicePort",out _) ? value.ServicePort : prior.ServicePort,
                SiteIconProxy=body.TryGetProperty("siteIconProxy",out _) ? value.SiteIconProxy : prior.SiteIconProxy,
                RecycleRetention=value.RecycleRetention ?? prior.RecycleRetention,
                TrayClick=value.TrayClick ?? prior.TrayClick, QuickClipboard=value.QuickClipboard ?? prior.QuickClipboard,
                QuickHotkey=value.QuickHotkey ?? prior.QuickHotkey, LaunchAtLogin=value.LaunchAtLogin ?? prior.LaunchAtLogin
            };
            try
            {
                WritePreferences(value);
                return Results.Ok(value);
            }
            catch (Exception e) when (e is IOException or UnauthorizedAccessException)
            {
                return Results.StatusCode(503);
            }
        }
    }

    public Action? PreferencesChanged { get; set; }

    void WritePreferences(Preferences value, bool overwrite = true)
    {
        var temporary = PreferencesPath + "." + Guid.NewGuid().ToString("N") + ".tmp";
        try
        {
            using (var output = File.Open(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                JsonSerializer.Serialize(output, value, PreferencesJson);
                output.Flush(true);
            }
            File.Move(temporary, PreferencesPath, overwrite);
            PreferencesChanged?.Invoke();
        }
        finally { RemoveTemporary(temporary); }
    }
}
