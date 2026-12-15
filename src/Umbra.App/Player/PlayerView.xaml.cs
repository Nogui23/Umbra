using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Threading;
using LibVLCSharp.Shared;
using Microsoft.Win32;
using Umbra.Core;
using MediaPlayer = LibVLCSharp.Shared.MediaPlayer;

namespace Umbra.App;

public sealed class PlayItem
{
    public required string Title { get; init; }
    public required string Url { get; init; }
    public string? Subtitle { get; init; }
    public bool IsLive { get; init; }
    public bool IsEpisode { get; init; }
    /// <summary>Key used to store the resume point and watched state (movies and episodes).</summary>
    public string? ResumeKey { get; init; }
    public long StartMs { get; init; }
    public Channel? Channel { get; init; }
    /// <summary>For an episode: its series ("series:ID"), so «Seguir viendo» can follow the series.</summary>
    public string? SeriesKey { get; init; }
    /// <summary>Id of the movie or episode on the server, when the server wants to be told what is playing.</summary>
    public string? ServerItemId { get; init; }
    /// <summary>For an episode: «T2 E5».</summary>
    public string? EpisodeLabel { get; init; }
}

/// <summary>
/// Video player based on libVLC (the same engine as VLC media player). It is not a window: the main window mounts it
/// over the current screen and removes it when playback is closed, so everything happens in the same window.
/// </summary>
public partial class PlayerView : UserControl
{
    static LibVLC? _libVlc;
    static PlayerView? _instance;

    static readonly (string? Ratio, string Label)[] Aspects =
    [
        (null, "Automático"), ("16:9", "16:9"), ("4:3", "4:3"), ("21:9", "21:9"), ("fill", "Ajustar a la pantalla"),
    ];

    const int DefaultAspect = 0;    // index of "Automático" in Aspects: the video keeps its own shape
    const int FillAspect = 4;       // index of "fill" ("Ajustar a la pantalla") in Aspects

    static readonly Geometry PlayShape = Geometry.Parse("M0,0 L15,9 L0,18 Z");
    static readonly Geometry PauseShape = Geometry.Parse("M0,0 H5 V18 H0 Z M10,0 H15 V18 H10 Z");

    readonly AppState S = AppState.I;
    readonly MainWindow _main = MainWindow.Instance;
    readonly MediaPlayer _player;
    readonly DispatcherTimer _hideTimer;
    readonly DispatcherTimer _toastTimer;
    readonly DispatcherTimer _retryTimer;
    readonly DispatcherTimer _liveTimer;
    readonly DispatcherTimer _numberTimer;
    readonly DispatcherTimer _sleepTimer;
    float _rate = 1;            // playback speed, kept for the next videos while the player stays open
    DateTime? _sleepAt;         // sleep timer: when playback stops
    bool _sleepAtEnd;           // sleep timer: stop when the current video ends
    string _number = ""; // channel number being typed
    // Preferred audio and subtitle tracks are applied once per video, until they are found or chosen by hand.
    bool _audioSet, _subsSet;
    readonly Stopwatch _sinceStart = new();
    IReadOnlyList<PlayItem> _items = Array.Empty<PlayItem>();
    int _index;
    Media? _media;
    Window? _overlayWindow;
    bool _videoReady, _pendingPlay, _seeking, _ended, _closing, _disposed, _menuOpen, _channelsOpen, _controlsShown = true;
    int _retries;
    int _aspect = DefaultAspect;    // picture format; "Automático" unless the user changes it
    long _length;
    // Where the last seek went, until libVLC gets there: a stream takes a while, and until then it still reports the old time.
    long _seekTarget = -1, _seekMargin;
    readonly Stopwatch _sinceSeek = new();
    HwndSource? _videoHookSource;   // window whose messages paint the background of the video black
    Point _lastMouse;
    CancellationTokenSource? _nowCts;
    EpgProgram? _now;
    readonly DispatcherTimer _reportTimer = new() { Interval = TimeSpan.FromSeconds(10) };
    string? _reportedId;        // server item that has been announced as playing and not yet as stopped

    static float _brightness = 1;   // kept for the next videos while the app is open
    static readonly object LibLock = new();

    static LibVLC Lib
    {
        get
        {
            lock (LibLock) return _libVlc ??= new LibVLC("--no-video-title-show", "--no-osd", "--no-snapshot-preview");
        }
    }

    /// <summary>
    /// Creating libVLC scans its plugins and takes a second or more. Doing it in the background while the app starts
    /// means the first video does not wait for it.
    /// </summary>
    public static void Warmup() => Task.Run(() =>
    {
        try
        {
            _ = Lib;
        }
        catch (Exception ex)
        {
            Log.Error("No se pudo precargar el reproductor", ex);
        }
    });

    public static bool IsOpen => _instance is not null;
    internal static PlayerView? Active => _instance;
    internal bool IsClosing => _closing;
    internal bool ReachedPlaying { get; private set; }
    internal bool HadError { get; private set; }

    // For the developer self-test.
    internal PlayItem? Playing => _items.Count > 0 ? Current : null;
    internal float Rate => _player.Rate;
    internal bool IsPlayingNow => _player.IsPlaying;
    internal string AudioKey => _player.AudioTrackDescription.Where(t => t.Id == _player.AudioTrack).Select(t => KeyOfTrack(TrackType.Audio, t.Id, t.Name)).FirstOrDefault() ?? "";
    internal string SubtitleKey => _player.Spu < 0 ? TrackLanguage.Off
        : _player.SpuDescription.Where(t => t.Id == _player.Spu).Select(t => KeyOfTrack(TrackType.Text, t.Id, t.Name)).FirstOrDefault() ?? "";
    internal string TrackNames => string.Join(" | ", _player.AudioTrackDescription.Select(t => $"a{t.Id}={t.Name}")
        .Concat(_player.SpuDescription.Select(t => $"s{t.Id}={t.Name}")));

    /// <summary>Plays <paramref name="items"/> starting at <paramref name="index"/>; reuses the player if it is open.</summary>
    public static void Open(IReadOnlyList<PlayItem> items, int index)
    {
        if (items.Count == 0) return;
        if (_instance is null || _instance._closing)
        {
            _instance = new PlayerView();
            MainWindow.Instance.MountPlayer(_instance);
        }
        _instance.Load(items, index);
    }

    /// <summary>Plays a live channel with <paramref name="list"/> as the zapping list.</summary>
    public static void OpenChannels(IReadOnlyList<Channel> list, Channel channel)
    {
        var source = AppState.I.Source;
        if (source is null) return;
        var index = -1;
        for (var i = 0; i < list.Count && index < 0; i++)
            if (ReferenceEquals(list[i], channel)) index = i;
        if (index < 0)
        {
            list = [channel];
            index = 0;
        }
        var items = list.Select(c => new PlayItem { Title = c.Name, Url = source.GetLiveUrl(c), IsLive = true, Channel = c }).ToList();
        Open(items, index);
    }

    /// <summary>Stops playback synchronously (used when the app closes or the account changes).</summary>
    public static void Shutdown()
    {
        var view = _instance;
        if (view is null) return;
        _instance = null;
        view.SaveProgress();
        // The app may be closing: give the server a moment to hear that playback stopped.
        if (view._reportedId is { } reportedId && AppState.I.Source is IPlaybackReporter reporter)
        {
            view._reportedId = null;
            var position = Math.Max(0, view._player.Time);
            Task.Run(() => reporter.ReportPlaybackAsync(reportedId, PlaybackStage.Stop, position, false, CancellationToken.None))
                .Wait(TimeSpan.FromSeconds(2));
        }
        view._closing = true;
        MainWindow.Instance.UnmountPlayer(view, animate: false);
        var player = view._player;
        Task.Run(() => player.Stop()).Wait(TimeSpan.FromSeconds(3));
        view.Release();
    }

    PlayerView()
    {
        InitializeComponent();
        // A click on the bar (not on its thumb) is marked as handled by the slider itself, which moves there first:
        // without handledEventsToo the player would not know, and the time of the video would put the bar back.
        Seek.AddHandler(PreviewMouseLeftButtonDownEvent, new MouseButtonEventHandler(Seek_PreviewMouseLeftButtonDown), handledEventsToo: true);
        Seek.AddHandler(PreviewMouseLeftButtonUpEvent, new MouseButtonEventHandler(Seek_PreviewMouseLeftButtonUp), handledEventsToo: true);
        _player = new MediaPlayer(Lib) { EnableHardwareDecoding = S.Settings.HardwareDecoding };
        // libVLC ignores the volume until audio starts, so it is applied again in OnPlaying.
        Volume.Value = Math.Clamp(S.Settings.Volume, 0, 150);
        Brightness.Value = _brightness;
        ApplyBrightness();
        SetPlayGlyph(playing: true);
        UpdateFullscreenButton();
        _main.FullscreenChanged += UpdateFullscreenButton;

        _player.Playing += (_, _) => Ui(OnPlaying);
        _player.Paused += (_, _) => Ui(OnPaused);
        _player.Buffering += (_, e) => Ui(() => OnBuffering(e.Cache));
        _player.EndReached += (_, _) => Ui(OnEnded);
        _player.EncounteredError += (_, _) => Ui(OnError);
        _player.LengthChanged += (_, e) => Ui(() => { _length = e.Length; LengthText.Text = FormatTime(e.Length); });
        _player.TimeChanged += (_, e) => Ui(() => OnTime(e.Time));

        _hideTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3.2) };
        _hideTimer.Tick += (_, _) => HideControls();
        _toastTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1.8) };
        _toastTimer.Tick += (_, _) =>
        {
            _toastTimer.Stop();
            Motion.Fade(ToastBorder, 0, 240);
        };
        _retryTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        _retryTimer.Tick += (_, _) => { _retryTimer.Stop(); PlayCurrent(); };
        _reportTimer.Tick += (_, _) => ReportPlayback(PlaybackStage.Progress);
        _liveTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(20) };
        _liveTimer.Tick += (_, _) => UpdateLiveRow();
        _numberTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1.4) };
        _numberTimer.Tick += (_, _) => CommitNumber();
        _sleepTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _sleepTimer.Tick += (_, _) => SleepTick();
        // Tracks of a stream keep appearing for a while after it starts.
        _player.ESAdded += (_, _) => Ui(ApplyPreferredTracks);
        // "Ajustar a la pantalla" depends on the window size, so it follows it.
        Video.SizeChanged += (_, _) =>
        {
            if (_aspect == FillAspect) ApplyAspect();
        };

        // The overlay lives in its own transparent window owned by the main one; find it before it is first shown.
        Video.ApplyTemplate();
        _overlayWindow = FindOverlayWindow();
        if (_overlayWindow is not null)
        {
            if (App.Quiet) _overlayWindow.ShowActivated = false;
            _overlayWindow.PreviewKeyDown += (_, e) => HandleKey(e);
            _overlayWindow.Closing += OverlayWindow_Closing;
        }

        Video.Loaded += (_, _) =>
        {
            if (_closing) return;
            Video.MediaPlayer = _player;
            _videoReady = true;
            HookVideoBackground();
            if (_overlayWindow is null && Window.GetWindow(Overlay) is { } w && w != Application.Current.MainWindow)
            {
                _overlayWindow = w;
                w.PreviewKeyDown += (_, e) => HandleKey(e);
                w.Closing += OverlayWindow_Closing;
            }
            if (_pendingPlay)
            {
                _pendingPlay = false;
                PlayCurrent();
            }
        };
    }

    Window? FindOverlayWindow()
    {
        DependencyObject? node = Overlay;
        while (node is not null)
        {
            if (node is Window window) return window;
            node = LogicalTreeHelper.GetParent(node) ?? VisualTreeHelper.GetParent(node);
        }
        return null;
    }

    /// <summary>Alt+F4 on the overlay must close the app, not just the layer with the controls.</summary>
    void OverlayWindow_Closing(object? sender, CancelEventArgs e)
    {
        if (_closing || _disposed) return;
        e.Cancel = true;
        Dispatcher.BeginInvoke(() => Application.Current.MainWindow?.Close());
    }

    void Ui(Action action) => Dispatcher.BeginInvoke(() =>
    {
        if (!_disposed && !_closing) action();
    });

    void Load(IReadOnlyList<PlayItem> items, int index)
    {
        SaveProgress();
        _items = items;
        _index = Math.Clamp(index, 0, items.Count - 1);
        _retries = 0;
        var channels = items.Select(i => i.Channel).OfType<Channel>().ToList();
        ChannelList.ItemsSource = channels.Count == items.Count ? channels : null;
        ChannelsButton.Visibility = ChannelList.ItemsSource is null ? Visibility.Collapsed : Visibility.Visible;
        if (ChannelList.ItemsSource is null) SetChannelPanel(false);
        if (_videoReady) PlayCurrent();
        else _pendingPlay = true;
    }

    PlayItem Current => _items[_index];

    void PlayCurrent()
    {
        if (_items.Count == 0 || _closing) return;
        _retryTimer.Stop();
        ReportPlayback(PlaybackStage.Stop);   // whatever was playing before is over
        var item = Current;
        _ended = false;
        _length = 0;
        _seekTarget = -1;
        TitleText.Text = item.Title;
        SubtitleText.Text = item.Subtitle ?? "";
        SubtitleText.Visibility = string.IsNullOrEmpty(SubtitleText.Text) ? Visibility.Collapsed : Visibility.Visible;
        SeekRow.Visibility = item.IsLive ? Visibility.Collapsed : Visibility.Visible;
        LiveRow.Visibility = item.IsLive ? Visibility.Visible : Visibility.Collapsed;
        BackButton10.Visibility = Forward30.Visibility = SpeedButton.Visibility = item.IsLive ? Visibility.Collapsed : Visibility.Visible;
        if (item.IsLive && _sleepAtEnd) SetSleep(null, atEnd: false); // a live channel has no end
        PrevButton.Visibility = NextButton.Visibility = _items.Count > 1 ? Visibility.Visible : Visibility.Collapsed;
        Seek.Value = 0;
        TimeText.Text = LengthText.Text = "0:00";
        _now = null;
        UpdateLiveRow();
        ShowCenterBadge(false);
        SetPlayGlyph(playing: true);
        ShowStatus("Cargando…", busy: true);

        // A downloaded file plays from disk; a stream needs a connection, which the downloads may be using.
        var local = !item.Url.Contains("://", StringComparison.Ordinal);
        var downloads = DownloadManager.I;
        if (!local && downloads.RunningCount > 0 && S.DownloadsLeaveNoConnection)
        {
            downloads.Suspended = true;
            Toast("Descargas en pausa mientras ves el vídeo");
        }
        else if (local)
        {
            downloads.Suspended = false;
        }
        var media = new Media(Lib, item.Url, local ? FromType.FromPath : FromType.FromLocation);
        media.AddOption($":network-caching={S.Settings.NetworkCachingMs}");
        media.AddOption($":http-user-agent={S.Settings.UserAgent}");
        media.AddOption(":http-reconnect");
        if (item.StartMs > 5000 && _retries == 0)
        {
            media.AddOption($":start-time={(item.StartMs / 1000.0).ToString("0.0", CultureInfo.InvariantCulture)}");
            Toast(L.T("Continuando desde {0}", FormatTime(item.StartMs)));
        }

        var old = _media;
        _media = media;
        _audioSet = _subsSet = false;
        _sinceStart.Restart();
        _player.Play(media);
        old?.Dispose();
        Log.Info($"Reproduciendo: {item.Title}");

        if (item.Channel is { } channel)
        {
            S.AddRecentChannel(channel);
            ChannelList.SelectedItem = channel;
            ChannelList.ScrollIntoView(channel);
            _ = LoadNowPlayingAsync(channel);
        }
        if (item.IsLive) _liveTimer.Start();
        else _liveTimer.Stop();
        ShowControls();
    }

    async Task LoadNowPlayingAsync(Channel channel)
    {
        _nowCts?.Cancel();
        var cts = _nowCts = new CancellationTokenSource();
        if (S.Source is null) return;
        try
        {
            var list = await S.Source.GetEpgAsync(channel, cts.Token);
            if (cts.IsCancellationRequested || _closing || Current.Channel != channel) return;
            var now = DateTime.Now;
            var current = list.FirstOrDefault(p => p.Start <= now && now < p.End);
            var next = list.FirstOrDefault(p => p.Start >= now);
            var parts = new List<string>();
            if (current is not null) parts.Add(current.Title);
            if (next is not null) parts.Add(L.T("Después, a las {0:HH:mm}: {1}", next.Start, next.Title));
            SubtitleText.Text = string.Join("   ·   ", parts);
            SubtitleText.Visibility = parts.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            _now = current;
            UpdateLiveRow();
        }
        catch (OperationCanceledException)
        {
        }
        catch (Exception ex)
        {
            Log.Error("No se pudo cargar el programa actual", ex);
        }
    }

    /// <summary>Live TV shows how far the programme on air is instead of a seek bar.</summary>
    void UpdateLiveRow()
    {
        if (_items.Count == 0 || !Current.IsLive) return;
        var now = DateTime.Now;
        if (_now is { } p && now >= p.End && Current.Channel is { } channel)
        {
            _now = null;
            _ = LoadNowPlayingAsync(channel);
        }
        var has = _now is not null;
        NowStart.Visibility = NowEnd.Visibility = NowProgress.Visibility = has ? Visibility.Visible : Visibility.Hidden;
        if (_now is null) return;
        NowStart.Text = _now.Start.ToString("HH:mm");
        NowEnd.Text = _now.End.ToString("HH:mm");
        var total = (_now.End - _now.Start).TotalSeconds;
        NowProgress.Value = total > 0 ? Math.Clamp((now - _now.Start).TotalSeconds / total, 0, 1) : 0;
    }

    // ----- Player events (marshalled to the UI thread) -----

    void OnPlaying()
    {
        ReachedPlaying = true;
        _player.Volume = (int)Volume.Value;
        // libVLC starts each video at normal speed.
        if (!Current.IsLive && Math.Abs(_player.Rate - _rate) > 0.01f) _player.SetRate(_rate);
        HideStatus();
        _retries = 0;
        ApplyAspect(); // libVLC starts each video with its own format
        SetPlayGlyph(playing: true);
        ShowCenterBadge(false);
        ShowControls();
        ApplyPreferredTracks();
        // The first time announces the video; later ones (after a pause) are just progress.
        ReportPlayback(_reportedId is null ? PlaybackStage.Start : PlaybackStage.Progress, paused: false);
    }

    /// <summary>Tells the server (Jellyfin/Emby) what is playing, so it shows it and keeps the progress.</summary>
    void ReportPlayback(PlaybackStage stage, bool? paused = null)
    {
        if (S.Source is not IPlaybackReporter reporter || _items.Count == 0) return;
        var id = _reportedId;
        if (stage == PlaybackStage.Start)
        {
            id = Current.ServerItemId;
            if (id is null) return;
            _reportedId = id;
            _reportTimer.Start();
        }
        if (id is null) return;
        if (stage == PlaybackStage.Stop)
        {
            _reportedId = null;
            _reportTimer.Stop();
        }
        var position = _ended ? _length : Math.Max(0, _player.Time);
        var isPaused = stage != PlaybackStage.Stop && (paused ?? !_player.IsPlaying);
        _ = Task.Run(() => reporter.ReportPlaybackAsync(id, stage, position, isPaused, CancellationToken.None));
    }

    // ----- Preferred tracks -----

    /// <summary>Key of the language of a track, from what the video says about it.</summary>
    string KeyOfTrack(TrackType type, int id, string name)
    {
        string? language = null;
        try
        {
            language = _media?.Tracks.FirstOrDefault(t => t.TrackType == type && t.Id == id).Language;
        }
        catch (Exception)
        {
            // The list of tracks of the media is not always available; the name is enough then.
        }
        return TrackLanguage.KeyOf(language, name);
    }

    /// <summary>
    /// Picks the audio and subtitles in the languages chosen last time. Runs when the video starts and each time
    /// a track appears, during the first seconds, and never after the user chose a track by hand.
    /// </summary>
    void ApplyPreferredTracks()
    {
        if (_items.Count == 0 || _sinceStart.Elapsed > TimeSpan.FromSeconds(20)) return;
        var st = S.Profile;
        if (!_audioSet && st.PreferredAudio.Length > 0)
        {
            var audio = _player.AudioTrackDescription.Where(t => t.Id >= 0).ToList();
            var match = audio.FirstOrDefault(t => KeyOfTrack(TrackType.Audio, t.Id, t.Name) == st.PreferredAudio);
            if (match.Name is not null)
            {
                _audioSet = true;
                if (_player.AudioTrack != match.Id) _player.SetAudioTrack(match.Id);
            }
        }
        if (!_subsSet)
        {
            var preferred = st.PreferredSubtitles;
            var subs = _player.SpuDescription.Where(t => t.Id >= 0).Select(t => (t.Id, t.Name, Key: KeyOfTrack(TrackType.Text, t.Id, t.Name))).ToList();
            if (preferred.Length > 0 && preferred != TrackLanguage.Off)
            {
                // The whole track of that language, not the one with only the lines in another language.
                var match = subs.Where(t => t.Key == preferred).OrderBy(t => TrackLanguage.IsForced(t.Name)).FirstOrDefault();
                if (match.Name is not null)
                {
                    _subsSet = true;
                    if (_player.Spu != match.Id) _player.SetSpu(match.Id);
                    return;
                }
            }
            // Subtitles off, never chosen, or not in this video: the lines in another language are still shown when
            // the video has a forced track for its audio. Kept while the video starts, as «off» below: a stream may
            // switch on a default track a moment later (and the whole track may still appear and win above).
            if (TrackLanguage.PickForced(subs, AudioKey) is { } forced)
            {
                if (_player.Spu != forced) _player.SetSpu(forced);
                return;
            }
            if (preferred == TrackLanguage.Off && _player.Spu >= 0) _player.SetSpu(-1);
        }
    }

    // ----- Playback speed -----

    static readonly float[] Speeds = [0.5f, 0.75f, 1f, 1.25f, 1.5f, 1.75f, 2f];

    static string SpeedLabel(float rate) => rate.ToString("0.##", L.Culture) + "×";

    void Speed_Click(object sender, RoutedEventArgs e)
    {
        var menu = new ContextMenu();
        foreach (var rate in Speeds)
        {
            var item = new MenuItem { Header = rate == 1f ? L.T("Normal ({0})", SpeedLabel(rate)) : SpeedLabel(rate), IsChecked = Math.Abs(rate - _rate) < 0.01f };
            item.Click += (_, _) => SetSpeed(rate);
            menu.Items.Add(item);
        }
        OpenMenu(menu, (Button)sender);
    }

    internal void SetSpeed(float rate)
    {
        _rate = rate;
        if (!Current.IsLive) _player.SetRate(rate);
        SpeedText.Text = SpeedLabel(rate);
        Toast(L.T("Velocidad {0}", SpeedLabel(rate)));
    }

    // ----- Sleep timer -----

    void Sleep_Click(object sender, RoutedEventArgs e)
    {
        var menu = new ContextMenu();
        var off = new MenuItem { Header = L.T("Desactivado"), IsChecked = _sleepAt is null && !_sleepAtEnd };
        off.Click += (_, _) => SetSleep(null, atEnd: false);
        menu.Items.Add(off);
        foreach (var minutes in new[] { 15, 30, 45, 60, 90, 120 })
        {
            var item = new MenuItem { Header = L.T("{0} min", minutes) };
            item.Click += (_, _) => SetSleep(TimeSpan.FromMinutes(minutes), atEnd: false);
            menu.Items.Add(item);
        }
        if (!Current.IsLive)
        {
            var end = new MenuItem { Header = L.T(Current.IsEpisode ? "Al terminar este episodio" : "Al terminar el vídeo"), IsChecked = _sleepAtEnd };
            end.Click += (_, _) => SetSleep(null, atEnd: true);
            menu.Items.Add(end);
        }
        OpenMenu(menu, (Button)sender);
    }

    /// <summary>Sets the sleep timer: after <paramref name="after"/>, or at the end of the video; null and false turn it off.</summary>
    internal void SetSleep(TimeSpan? after, bool atEnd)
    {
        _sleepAt = after is { } span ? DateTime.Now + span : null;
        _sleepAtEnd = atEnd;
        if (_sleepAt is not null) _sleepTimer.Start();
        else _sleepTimer.Stop();
        UpdateSleepText();
        if (after is { } a) Toast(L.T("Se parará dentro de {0} min", (int)a.TotalMinutes));
        else if (atEnd) Toast("Se parará al terminar");
        else Toast("Temporizador desactivado");
    }

    void UpdateSleepText()
    {
        SleepText.Visibility = _sleepAt is not null || _sleepAtEnd ? Visibility.Visible : Visibility.Collapsed;
        if (_sleepAtEnd)
        {
            SleepText.Text = L.T("fin");
            SleepButton.ToolTip = L.T("Se parará al terminar");
        }
        else if (_sleepAt is { } at)
        {
            var left = at - DateTime.Now;
            SleepText.Text = left.TotalMinutes >= 1 ? L.T("{0} min", (int)Math.Ceiling(left.TotalMinutes)) : $"{Math.Max(0, (int)left.TotalSeconds)} s";
            SleepButton.ToolTip = L.T("Se parará a las {0:HH:mm}", at);
        }
        else
        {
            SleepButton.ToolTip = L.T("Temporizador de apagado");
        }
    }

    void SleepTick()
    {
        if (_sleepAt is not { } at) return;
        UpdateSleepText();
        var left = at - DateTime.Now;
        // The last half minute the volume fades out, so it does not stop with a jump.
        if (left.TotalSeconds is > 0 and < 30) _player.Volume = (int)(Volume.Value * left.TotalSeconds / 30);
        if (left > TimeSpan.Zero) return;
        _sleepAt = null;
        _sleepTimer.Stop();
        UpdateSleepText();
        SaveProgress();
        // A live channel is stopped (it frees the connection); a video is paused where it was.
        if (Current.IsLive) _player.Stop();
        else _player.SetPause(true);
        _player.Volume = (int)Volume.Value;
        SetPlayGlyph(playing: false);
        ShowStatus("Reproducción detenida por el temporizador.", busy: false);
        RetryButton.Visibility = Current.IsLive ? Visibility.Visible : Visibility.Collapsed;
        ShowControls();
    }

    // ----- Channel number -----

    /// <summary>Digits typed on live TV make up a channel number; it is tuned after a short pause or with Enter.</summary>
    void TypeDigit(int digit)
    {
        if (_number.Length >= 5) return;
        _number += digit.ToString(CultureInfo.InvariantCulture);
        ShowNumber();
        _numberTimer.Stop();
        _numberTimer.Start();
    }

    void ShowNumber()
    {
        NumberText.Text = _number;
        NumberBorder.Visibility = Visibility.Visible;
        Motion.Fade(NumberBorder, 1, 0);
    }

    void HideNumber()
    {
        _numberTimer.Stop();
        _number = "";
        Motion.Fade(NumberBorder, 0, 220, () =>
        {
            if (_number.Length == 0) NumberBorder.Visibility = Visibility.Collapsed;
        });
    }

    void CommitNumber()
    {
        var typed = _number;
        HideNumber();
        if (!int.TryParse(typed, NumberStyles.None, CultureInfo.InvariantCulture, out var number) || _items.Count == 0) return;
        // First in the list being zapped, then in every channel of the account.
        var index = _items.ToList().FindIndex(i => i.Channel?.Num == number);
        if (index >= 0)
        {
            if (index == _index) return;
            SaveProgress();
            _index = index;
            _retries = 0;
            PlayCurrent();
            return;
        }
        var lib = S.Library;
        var channel = lib?.Channels.FirstOrDefault(c => c.Num == number && !S.IsHidden(MediaKind.Live, c.CategoryId));
        if (lib is null || channel is null)
        {
            Toast(L.T("No hay ningún canal {0}", number));
            return;
        }
        OpenChannels(lib.Channels.Where(c => c.CategoryId == channel.CategoryId).ToList(), channel);
    }

    void OnPaused()
    {
        SetPlayGlyph(playing: false);
        ReportPlayback(PlaybackStage.Progress, paused: true);
        // A message in the middle (the sleep timer's) takes the place of the pause badge.
        ShowCenterBadge(StatusPanel.Visibility != Visibility.Visible);
        ShowControls();
    }

    void OnBuffering(float cache)
    {
        if (cache < 100) ShowStatus(L.T("Cargando… {0:0}%", cache), busy: true);
        else if (_player.IsPlaying) HideStatus();
    }

    void OnTime(long time)
    {
        if (StatusPanel.Visibility == Visibility.Visible && _player.IsPlaying && RetryButton.Visibility != Visibility.Visible) HideStatus();
        if (Current.IsLive || _seeking) return;
        if (_seekTarget >= 0)
        {
            // Until libVLC reaches the seek, the bar stays where the user left it instead of jumping back.
            if (Math.Abs(time - _seekTarget) > _seekMargin && _sinceSeek.Elapsed < TimeSpan.FromSeconds(10)) return;
            _seekTarget = -1;
        }
        TimeText.Text = FormatTime(time);
        if (_length > 0) Seek.Value = Math.Clamp((double)time / _length, 0, 1);
    }

    void OnEnded()
    {
        if (Current.IsLive)
        {
            // Live streams should not end: reconnect.
            ScheduleRetry("La emisión se ha interrumpido. Reconectando…");
            return;
        }
        _ended = true;
        SaveProgress();
        ReportPlayback(PlaybackStage.Stop);
        if (_sleepAtEnd)
        {
            SetSleep(null, atEnd: false);
            SetPlayGlyph(playing: false);
            ShowStatus("Reproducción detenida por el temporizador.", busy: false);
            ShowControls();
            return;
        }
        if (Current.IsEpisode && S.Settings.AutoPlayNextEpisode && _index + 1 < _items.Count)
        {
            _index++;
            PlayCurrent();
            Toast("Siguiente episodio");
            return;
        }
        SetPlayGlyph(playing: false);
        ShowStatus("Fin de la reproducción.", busy: false);
        ShowControls();
    }

    void OnError()
    {
        HadError = true;
        if (Current.IsLive && _retries < 3)
        {
            ScheduleRetry("No se pudo abrir el canal. Reintentando…");
            return;
        }
        ShowStatus(Current.IsLive
            ? "No se pudo reproducir el canal. Comprueba tu conexión o prueba a cambiar el formato (TS/HLS) en Ajustes."
            : "No se pudo reproducir el contenido. Comprueba tu conexión o vuelve a intentarlo.", busy: false);
        RetryButton.Visibility = Visibility.Visible;
        ShowControls();
    }

    void ScheduleRetry(string message)
    {
        _retries++;
        ShowStatus(message, busy: true);
        _retryTimer.Stop();
        _retryTimer.Start();
    }

    void ShowStatus(string text, bool busy)
    {
        StatusText.Text = L.T(text);
        StatusSpinner.Visibility = busy ? Visibility.Visible : Visibility.Collapsed;
        StatusText.Margin = new Thickness(0, busy ? 14 : 0, 0, 0);
        if (StatusPanel.Visibility != Visibility.Visible)
        {
            StatusPanel.Visibility = Visibility.Visible;
            Motion.Fade(StatusPanel, 0, 0);
            Motion.Fade(StatusPanel, 1, 220);
        }
    }

    void HideStatus()
    {
        StatusPanel.Visibility = Visibility.Collapsed;
        RetryButton.Visibility = Visibility.Collapsed;
    }

    void Toast(string text)
    {
        ToastText.Text = L.T(text);
        Motion.Fade(ToastBorder, 1, 130);
        if (Motion.Enabled)
        {
            var pop = Motion.Tween(0.9, 1, 260, 0, Motion.Spring);
            ToastScale.BeginAnimation(ScaleTransform.ScaleXProperty, pop);
            ToastScale.BeginAnimation(ScaleTransform.ScaleYProperty, pop);
        }
        else
        {
            ToastScale.ScaleX = ToastScale.ScaleY = 1;
        }
        _toastTimer.Stop();
        _toastTimer.Start();
    }

    void SetPlayGlyph(bool playing)
    {
        PlayGlyph.Data = playing ? PauseShape : PlayShape;
        PlayGlyph.Margin = new Thickness(playing ? 0 : 3, 0, 0, 0);
    }

    void ShowCenterBadge(bool paused)
    {
        if (paused && _items.Count > 0 && !Current.IsLive)
        {
            // Paused: the badge shows what a click does now (resume), like the button.
            CenterGlyph.Data = PlayShape;
            CenterGlyph.Margin = new Thickness(6, 0, 0, 0);
            Motion.Fade(CenterBadge, 1, 160);
            if (Motion.Enabled)
            {
                var pop = Motion.Tween(0.8, 1, 300, 0, Motion.Spring);
                CenterScale.BeginAnimation(ScaleTransform.ScaleXProperty, pop);
                CenterScale.BeginAnimation(ScaleTransform.ScaleYProperty, pop);
            }
        }
        else
        {
            Motion.Fade(CenterBadge, 0, 160);
        }
    }

    internal static string FormatTime(long ms)
    {
        if (ms < 0) ms = 0;
        var t = TimeSpan.FromMilliseconds(ms);
        return t.TotalHours >= 1 ? t.ToString(@"h\:mm\:ss") : t.ToString(@"m\:ss");
    }

    // ----- Progress -----

    void SaveProgress()
    {
        if (_items.Count == 0) return;
        var item = Current;
        if (item.IsLive || item.ResumeKey is null) return;
        var time = _seekTarget >= 0 ? _seekTarget : _player.Time;
        var length = _player.Length;
        var watched = _ended || (length > 0 && time > length * 0.94);
        if (watched)
        {
            S.MarkWatched(item.ResumeKey);
        }
        else if (time > 30_000)
        {
            S.SaveResume(item.ResumeKey, time);
        }

        // The series stays in «Seguir viendo» pointing at the episode to watch next, and leaves it after the last one.
        if (item.SeriesKey is not { } series) return;
        if (watched)
        {
            var next = _index + 1 < _items.Count ? _items[_index + 1] : null;
            if (next is { ResumeKey: { } nextKey } && next.SeriesKey == series) S.SetSeriesProgress(series, nextKey, next.EpisodeLabel ?? "");
            else S.ForgetSeries(series);
        }
        else if (time > 30_000)
        {
            S.SetSeriesProgress(series, item.ResumeKey, item.EpisodeLabel ?? "");
        }
    }

    // ----- Controls -----

    void TogglePause()
    {
        if (_ended) { PlayCurrent(); return; }
        if (Current.IsLive && _player.IsPlaying) { _player.SetPause(true); return; }
        _player.Pause();
    }

    void SeekBy(long deltaMs)
    {
        if (Current.IsLive || !_player.IsSeekable) return;
        // From the last seek if libVLC has not got there yet, so pressing twice adds up.
        var from = _seekTarget >= 0 ? _seekTarget : _player.Time;
        SeekTo(Math.Clamp(from + deltaMs, 0, Math.Max(0, _player.Length - 1000)));
        Toast((deltaMs > 0 ? "+" : "−") + $"{Math.Abs(deltaMs) / 1000} s");
    }

    /// <summary>Goes to a time (ms) and shows it on the bar at once, without waiting for libVLC to get there.</summary>
    void SeekTo(long ms)
    {
        // A stream lands on the nearest key frame, a few seconds off; the old time is about the whole jump away.
        _seekMargin = Math.Clamp(Math.Abs(ms - (_seekTarget >= 0 ? _seekTarget : _player.Time)) / 2, 1500, 10_000);
        _seekTarget = ms;
        _sinceSeek.Restart();
        _player.Time = ms;
        TimeText.Text = FormatTime(ms);
        if (_length > 0) Seek.Value = Math.Clamp((double)ms / _length, 0, 1);
        ReportPlayback(PlaybackStage.Progress);
    }

    // ----- Background of the video -----

    const int WM_CTLCOLORSTATIC = 0x0138;
    const int BLACK_BRUSH = 4;
    [System.Runtime.InteropServices.DllImport("gdi32.dll")] static extern IntPtr GetStockObject(int index);
    [System.Runtime.InteropServices.DllImport("gdi32.dll")] static extern int SetBkColor(IntPtr hdc, int color);

    /// <summary>
    /// libVLC draws into a Windows «static» control, which paints itself light grey wherever libVLC has not drawn yet
    /// (the bands of «Automático» while a video starts, seeks or the window changes size). Its parent window chooses
    /// that colour, so the parent is asked for black.
    /// </summary>
    void HookVideoBackground()
    {
        if (PresentationSource.FromVisual(Video) is not HwndSource source || source == _videoHookSource) return;
        _videoHookSource?.RemoveHook(VideoBackgroundHook);
        _videoHookSource = source;
        source.AddHook(VideoBackgroundHook);
    }

    IntPtr VideoBackgroundHook(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg != WM_CTLCOLORSTATIC || Video.Template?.FindName("PART_PlayerHost", Video) is not HwndHost host || lParam != host.Handle)
            return IntPtr.Zero;
        SetBkColor(wParam, 0);
        handled = true;
        return GetStockObject(BLACK_BRUSH);
    }

    void Step(int delta)
    {
        if (_items.Count < 2) return;
        SaveProgress();
        _index = (_index + delta + _items.Count) % _items.Count;
        _retries = 0;
        PlayCurrent();
    }

    void UpdateFullscreenButton()
    {
        var full = _main.IsFullscreen;
        FullscreenButton.Content = full ? "" : "";
        FullscreenButton.ToolTip = L.T(full ? "Salir de pantalla completa (F)" : "Pantalla completa (F)");
    }

    void CycleAspect()
    {
        _aspect = (_aspect + 1) % Aspects.Length;
        ApplyAspect();
        Toast(L.T("Imagen: {0}", L.T(Aspects[_aspect].Label)));
    }

    void ApplyAspect()
    {
        if (_closing || _disposed) return;
        var ratio = Aspects[_aspect].Ratio;
        _player.AspectRatio = ratio == "fill"
            ? $"{Math.Max(1, (int)Video.ActualWidth)}:{Math.Max(1, (int)Video.ActualHeight)}"
            : ratio;
    }

    void ToggleMute()
    {
        _player.Mute = !_player.Mute;
        MuteButton.Content = _player.Mute ? "" : "";
        Toast(_player.Mute ? "Silenciado" : L.T("Volumen {0}%", _player.Volume));
    }

    void SetVolume(double value)
    {
        Volume.Value = Math.Clamp(value, 0, 150);
        Toast(L.T("Volumen {0}%", (int)Volume.Value));
    }

    void SetChannelPanel(bool open)
    {
        if (open && ChannelList.ItemsSource is null) return;
        if (open == _channelsOpen) return;
        _channelsOpen = open;
        if (open)
        {
            ChannelPanel.Visibility = Visibility.Visible;
            Slide(ChannelMove, TranslateTransform.XProperty, 0, 420);
            Motion.Fade(ChannelPanel, 1, 200);
            ChannelList.SelectedItem = Current.Channel;
            if (Current.Channel is not null) ChannelList.ScrollIntoView(Current.Channel);
            Dispatcher.BeginInvoke(() =>
            {
                ChannelList.Focus();
                if (ChannelList.ItemContainerGenerator.ContainerFromItem(ChannelList.SelectedItem) is ListBoxItem item) item.Focus();
            }, DispatcherPriority.Loaded);
        }
        else
        {
            Slide(ChannelMove, TranslateTransform.XProperty, -450, 320);
            Motion.Fade(ChannelPanel, 0, 220, () =>
            {
                if (!_channelsOpen) ChannelPanel.Visibility = Visibility.Collapsed;
            });
            Overlay.Focus();
        }
        ShowControls();
    }

    static void Slide(Animatable target, DependencyProperty property, double to, int ms)
    {
        if (!Motion.Enabled)
        {
            target.BeginAnimation(property, null);
            ((DependencyObject)target).SetValue(property, to);
            return;
        }
        target.BeginAnimation(property, new DoubleAnimation(to, TimeSpan.FromMilliseconds(ms)) { EasingFunction = Motion.OutStrong });
    }

    /// <summary>Shows the controls at full opacity with no animation (used by the self-test capture).</summary>
    internal void ShowControlsInstant()
    {
        _hideTimer.Stop();
        ControlsLayer.BeginAnimation(OpacityProperty, null);
        TopMove.BeginAnimation(TranslateTransform.YProperty, null);
        BottomMove.BeginAnimation(TranslateTransform.YProperty, null);
        ControlsLayer.Opacity = 1;
        TopMove.Y = BottomMove.Y = 0;
        ControlsLayer.IsHitTestVisible = true;
        _controlsShown = true;
    }

    internal void ShowControls()
    {
        _hideTimer.Stop();
        _hideTimer.Start();
        Overlay.Cursor = null;
        if (_controlsShown) return;
        _controlsShown = true;
        ControlsLayer.IsHitTestVisible = true;
        Motion.Fade(ControlsLayer, 1, 180);
        Slide(TopMove, TranslateTransform.YProperty, 0, 360);
        Slide(BottomMove, TranslateTransform.YProperty, 0, 360);
    }

    void HideControls()
    {
        _hideTimer.Stop();
        var busy = !_player.IsPlaying || _menuOpen || _seeking || _channelsOpen || BottomBar.IsMouseOver || TopBar.IsMouseOver;
        if (busy)
        {
            _hideTimer.Start();
            return;
        }
        _controlsShown = false;
        ControlsLayer.IsHitTestVisible = false;
        Motion.Fade(ControlsLayer, 0, 420);
        Slide(TopMove, TranslateTransform.YProperty, -14, 420);
        Slide(BottomMove, TranslateTransform.YProperty, 18, 420);
        Overlay.Cursor = Cursors.None;
    }

    /// <summary>Keyboard shortcuts; called for keys pressed on the main window and on the overlay.</summary>
    internal void HandleKey(KeyEventArgs e)
    {
        if (_closing || e.Handled || _items.Count == 0) return;
        var channelListFocused = _channelsOpen && ChannelList.IsKeyboardFocusWithin;
        // Typing a channel number on live TV.
        if (Current.IsLive && !channelListFocused && Keyboard.Modifiers == ModifierKeys.None)
        {
            var digit = e.Key is >= Key.D0 and <= Key.D9 ? e.Key - Key.D0 : e.Key is >= Key.NumPad0 and <= Key.NumPad9 ? e.Key - Key.NumPad0 : -1;
            if (digit >= 0)
            {
                TypeDigit(digit);
                e.Handled = true;
                return;
            }
            if (_number.Length > 0 && e.Key is Key.Enter or Key.Escape)
            {
                if (e.Key == Key.Enter) CommitNumber();
                else HideNumber();
                e.Handled = true;
                return;
            }
        }
        switch (e.Key)
        {
            case Key.Space or Key.MediaPlayPause or Key.Play or Key.Pause:
                TogglePause();
                break;
            case Key.F or Key.F11:
                _main.ToggleFullscreen();
                break;
            case Key.Enter when !channelListFocused && Keyboard.Modifiers == ModifierKeys.Alt:
                _main.ToggleFullscreen();
                break;
            case Key.Escape or Key.BrowserBack:
                if (_channelsOpen) SetChannelPanel(false);
                else Close();
                break;
            case Key.Left when !channelListFocused:
                SeekBy(-10_000);
                break;
            case Key.Right when !channelListFocused:
                SeekBy(30_000);
                break;
            case Key.Up when !channelListFocused:
                if (Current.IsLive && _items.Count > 1) Step(-1);
                else SetVolume(Volume.Value + 5);
                break;
            case Key.Down when !channelListFocused:
                if (Current.IsLive && _items.Count > 1) Step(1);
                else SetVolume(Volume.Value - 5);
                break;
            case Key.PageUp or Key.MediaPreviousTrack:
                Step(-1);
                break;
            case Key.PageDown or Key.MediaNextTrack:
                Step(1);
                break;
            case Key.OemPlus or Key.Add or Key.VolumeUp:
                SetVolume(Volume.Value + 5);
                break;
            case Key.OemMinus or Key.Subtract or Key.VolumeDown:
                SetVolume(Volume.Value - 5);
                break;
            case Key.B:
                SetBrightness(Brightness.Value + (Keyboard.Modifiers == ModifierKeys.Shift ? -0.05 : 0.05));
                break;
            case Key.C or Key.L:
                SetChannelPanel(!_channelsOpen);
                break;
            case Key.M or Key.VolumeMute:
                ToggleMute();
                break;
            case Key.A:
                CycleAspect();
                break;
            default:
                return;
        }
        e.Handled = true;
        if (!_closing) ShowControls();
    }

    // ----- UI handlers -----

    void Overlay_MouseMove(object sender, MouseEventArgs e)
    {
        var p = e.GetPosition(Overlay);
        if (Math.Abs(p.X - _lastMouse.X) < 2 && Math.Abs(p.Y - _lastMouse.Y) < 2) return;
        _lastMouse = p;
        ShowControls();
    }

    /// <summary>
    /// A click anywhere but a control (buttons, sliders, the channel list, the retry panel) pauses or resumes,
    /// also on the bars, the titles and the dark gradients.
    /// </summary>
    bool IsOnControl(object source)
    {
        for (var d = source as DependencyObject; d is not null && d != Overlay;
             d = d is Visual ? VisualTreeHelper.GetParent(d) : LogicalTreeHelper.GetParent(d))
        {
            if (d is ButtonBase or Slider or ScrollBar or Thumb or ListBoxItem or TextBoxBase) return true;
            if (d == ChannelPanel) return true;
            if (d == StatusPanel && RetryButton.Visibility == Visibility.Visible) return true;
        }
        return false;
    }

    void Overlay_MouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        if (IsOnControl(e.OriginalSource)) return;
        Overlay.Focus();
        if (_channelsOpen)
        {
            SetChannelPanel(false);
            return;
        }
        if (e.ClickCount == 2)
        {
            // Second click of a double-click: toggle full screen and undo the pause the first click triggered.
            _main.ToggleFullscreen();
            TogglePause();
        }
        else
        {
            TogglePause();
            ShowControls();
        }
    }

    void Overlay_MouseWheel(object sender, MouseWheelEventArgs e)
    {
        if (ChannelPanel.IsMouseOver) return;
        SetVolume(Volume.Value + (e.Delta > 0 ? 5 : -5));
        ShowControls();
    }

    void Seek_PreviewMouseLeftButtonDown(object sender, MouseButtonEventArgs e)
    {
        _seeking = true;
        // A click on the bar itself captures nothing, so the release could land outside it and never seek:
        // the bar keeps the mouse until then (dragging the thumb takes it over, as usual).
        if (Mouse.Captured is null) Seek.CaptureMouse();
    }

    void Seek_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        // While dragging, the clock previews the position under the thumb.
        if (_seeking && _length > 0) TimeText.Text = FormatTime((long)(e.NewValue * _length));
    }

    void Seek_PreviewMouseLeftButtonUp(object sender, MouseButtonEventArgs e)
    {
        if (!_seeking) return;
        if (Seek.IsMouseCaptured) Seek.ReleaseMouseCapture();
        // Let the slider update its value first, then seek.
        Dispatcher.BeginInvoke(() =>
        {
            // By time, not by fraction: libVLC guesses a fraction from the bytes of the file, which in a stream
            // often lands earlier than the place chosen.
            if (!_closing && _player.IsSeekable && _length > 0) SeekTo((long)(Seek.Value * _length));
            _seeking = false;
        }, DispatcherPriority.Input);
    }

    void Brightness_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (_player is null) return;
        _brightness = (float)e.NewValue;
        ApplyBrightness();
    }

    void Brightness_Click(object sender, RoutedEventArgs e) => SetBrightness(1);

    void SetBrightness(double value)
    {
        Brightness.Value = Math.Clamp(Math.Round(value, 2), Brightness.Minimum, Brightness.Maximum);
        Toast(L.T("Brillo {0}%", (int)Math.Round(Brightness.Value * 100)));
    }

    /// <summary>Dims with a black layer over the picture (1 = original picture), which keeps the colours intact.</summary>
    void ApplyBrightness() => Dim.Opacity = 1 - Math.Clamp(_brightness, 0.4f, 1f);

    void Volume_ValueChanged(object sender, RoutedPropertyChangedEventArgs<double> e)
    {
        if (_player is null) return;
        _player.Volume = (int)e.NewValue;
        if (_player.Mute && e.NewValue > 0) ToggleMute();
    }

    void Close_Click(object sender, RoutedEventArgs e) => Close();
    void PlayPause_Click(object sender, RoutedEventArgs e) => TogglePause();
    void Prev_Click(object sender, RoutedEventArgs e) => Step(-1);
    void Next_Click(object sender, RoutedEventArgs e) => Step(1);
    void Back10_Click(object sender, RoutedEventArgs e) => SeekBy(-10_000);
    void Forward30_Click(object sender, RoutedEventArgs e) => SeekBy(30_000);
    void Fullscreen_Click(object sender, RoutedEventArgs e) => _main.ToggleFullscreen();
    void Aspect_Click(object sender, RoutedEventArgs e) => CycleAspect();
    void Mute_Click(object sender, RoutedEventArgs e) => ToggleMute();
    void Channels_Click(object sender, RoutedEventArgs e) => SetChannelPanel(!_channelsOpen);

    void Retry_Click(object sender, RoutedEventArgs e)
    {
        _retries = 0;
        PlayCurrent();
    }

    void ChannelList_MouseDoubleClick(object sender, MouseButtonEventArgs e) => ZapToSelected();

    void ChannelList_KeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key != Key.Enter) return;
        ZapToSelected();
        e.Handled = true;
    }

    void ZapToSelected()
    {
        if (ChannelList.SelectedItem is not Channel channel) return;
        var index = _items.ToList().FindIndex(i => i.Channel == channel);
        if (index < 0 || index == _index) return;
        _index = index;
        _retries = 0;
        PlayCurrent();
    }

    void Audio_Click(object sender, RoutedEventArgs e)
    {
        var menu = new ContextMenu();
        var current = _player.AudioTrack;
        foreach (var track in _player.AudioTrackDescription)
        {
            var id = track.Id;
            var name = track.Name;
            var item = new MenuItem { Header = id < 0 ? L.T("Desactivado") : name, IsChecked = id == current };
            item.Click += (_, _) =>
            {
                _player.SetAudioTrack(id);
                _audioSet = true;
                // Remembered for the next videos.
                if (id >= 0 && KeyOfTrack(TrackType.Audio, id, name) is { Length: > 0 } key)
                {
                    S.Profile.PreferredAudio = key;
                    S.Profiles.Save();
                }
            };
            menu.Items.Add(item);
        }
        if (menu.Items.Count == 0) menu.Items.Add(new MenuItem { Header = L.T("No hay pistas de audio"), IsEnabled = false });
        OpenMenu(menu, (Button)sender);
    }

    void Subs_Click(object sender, RoutedEventArgs e)
    {
        var menu = new ContextMenu();
        var current = _player.Spu;
        foreach (var track in _player.SpuDescription)
        {
            var id = track.Id;
            var name = track.Name;
            var item = new MenuItem { Header = id < 0 ? L.T("Desactivados") : name, IsChecked = id == current };
            item.Click += (_, _) =>
            {
                _player.SetSpu(id);
                _subsSet = true;
                // A forced track is what «off» shows anyway: choosing it means no other subtitles.
                var key = id < 0 || TrackLanguage.IsForced(name) ? TrackLanguage.Off : KeyOfTrack(TrackType.Text, id, name);
                if (key.Length > 0)
                {
                    S.Profile.PreferredSubtitles = key;
                    S.Profiles.Save();
                }
            };
            menu.Items.Add(item);
        }
        if (menu.Items.Count == 0) menu.Items.Add(new MenuItem { Header = L.T("No hay subtítulos en este contenido"), IsEnabled = false });
        menu.Items.Add(new Separator());
        var load = new MenuItem { Header = L.T("Cargar archivo de subtítulos…") };
        load.Click += (_, _) =>
        {
            var dialog = new OpenFileDialog { Filter = L.T("Subtítulos (*.srt;*.ass;*.ssa;*.vtt;*.sub)|*.srt;*.ass;*.ssa;*.vtt;*.sub|Todos (*.*)|*.*") };
            if (dialog.ShowDialog(_overlayWindow ?? Application.Current.MainWindow) == true)
                _player.AddSlave(MediaSlaveType.Subtitle, new Uri(dialog.FileName).AbsoluteUri, true);
        };
        menu.Items.Add(load);
        OpenMenu(menu, (Button)sender);
    }

    void OpenMenu(ContextMenu menu, Button target)
    {
        menu.PlacementTarget = target;
        menu.Placement = PlacementMode.Top;
        menu.Closed += (_, _) => { _menuOpen = false; ShowControls(); };
        _menuOpen = true;
        menu.IsOpen = true;
    }

    // ----- Closing -----

    /// <summary>Closes the player and returns to the screen underneath.</summary>
    internal void Close()
    {
        if (_closing) return;
        _closing = true;
        SaveProgress();
        ReportPlayback(PlaybackStage.Stop);
        if (_instance == this) _instance = null;
        _main.UnmountPlayer(this, animate: true);
        // Stopping a network stream can block; do it off the UI thread and release afterwards.
        var player = _player;
        Task.Run(() => player.Stop()).ContinueWith(_ => Dispatcher.BeginInvoke(Release));
    }

    void Release()
    {
        if (_disposed) return;
        _disposed = true;
        _videoHookSource?.RemoveHook(VideoBackgroundHook);
        _videoHookSource = null;
        if (_instance is null) DownloadManager.I.Suspended = false; // the stream is stopped: the connection is free again
        _hideTimer.Stop();
        _toastTimer.Stop();
        _numberTimer.Stop();
        _sleepTimer.Stop();
        _retryTimer.Stop();
        _liveTimer.Stop();
        _reportTimer.Stop();
        _nowCts?.Cancel();
        _main.FullscreenChanged -= UpdateFullscreenButton;
        S.Settings.Volume = (int)Volume.Value;
        S.SaveSettings();
        var player = _player;
        var media = _media;
        try
        {
            Video.MediaPlayer = null;
            Video.Dispose();
        }
        catch (Exception ex)
        {
            Log.Error("No se pudo liberar la superficie de vídeo", ex);
        }
        Task.Run(() =>
        {
            player.Dispose();
            media?.Dispose();
        });
    }
}
