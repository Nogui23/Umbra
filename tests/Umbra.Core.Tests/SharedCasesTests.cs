using System.Text.Json;

namespace Umbra.Core.Tests;

/// <summary>
/// tests/fixtures/shared-cases.json: Windows must answer like the Android / Fire TV app (tests/web/shared-cases.test.mjs
/// reads the same file), so an account or a playlist behaves the same on every device.
/// </summary>
public class SharedCasesTests
{
    public static IEnumerable<object[]> Servers => Repo.Rows("normalizeServer");
    public static IEnumerable<object[]> XtreamUrls => Repo.Rows("parseXtreamUrl");
    public static IEnumerable<object[]> ChannelNames => Repo.Rows("channelName");
    public static IEnumerable<object[]> Versions => Repo.Rows("version");

    [Theory, MemberData(nameof(Servers))]
    public void NormalizeServer(string input, string expected) =>
        Assert.Equal(JsonSerializer.Deserialize<string>(expected), XtreamSource.NormalizeServer(input));

    [Theory, MemberData(nameof(XtreamUrls))]
    public void ParseXtreamUrl(string input, string expected)
    {
        var want = JsonDocument.Parse(expected).RootElement;
        var ok = XtreamSource.TryParseXtreamUrl(input, out var server, out var user, out var pass);
        if (want.ValueKind == JsonValueKind.Null)
        {
            Assert.False(ok);
            return;
        }
        Assert.True(ok);
        Assert.Equal(want.GetProperty("server").GetString(), server);
        Assert.Equal(want.GetProperty("user").GetString(), user);
        Assert.Equal(want.GetProperty("pass").GetString(), pass);
    }

    [Fact]
    public void ParseM3u()
    {
        var m3u = Repo.Cases("m3u");
        var playlist = M3uParser.Parse(new StringReader(m3u.GetProperty("text").GetString()!));

        foreach (var h in m3u.GetProperty("header").EnumerateObject())
            Assert.Equal(h.Value.GetString(), playlist.Header[h.Name]);

        var expected = m3u.GetProperty("entries").EnumerateArray().ToList();
        Assert.Equal(expected.Count, playlist.Entries.Count);
        for (var i = 0; i < expected.Count; i++)
        {
            var want = expected[i];
            var got = playlist.Entries[i];
            Assert.Equal(want.GetProperty("name").GetString(), got.Name);
            Assert.Equal(want.GetProperty("url").GetString(), got.Url);
            Assert.Equal(want.GetProperty("group").GetString(), got.Attr("group-title"));
            Assert.Equal(want.GetProperty("tvgId").GetString(), got.Attr("tvg-id"));
            Assert.Equal(want.GetProperty("logo").GetString(), got.Attr("tvg-logo"));
        }
    }

    [Theory, MemberData(nameof(ChannelNames))]
    public void ChannelNameForTheGuide(string input, string expected) =>
        Assert.Equal(JsonSerializer.Deserialize<string>(expected), XmltvData.Normalize(input));

    [Theory, MemberData(nameof(Versions))]
    public void ReleaseVersion(string input, string expected)
    {
        var want = JsonSerializer.Deserialize<int[]?>(expected);
        var got = Updates.Parse(input);
        if (want is null) Assert.Null(got);
        else Assert.Equal(new Version(want[0], want[1], want[2]), got);
    }
}
