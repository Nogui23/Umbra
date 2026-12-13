using System.Net;
using System.Reflection;
using System.Text.Json;

namespace Umbra.Core;

/// <summary>
/// Asks GitHub which is the latest published version of Umbra and, when the user accepts, downloads its installer
/// (only from the releases of the repository, checked against the size and SHA-256 that GitHub gives).
/// </summary>
public static partial class Updates
{
    /// <summary>Latest release of the repository. Only the developer self-test points it somewhere else.</summary>
    public static string LatestReleaseApi { get; set; } = "https://api.github.com/repos/Nogui23/Umbra/releases/latest";

    /// <summary>Only files of the releases of this repository are ever downloaded.</summary>
    const string DownloadPrefix = "https://github.com/Nogui23/Umbra/releases/download/";

    /// <summary>Setup: the installer attached to the release (Umbra-Setup-x.y.z.exe), when there is one.</summary>
    public sealed record Release(Version Version, string Tag, string Url, string Notes, Installer? Setup = null);

    public sealed record Installer(string Name, string Url, long Size, string Sha256);

    /// <summary>The version of this copy of the app (major.minor.patch).</summary>
    public static Version Current { get; } = Normalize(Assembly.GetEntryAssembly()?.GetName().Version ?? new Version(0, 0, 0));

    static Version Normalize(Version v) => new(Math.Max(0, v.Major), Math.Max(0, v.Minor), Math.Max(0, v.Build));

    /// <summary>«v1.2.0», «1.2», «Umbra 1.2.0-beta» → 1.2.0; null when there is no number.</summary>
    public static Version? Parse(string? tag)
    {
        if (string.IsNullOrWhiteSpace(tag)) return null;
        var start = tag.IndexOfAny("0123456789".ToCharArray());
        if (start < 0) return null;
        var end = start;
        while (end < tag.Length && (char.IsAsciiDigit(tag[end]) || tag[end] == '.')) end++;
        var text = tag[start..end].Trim('.');
        if (!text.Contains('.')) text += ".0";
        return Version.TryParse(text, out var v) ? Normalize(v) : null;
    }

    /// <summary>The latest published version, or null when none is published yet.</summary>
    public static async Task<Release?> LatestAsync(CancellationToken ct)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, LatestReleaseApi);
        // GitHub asks every client for a name; only the app's, nothing about the user.
        request.Headers.TryAddWithoutValidation("User-Agent", "Umbra/" + Current.ToString(3));
        request.Headers.TryAddWithoutValidation("Accept", "application/vnd.github+json");
        using var cts = CancellationTokenSource.CreateLinkedTokenSource(ct);
        cts.CancelAfter(TimeSpan.FromSeconds(15));
        using var response = await Http.Client.SendAsync(request, cts.Token);
        if (response.StatusCode == HttpStatusCode.NotFound) return null;
        if (!response.IsSuccessStatusCode)
            throw new SourceException(L.T("El servidor respondió con un error {0} ({1}).", (int)response.StatusCode, response.ReasonPhrase));
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(cts.Token), Json.DocOptions);
        var root = doc.RootElement;
        if (root.Bool("draft") || root.Bool("prerelease")) return null;
        var tag = root.Str("tag_name");
        var version = Parse(tag) ?? Parse(root.Str("name"));
        if (version is null) return null;
        var url = root.Str("html_url");
        // Only a page of GitHub is ever opened.
        if (!url.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase)) url = "https://github.com/Nogui23/Umbra/releases";
        return new Release(version, tag, url, root.Str("body"), SetupOf(root));
    }

    static Installer? SetupOf(JsonElement release)
    {
        if (!release.TryGetProperty("assets", out var assets) || assets.ValueKind != JsonValueKind.Array) return null;
        foreach (var asset in assets.EnumerateArray())
        {
            var name = asset.Str("name");
            var url = asset.Str("browser_download_url");
            if (!SetupNameRegex().IsMatch(name) || !url.StartsWith(DownloadPrefix, StringComparison.OrdinalIgnoreCase)) continue;
            var size = asset.TryGetProperty("size", out var s) && s.TryGetInt64(out var n) ? n : 0;
            // GitHub gives "sha256:<hex>" for the files attached to a release.
            var digest = asset.Str("digest");
            var sha = digest.StartsWith("sha256:", StringComparison.OrdinalIgnoreCase) ? digest[7..].ToLowerInvariant() : "";
            return new Installer(name, url, size, sha);
        }
        return null;
    }

    [System.Text.RegularExpressions.GeneratedRegex(@"^Umbra-Setup-[0-9][0-9.]*\.exe$", System.Text.RegularExpressions.RegexOptions.IgnoreCase)]
    private static partial System.Text.RegularExpressions.Regex SetupNameRegex();

    /// <summary>
    /// Downloads the installer to a temporary folder and returns its path. It is thrown away when its size or
    /// SHA-256 do not match what GitHub says. progress: 0 to 1.
    /// </summary>
    public static async Task<string> DownloadSetupAsync(Installer setup, IProgress<double>? progress, CancellationToken ct)
    {
        var dir = Path.Combine(Path.GetTempPath(), "Umbra-update");
        Directory.CreateDirectory(dir);
        foreach (var old in Directory.EnumerateFiles(dir, "*.exe")) { try { File.Delete(old); } catch (IOException) { } }
        var path = Path.Combine(dir, Path.GetFileName(setup.Name));

        using var request = new HttpRequestMessage(HttpMethod.Get, setup.Url);
        request.Headers.TryAddWithoutValidation("User-Agent", "Umbra/" + Current.ToString(3));
        using var response = await Http.Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, ct);
        if (!response.IsSuccessStatusCode)
            throw new SourceException(L.T("El servidor respondió con un error {0} ({1}).", (int)response.StatusCode, response.ReasonPhrase));
        var total = response.Content.Headers.ContentLength ?? setup.Size;
        using var hash = System.Security.Cryptography.IncrementalHash.CreateHash(System.Security.Cryptography.HashAlgorithmName.SHA256);
        long got = 0;
        try
        {
            await using (var input = await response.Content.ReadAsStreamAsync(ct))
            await using (var output = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None))
            {
                var buffer = new byte[81920];
                int read;
                while ((read = await input.ReadAsync(buffer, ct)) > 0)
                {
                    await output.WriteAsync(buffer.AsMemory(0, read), ct);
                    hash.AppendData(buffer, 0, read);
                    got += read;
                    if (total > 0) progress?.Report(Math.Min(1, (double)got / total));
                }
            }
            var sha = Convert.ToHexString(hash.GetHashAndReset()).ToLowerInvariant();
            if ((setup.Size > 0 && got != setup.Size) || (setup.Sha256.Length > 0 && sha != setup.Sha256))
                throw new SourceException(L.T("La actualización se ha descargado mal. Inténtalo otra vez."));
            return path;
        }
        catch
        {
            try { File.Delete(path); } catch (IOException) { }
            throw;
        }
    }
}
