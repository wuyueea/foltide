using System.Globalization;
using System.Runtime.InteropServices;
using System.Text;

sealed partial class Library
{
    // Node 26 / Unicode 17 vs .NET 10 on Windows 11 (ICU and NLS).
    // Only the differing single-codepoint mappings are supplied here.
    // Recheck both forms on runtime upgrades, including old v3 database keys.
    static readonly Dictionary<int,string> Compatibility = CompatibilityMappings();
    static readonly Dictionary<int,Rune> Lower = LowerMappings();

    static Dictionary<int,string> CompatibilityMappings()
    {
        var map = new Dictionary<int,string> { [0x32FF]="令和", [0xAB69]="ʍ", [0x1F16C]="MR" };
        void Add(int from,string chars)
        {
            foreach (var c in chars.EnumerateRunes()) map.Add(from++,c.ToString());
        }
        Add(0xA7F1,"SCFQ");
        Add(0x10781,"ːˑæʙɓ");
        Add(0x10787,"ʣꭦʥʤɖɗᶑɘɞʩɤɢɠʛħʜɧʄʪʫɬ𝼄ꞎɮ𝼅ʎ𝼆øɶɷqɺ𝼈ɽɾʀʨʦꭧʧʈⱱ");
        Add(0x107B2,"ʏʡʢʘǀǁǂ𝼊𝼞");
        Add(0x1CCD6,"ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789");
        Add(0x1E030,"абвгдежзиклмопрстуфхцчшыэюꚉәіјөүӏабвгдежзиклопсуфхцчшъыґіѕџҫꙑұ");
        Add(0x1FBF0,"0123456789");
        return map;
    }

    static Dictionary<int,Rune> LowerMappings()
    {
        var map = new Dictionary<int,Rune>();
        void Range(int first,int last,int lower)
        {
            for (var n=first; n<=last; n++) map.Add(n,new Rune(lower++));
        }
        const string upper = "ǅǈǋǲͿϴԤԦԨԪԬԮჇჍᲉẞΩⰯⱰⳫⳭⳲꙠꚘꚚꞍꞐꞒꞖꞘꞚꞜꞞꞠꞢꞤꞦꞨꞶꞸꞺꞼꞾꟀꟂꟉ꟎Ꟑ꟒꟔ꟖꟘꟚꟜꟵ" +
            "KÅⱾⱿꞪꞫꞬꞭꞮꞰꞱꞲꞳꞴꟄꟅꟆꟇꟋꟌ";
        const string lower = "ǆǉǌǳϳθԥԧԩԫԭԯⴧⴭᲊßωⱟɒⳬⳮⳳꙡꚙꚛɥꞑꞓꞗꞙꞛꞝꞟꞡꞣꞥꞧꞩꞷꞹꞻꞽꞿꟁꟃꟊ꟏ꟑꟓꟕꟗꟙꟛƛꟶ" +
            "kåȿɀɦɜɡɬɪʞʇʝꭓꞵꞔʂᶎꟈɤꟍ";
        for (int i=0; i<upper.Length; i++) map.Add(upper[i],new Rune(lower[i]));
        Range(0x13A0,0x13EF,0xAB70);
        Range(0x13F0,0x13F5,0x13F8);
        Range(0x1C90,0x1CBA,0x10D0);
        Range(0x1CBD,0x1CBF,0x10FD);
        Range(0x104B0,0x104D3,0x104D8);
        Range(0x10570,0x1057A,0x10597);
        Range(0x1057C,0x1058A,0x105A3);
        Range(0x1058C,0x10592,0x105B3);
        Range(0x10594,0x10595,0x105BB);
        Range(0x10C80,0x10CB2,0x10CC0);
        Range(0x10D50,0x10D65,0x10D70);
        Range(0x118A0,0x118BF,0x118C0);
        Range(0x16E40,0x16E5F,0x16E60);
        Range(0x16EA0,0x16EB8,0x16EBB);
        Range(0x1E900,0x1E921,0x1E922);
        return map;
    }

    // New names always use Current. During v3 replay accept a pair that could
    // be distinct under a legacy engine. Never rewrite or coalesce those rows.
    // The first tag build already had the extended lowercase map but
    // classified the neighbors of Sigma using the older runtime categories.
    enum Spelling { Current, OldIcu, OldNls, FirstTagsIcu, FirstTagsNls }

    static bool SameName(string left,string right,bool historical = false) =>
        NameKey(left) == NameKey(right) && (!historical ||
            (NameKey(left,Spelling.OldIcu) == NameKey(right,Spelling.OldIcu) &&
             NameKey(left,Spelling.OldNls) == NameKey(right,Spelling.OldNls) &&
             NameKey(left,Spelling.FirstTagsIcu) == NameKey(right,Spelling.FirstTagsIcu) &&
             NameKey(left,Spelling.FirstTagsNls) == NameKey(right,Spelling.FirstTagsNls)));

    static bool ValidStoredKey(string name,string key) =>
        key == NameKey(name) || key == NameKey(name,Spelling.OldIcu) || key == NameKey(name,Spelling.OldNls) ||
        key == NameKey(name,Spelling.FirstTagsIcu) || key == NameKey(name,Spelling.FirstTagsNls);

    // A name key is persisted. Use Windows ICU explicitly even if the process
    // runs under NLS. Combining marks can reorder differently between engines.
    // Keep the original NLS normalization path for historical keys only.
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("icu.dll", ExactSpelling=true)]
    static extern IntPtr unorm2_getNFKCInstance(ref int status);

    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("icu.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int unorm2_normalize(IntPtr form,string text,int length,[Out] char[] result,int capacity,ref int status);

    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    [DllImport("Normaliz.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    static extern int NormalizeString(int form,string text,int length,[Out] char[] result,int capacity);

    static string NormalizeSegment(string text,Spelling mode)
    {
        // Names contain at most 40 scalars. Allow compatibility expansions.
        var result = new char[1024];
        int size;
        if (mode is Spelling.OldNls or Spelling.FirstTagsNls)
        {
            const int normalizationKC = 5;
            size = NormalizeString(normalizationKC,text,text.Length,result,result.Length);
        }
        else
        {
            int status = 0;
            var form = unorm2_getNFKCInstance(ref status);
            if (status > 0 || form == IntPtr.Zero) throw new InvalidDataException();
            size = unorm2_normalize(form,text,text.Length,result,result.Length,ref status);
            if (status > 0) throw new InvalidDataException();
        }
        if (size <= 0 || size > result.Length) throw new InvalidDataException();
        return new string(result,0,size);
    }

    static string NormalizeName(string name,Spelling mode)
    {
        var result = new StringBuilder();
        var segment = new StringBuilder();
        void Flush()
        {
            if (segment.Length == 0) return;
            result.Append(NormalizeSegment(segment.ToString(),mode));
            segment.Clear();
        }
        foreach (var rune in name.EnumerateRunes())
        {
            Compatibility.TryGetValue(rune.Value,out var mapping);
            var noncharacter = rune.Value is >= 0xFDD0 and <= 0xFDEF || (rune.Value & 0xFFFF) >= 0xFFFE;
            if (noncharacter || mapping != null && (mode == Spelling.OldNls ||
                    mode == Spelling.OldIcu && rune.Value is 0xA7F1 or >= 0x1CCD6 and <= 0x1CCF9))
            {
                // Noncharacters can throw on NLS. Like unassigned scalars in the
                // legacy engine, they are inert normalization boundaries.
                Flush();
                result.Append(rune.ToString());
            }
            else segment.Append(mapping ?? rune.ToString());
        }
        Flush();
        return result.ToString();
    }

    static Rune LowerName(Rune rune,Spelling mode)
    {
        if (!Lower.TryGetValue(rune.Value,out var lower)) return Rune.ToLowerInvariant(rune);
        if (mode == Spelling.OldNls || mode == Spelling.OldIcu && rune.Value is
            0x1C89 or 0xA7CB or 0xA7CC or 0xA7CE or 0xA7D2 or 0xA7D4 or 0xA7DA or 0xA7DC or
            >= 0x10D50 and <= 0x10D65 or >= 0x16EA0 and <= 0x16EB8) return rune;
        return lower;
    }

    static string NameKey(string name,Spelling mode = Spelling.Current)
    {
        // JavaScript uses full default lowercasing. Invariant simple casing
        // alone loses the dotted I expansion and contextual final sigma.
        var text = NormalizeName(name,mode).Trim(Edges.ToCharArray()).Replace("İ","i\u0307");

        var runes = text.EnumerateRunes().ToArray();
        bool CasedNeighbor(int at, int step)
        {
            for (var i = at+step; i >= 0 && i < runes.Length; i += step)
            {
                var value = runes[i].Value;
                // Unicode 17 Beria Erfe letters predate their classification in
                // this runtime. Preserve the earlier classification for replay.
                if (mode == Spelling.Current && value is >= 0x16EA0 and <= 0x16EB8 or >= 0x16EBB and <= 0x16ED3) return true;
                var category = Rune.GetUnicodeCategory(runes[i]);
                // Case_Ignorable and Cased exceptions remaining after NFKC.
                if (category is UnicodeCategory.NonSpacingMark or UnicodeCategory.EnclosingMark or
                    UnicodeCategory.Format or UnicodeCategory.ModifierLetter or UnicodeCategory.ModifierSymbol ||
                    value is 0x27 or 0x2E or 0x3A or 0xB7 or 0x55F or 0x5F4 or 0x2018 or 0x2019 or 0x2027) continue;
                return category is UnicodeCategory.UppercaseLetter or UnicodeCategory.LowercaseLetter or
                    UnicodeCategory.TitlecaseLetter || value is >= 0x1F150 and <= 0x1F169 or >= 0x1F170 and <= 0x1F189;
            }
            return false;
        }
        var key = new StringBuilder();
        for (var i = 0; i < runes.Length; i++)
            key.Append(runes[i].Value == 'Σ' && CasedNeighbor(i,-1) && !CasedNeighbor(i,1)
                ? "ς" : LowerName(runes[i],mode).ToString());
        return key.ToString();
    }
}
