using System.Net;
using System.Net.Http.Headers;

namespace Umbra.Core.Tests;

/// <summary>
/// Umbra for Windows against a real Jellyfin (or Emby) server: JELLYFIN_URL, JELLYFIN_USER and JELLYFIN_PASSWORD.
/// Without them these tests are skipped. They only read: sign in, the library, a movie, a series, the first bytes of
/// a video and a poster; nothing is played or marked as watched. Messages never show the password or the token.
/// </summary>
[Collection("Jellyfin")]
public class JellyfinLiveTests
{
    static readonly string Url = Environment.GetEnvironmentVariable("JELLYFIN_URL") ?? "";
    static readonly string User = Environment.GetEnvironmentVariable("JELLYFIN_USER") ?? "";
    static readonly string Password = Environment.GetEnvironmentVariable("JELLYFIN_PASSWORD") ?? "";

    static void RequireServer() =>
        Skip.If(Url.Length == 0 || User.Length == 0, "Sin servidor Jellyfin: define JELLYFIN_URL, JELLYFIN_USER y JELLYFIN_PASSWORD.");

    static JellyfinSource Source(string? user = null, string? password = null) =>
        new(new Account { Type = AccountType.Jellyfin, Server = Url, Username = user ?? User, Password = password ?? Password, Name = "Prueba" }, new Settings());

    static readonly SemaphoreSlim Gate = new(1, 1);
    static (JellyfinSource Source, ContentLibrary Library)? _loaded;

    /// <summary>Signs in and loads the library once for every test.</summary>
    static async Task<(JellyfinSource Source, ContentLibrary Library)> LoadedAsync()
    {
        await Gate.WaitAsync();
        try
        {
            if (_loaded is { } done) return done;
            var source = Source();
            var lib = await source.LoadLibraryAsync(true, null, CancellationToken.None);
            _loaded = (source, lib);
            return _loaded.Value;
        }
        finally
        {
            Gate.Release();
        }
    }

    /// <summary>An address without the token: for messages.</summary>
    static string Safe(string url) => System.Text.RegularExpressions.Regex.Replace(url, @"(api_key|ApiKey)=[^&]*", "$1=…");

    [SkippableFact]
    public async Task SignsInAndLoadsTheLibrary()
    {
        RequireServer();
        var (_, lib) = await LoadedAsync();
        Assert.True(lib.Movies.Count + lib.Series.Count > 0, "El servidor no tiene películas ni series para este usuario.");
        Assert.All(lib.Movies, m => Assert.False(string.IsNullOrWhiteSpace(m.Name), $"película sin nombre ({m.Id})"));
        Assert.All(lib.Movies, m => Assert.Contains("/Videos/", m.Url));
        Assert.All(lib.Movies, m => Assert.False(string.IsNullOrEmpty(m.CategoryId)));
        Assert.All(lib.Series, s => Assert.False(string.IsNullOrWhiteSpace(s.Name), $"serie sin nombre ({s.Id})"));
    }

    [SkippableFact]
    public async Task AnUnknownUserIsRefusedWithAReadableMessage()
    {
        RequireServer();
        // A user that does not exist: a wrong password for the real one could lock it after a few tries.
        var ex = await Assert.ThrowsAsync<SourceException>(() => Source("umbra-prueba-no-existe", "x").SignInAsync(CancellationToken.None));
        Assert.Equal("Usuario o contraseña incorrectos.", ex.Message);
    }

    [SkippableFact]
    public async Task AWrongAddressSaysSo()
    {
        RequireServer();
        var source = new JellyfinSource(new Account { Type = AccountType.Jellyfin, Server = Url.TrimEnd('/') + "/no-es-jellyfin", Username = User, Password = Password }, new Settings());
        var ex = await Assert.ThrowsAsync<SourceException>(() => source.SignInAsync(CancellationToken.None));
        Assert.False(string.IsNullOrWhiteSpace(ex.Message));
    }

    [SkippableFact]
    public async Task OpensTheFirstMovie()
    {
        RequireServer();
        var (source, lib) = await LoadedAsync();
        Skip.If(lib.Movies.Count == 0, "El servidor no tiene películas.");
        var movie = lib.Movies[0];
        var detail = await source.GetMovieDetailAsync(movie, CancellationToken.None);
        Assert.False(string.IsNullOrWhiteSpace(detail.Name));
        Assert.Equal(movie.Url, source.GetMovieUrl(movie));
    }

    [SkippableFact]
    public async Task OpensTheFirstSeriesWithItsEpisodes()
    {
        RequireServer();
        var (source, lib) = await LoadedAsync();
        Skip.If(lib.Series.Count == 0, "El servidor no tiene series.");
        var detail = await source.GetSeriesDetailAsync(lib.Series[0], CancellationToken.None);
        Assert.False(string.IsNullOrWhiteSpace(detail.Name));
        var episodes = detail.Seasons.SelectMany(s => s.Episodes).ToList();
        Assert.True(episodes.Count > 0, $"«{detail.Name}» no tiene episodios que se puedan reproducir.");
        Assert.All(episodes, e => Assert.Contains("/Videos/", e.Url));
        // Specials (season 0) go last.
        Assert.True(detail.Seasons.SkipWhile(s => s.Number != 0).All(s => s.Number == 0));
    }

    [SkippableFact]
    public async Task TheVideoOfTheFirstMovieCanBeRead()
    {
        RequireServer();
        var (_, lib) = await LoadedAsync();
        Skip.If(lib.Movies.Count == 0, "El servidor no tiene películas.");
        var url = lib.Movies[0].Url;
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        request.Headers.Range = new RangeHeaderValue(0, 65535); // the first bytes, not the movie
        using var response = await Http.Client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead);
        Assert.True(response.StatusCode is HttpStatusCode.OK or HttpStatusCode.PartialContent,
            $"El vídeo responde {(int)response.StatusCode}: {Safe(url)}");
        var type = response.Content.Headers.ContentType?.MediaType ?? "";
        Assert.True(type.StartsWith("video/") || type.Contains("octet-stream") || type.Contains("matroska"), $"Tipo inesperado «{type}»: {Safe(url)}");
    }

    [SkippableFact]
    public async Task PostersLoad()
    {
        RequireServer();
        var (_, lib) = await LoadedAsync();
        var image = lib.Movies.Select(m => m.Image).Concat(lib.Series.Select(s => s.Image)).FirstOrDefault(i => !string.IsNullOrEmpty(i));
        Skip.If(image is null, "Nada tiene póster en el servidor.");
        using var response = await Http.Client.GetAsync(image);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.StartsWith("image/", response.Content.Headers.ContentType?.MediaType ?? "");
    }
}
