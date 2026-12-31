using System.Net;
using System.Reflection;
using System.Text.RegularExpressions;

namespace Umbra.Core.Tests;

/// <summary>
/// Every text that Umbra for Windows shows through L.T (code) or {local:T '…'} (XAML) has its English version, and
/// the English keeps the {0}-style placeholders of the Spanish. A missing one would appear in Spanish in English.
/// </summary>
public partial class TranslationTests
{
    static readonly Dictionary<string, string> English =
        (Dictionary<string, string>)typeof(L).GetField("English", BindingFlags.NonPublic | BindingFlags.Static)!.GetValue(null)!;

    // A whole literal: L.T("…") or L.T("…", args). «L.T("{0} · 1 " + noun)» is put together at run time: not checked.
    [GeneratedRegex(@"\bL\.T\(\s*""((?:[^""\\]|\\.)*)""\s*[,)]")]
    private static partial Regex CodeText();

    [GeneratedRegex(@"\{local:T '([^']*)'\}")]
    private static partial Regex XamlText();

    [GeneratedRegex(@"\{(\d+)(?::[^}]*)?\}")]
    private static partial Regex Placeholder();

    static IEnumerable<string> SourceFiles(string pattern) =>
        Directory.EnumerateFiles(Repo.PathOf("src"), pattern, SearchOption.AllDirectories)
            .Where(f => !f.Contains($"{Path.DirectorySeparatorChar}bin{Path.DirectorySeparatorChar}")
                     && !f.Contains($"{Path.DirectorySeparatorChar}obj{Path.DirectorySeparatorChar}"));

    static string Unescape(string csharpLiteral) => Regex.Unescape(csharpLiteral);

    public static IEnumerable<object[]> UsedTexts()
    {
        var used = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var file in SourceFiles("*.cs"))
        {
            if (Path.GetFileName(file) == "L.cs") continue;
            foreach (Match m in CodeText().Matches(File.ReadAllText(file))) used.Add(Unescape(m.Groups[1].Value));
        }
        foreach (var file in SourceFiles("*.xaml"))
        {
            foreach (Match m in XamlText().Matches(File.ReadAllText(file))) used.Add(WebUtility.HtmlDecode(m.Groups[1].Value));
        }
        return used.Select(t => new object[] { t });
    }

    [Fact]
    public void TextsAreFound() => Assert.True(UsedTexts().Count() > 100, "No se han encontrado los textos de la interfaz.");

    [Theory, MemberData(nameof(UsedTexts))]
    public void EveryTextHasItsEnglish(string spanish) =>
        Assert.True(English.ContainsKey(spanish), $"Falta la traducción al inglés en src/Umbra.Core/L.cs: «{spanish}»");

    [Fact]
    public void EnglishKeepsThePlaceholders()
    {
        static string Marks(string s) => string.Join(",", Placeholder().Matches(s).Select(m => m.Groups[1].Value).Distinct().Order());
        var wrong = English.Where(kv => Marks(kv.Key) != Marks(kv.Value)).Select(kv => $"«{kv.Key}» → «{kv.Value}»").ToList();
        Assert.True(wrong.Count == 0, "Traducciones con huecos {n} distintos:\n" + string.Join("\n", wrong));
    }

    [Fact]
    public void NoEnglishIsEmpty() =>
        Assert.DoesNotContain(English, kv => string.IsNullOrWhiteSpace(kv.Value));

    [Fact]
    public void SwitchingLanguageTranslates()
    {
        try
        {
            L.Set(L.EnglishCode);
            Assert.Equal("Settings", L.T("Ajustes"));
            Assert.Equal("Un texto sin traducir", L.T("Un texto sin traducir"));
            L.Set(L.Spanish);
            Assert.Equal("Ajustes", L.T("Ajustes"));
        }
        finally
        {
            L.Set(L.Spanish);
        }
    }
}
