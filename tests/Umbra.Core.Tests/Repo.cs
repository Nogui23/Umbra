using System.Text.Json;

namespace Umbra.Core.Tests;

/// <summary>Files of the repository the tests read: the shared cases and the sources scanned for texts.</summary>
static class Repo
{
    public static string Root { get; } = FindRoot();

    static string FindRoot()
    {
        for (var dir = new DirectoryInfo(AppContext.BaseDirectory); dir is not null; dir = dir.Parent)
        {
            if (File.Exists(Path.Combine(dir.FullName, "Umbra.sln"))) return dir.FullName;
        }
        throw new InvalidOperationException("No se encuentra la raíz del repositorio (Umbra.sln).");
    }

    public static string PathOf(params string[] parts) => Path.Combine([Root, .. parts]);

    static readonly Lazy<JsonDocument> Shared = new(() =>
        JsonDocument.Parse(File.ReadAllText(PathOf("tests", "fixtures", "shared-cases.json"))));

    /// <summary>A section of tests/fixtures/shared-cases.json (the same cases the Android tests use).</summary>
    public static JsonElement Cases(string name) => Shared.Value.RootElement.GetProperty(name);

    /// <summary>The cases of a list section as xUnit theory rows: (input, expected as JSON).</summary>
    public static IEnumerable<object[]> Rows(string name) =>
        Cases(name).EnumerateArray().Select(c => new object[] { c.GetProperty("in").GetString()!, c.GetProperty("out").GetRawText() });
}
