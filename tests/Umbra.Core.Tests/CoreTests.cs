using System.Text;

namespace Umbra.Core.Tests;

public class GuideTests
{
    [Fact]
    public void ParsesXmltvTimesWithTheirZone()
    {
        var t = XmltvParser.ParseTime("20240101203000 +0100");
        Assert.Equal(new DateTimeOffset(2024, 1, 1, 19, 30, 0, TimeSpan.Zero).LocalDateTime, t);
        Assert.Equal(new DateTimeOffset(2024, 1, 1, 20, 30, 0, TimeSpan.Zero).LocalDateTime, XmltvParser.ParseTime("202401012030"));
        Assert.Null(XmltvParser.ParseTime("mañana"));
        Assert.Null(XmltvParser.ParseTime(null));
    }

    [Fact]
    public void ReadsTheProgrammesOfTheWantedDays()
    {
        const string xml = """
            <?xml version="1.0" encoding="UTF-8"?>
            <tv>
              <channel id="la1.es"><display-name>La 1 HD</display-name></channel>
              <programme channel="la1.es" start="20240101210000 +0000" stop="20240101220000 +0000"><title>Segundo</title></programme>
              <programme channel="la1.es" start="20240101200000 +0000" stop="20240101210000 +0000"><title>Primero</title><desc>Noticias</desc></programme>
              <programme channel="la1.es" start="20230101200000 +0000" stop="20230101210000 +0000"><title>Hace un año</title></programme>
            </tv>
            """;
        var from = new DateTimeOffset(2024, 1, 1, 0, 0, 0, TimeSpan.Zero).LocalDateTime;
        var data = XmltvParser.Parse(new MemoryStream(Encoding.UTF8.GetBytes(xml)), from, from.AddDays(2), TimeSpan.Zero);

        var list = data.Find(null, "La 1");
        Assert.Equal(["Primero", "Segundo"], list.Select(p => p.Title));
        Assert.Equal("Noticias", list[0].Description);
        Assert.Same(list, data.Find("la1.es", null));
        Assert.Empty(data.Find("otro", "Otro canal"));
    }

    [Fact]
    public void DecodesBase64TitlesAndLeavesPlainTextAlone()
    {
        Assert.Equal("Hola, mundo", XtreamSource.DecodeBase64(Convert.ToBase64String(Encoding.UTF8.GetBytes("Hola, mundo"))));
        Assert.Equal("Noticias", XtreamSource.DecodeBase64("Noticias"));
        Assert.Equal("", XtreamSource.DecodeBase64(""));
    }
}

public class DownloadTests
{
    [Theory]
    [InlineData("Película: parte 1/2", "Película  parte 1 2")]
    [InlineData("con\ttabulador", "con tabulador")]
    [InlineData("...", "video")]
    [InlineData("", "video")]
    [InlineData("CON", "_CON")]
    [InlineData("com1.mkv", "_com1.mkv")]
    [InlineData("Comedia", "Comedia")]
    public void FileNamesThatWindowsAccepts(string text, string expected)
    {
        var name = DownloadManager.SafeName(text);
        Assert.Equal(expected.Replace("  ", " "), name);
        Assert.DoesNotContain(name, c => Path.GetInvalidFileNameChars().Contains(c));
    }

    [Fact]
    public void LongNamesAreCut() => Assert.True(DownloadManager.SafeName(new string('a', 300)).Length <= 120);

    [Theory]
    [InlineData("http://example.com/movie/1.mkv", true)]
    [InlineData("https://example.com/v.mp4?token=1", true)]
    [InlineData("http://example.com/live/1.m3u8", false)]
    [InlineData("http://example.com/manifest.mpd", false)]
    [InlineData("ftp://example.com/v.mp4", false)]
    [InlineData(@"C:\Videos\v.mkv", true)]
    [InlineData("v.mkv", false)]
    [InlineData(null, false)]
    public void OnlyPlainFilesCanBeDownloaded(string? url, bool expected) => Assert.Equal(expected, DownloadManager.CanDownload(url));

    [Fact]
    public void SizesAreReadable()
    {
        L.Set(L.Spanish);
        Assert.Equal("512 KB", DownloadItem.Size(512 * 1024));
        Assert.Equal("1,5 MB", DownloadItem.Size(3 * 512 * 1024));
        Assert.Equal("2,00 GB", DownloadItem.Size(2L << 30));
    }
}

public class TrackLanguageTests
{
    [Theory]
    [InlineData("spa", null, "es")]
    [InlineData("es-ES", null, "es")]
    [InlineData("eng", null, "en")]
    [InlineData(null, "Audio [English]", "en")]
    [InlineData(null, "Español - 5.1", "es")]
    [InlineData("", "", "")]
    public void KeyOfATrack(string? language, string? name, string expected) => Assert.Equal(expected, TrackLanguage.KeyOf(language, name));

    [Theory]
    [InlineData("Español (Forzados)", true)]
    [InlineData("English Forced", true)]
    [InlineData("Français forcés", true)]
    [InlineData("Español", false)]
    [InlineData(null, false)]
    public void ForcedSubtitles(string? name, bool expected) => Assert.Equal(expected, TrackLanguage.IsForced(name));

    [Fact]
    public void PicksTheForcedTrackOfTheAudioLanguage()
    {
        var subs = new[] { (1, "Español", "es"), (2, "Español (Forzados)", "es"), (3, "English Forced", "en") };
        Assert.Equal(2, TrackLanguage.PickForced(subs, "es"));
        Assert.Equal(3, TrackLanguage.PickForced(subs, "en"));
        Assert.Null(TrackLanguage.PickForced(subs, "fr"));
        Assert.Null(TrackLanguage.PickForced([(1, "Español", "es")], "es"));
    }
}

public class AccountTests
{
    [Fact]
    public void HostOfAnAddress()
    {
        Assert.Equal("example.com:8080", Account.HostOf("http://example.com:8080/get.php?x=1"));
        Assert.Equal("no es una url", Account.HostOf("no es una url"));
    }

    [Fact]
    public void UpdatesCompareVersionsAsNumbers() =>
        Assert.True(Updates.Parse("v1.10.0") > Updates.Parse("1.9.9"));
}
