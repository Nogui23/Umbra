using System.Diagnostics;
using System.Windows;
using Umbra.Core;

namespace Umbra.App;

/// <summary>Checks, once a day when the app opens, whether a newer version of Umbra has been published.</summary>
static class UpdateNotice
{
    static AppState S => AppState.I;

    /// <summary>The newest version seen published, when it is newer than this copy.</summary>
    public static Version? Newer =>
        Updates.Parse(S.Settings.LatestVersion) is { } latest && latest > Updates.Current ? latest : null;

    /// <summary>What GitHub answered last in this session (with its installer, when it has one).</summary>
    public static Updates.Release? Latest { get; private set; }

    /// <summary>Asks GitHub now and remembers the answer. Throws when it cannot be asked.</summary>
    public static async Task<Updates.Release?> CheckAsync()
    {
        var release = await Task.Run(() => Updates.LatestAsync(CancellationToken.None));
        Latest = release;
        var st = S.Settings;
        st.LastUpdateCheckUtc = DateTime.UtcNow;
        st.LatestVersion = release?.Version.ToString(3) ?? "";
        st.LatestVersionUrl = release?.Url ?? "";
        S.SaveSettings();
        return release;
    }

    /// <summary>On start: checks if it is time, and says so once when a newer version appears.</summary>
    public static async void OnStartup()
    {
        var st = S.Settings;
        if (App.Quiet || !st.CheckUpdates || DateTime.UtcNow - st.LastUpdateCheckUtc < TimeSpan.FromHours(20)) return;
        var known = st.LatestVersion;
        try
        {
            await Task.Delay(TimeSpan.FromSeconds(6)); // after the start, which has more urgent work
            await CheckAsync();
        }
        catch (Exception ex)
        {
            Log.Error("No se pudo comprobar si hay una versión nueva", ex);
            return;
        }
        if (Newer is not { } newer || st.LatestVersion == known) return;
        if (CanInstallItself && Latest?.Setup is not null)
        {
            if (Sheet.Confirm(L.T("Umbra {0} está disponible", newer.ToString(3)),
                    L.T("Se descarga e instala sola: Umbra se cierra un momento y se vuelve a abrir. Tus cuentas, perfiles y descargas se quedan como están."),
                    L.T("Actualizar"), L.T("Más tarde"), "", Latest.Notes))
                await InstallAsync(text => MainWindow.Instance.Toast(text, ""));
        }
        else
        {
            MainWindow.Instance.Toast(L.T("Hay una versión nueva de Umbra: {0}. Está en Ajustes.", newer.ToString(3)), "");
        }
    }

    // ----- Installing it -----

    /// <summary>The AppId of installer\\Umbra.iss, as Windows keeps it among the installed programs.</summary>
    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\{B7A1C3D2-5E64-4F0A-9C21-0A1B2C3D4E5F}_is1";

    /// <summary>
    /// True when this copy was installed with the installer, in the folder it runs from: only then can a newer
    /// installer replace it. A copy built or unzipped by hand just opens the page of the release.
    /// </summary>
    public static bool CanInstallItself { get; } = FindInstallFolder() is { } folder &&
        string.Equals(Path.GetFullPath(folder).TrimEnd('\\'), Path.GetFullPath(AppContext.BaseDirectory).TrimEnd('\\'), StringComparison.OrdinalIgnoreCase);

    static string? FindInstallFolder()
    {
        try
        {
            foreach (var hive in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
            {
                using var key = hive.OpenSubKey(UninstallKey);
                if (key?.GetValue("InstallLocation") is string location && location.Length > 0) return location;
            }
        }
        catch (Exception ex)
        {
            Log.Error("No se pudo saber dónde está instalado Umbra", ex);
        }
        return null;
    }

    static bool _installing;

    /// <summary>
    /// Downloads the installer of the newest version and runs it without windows; it closes Umbra, replaces it and
    /// opens it again. status: what is happening, to show on screen. Errors are shown here.
    /// </summary>
    public static async Task InstallAsync(Action<string> status)
    {
        if (_installing) return;
        _installing = true;
        try
        {
            status(L.T("Buscando la actualización…"));
            var release = Latest is { Setup: not null } known && known.Version > Updates.Current ? known : await CheckAsync();
            if (release is null || release.Version <= Updates.Current)
            {
                status(L.T("Ya tienes la última versión."));
                return;
            }
            if (release.Setup is null)
            {
                Sheet.Warn(L.T("Esta versión no trae instalador"), L.T("Descárgala desde su página de GitHub."));
                OpenPage();
                return;
            }

            var last = -1;
            var progress = new Progress<double>(p =>
            {
                var percent = (int)(p * 100);
                if (percent / 5 == last / 5) return;
                last = percent;
                status(L.T("Descargando la actualización… {0} %", percent));
            });
            var setup = await Task.Run(() => Updates.DownloadSetupAsync(release.Setup, progress, CancellationToken.None));

            status(L.T("Instalando Umbra {0}…", release.Version.ToString(3)));
            var log = Path.Combine(Path.GetTempPath(), "Umbra-update", "install.log");
            // /RELAUNCH: the installer opens Umbra again when it ends (see installer\\Umbra.iss).
            Process.Start(new ProcessStartInfo(setup)
            {
                Arguments = $"/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /CLOSEAPPLICATIONS /RELAUNCH /LOG=\"{log}\"",
                UseShellExecute = true, // so that Windows can ask for permission if it was installed for all users
            });
            Log.Info($"Instalando la versión {release.Version.ToString(3)}");
            MainWindow.Instance.Close();
        }
        catch (System.ComponentModel.Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            // The user said no to the Windows permission prompt.
            status(L.T("Actualización cancelada."));
        }
        catch (Exception ex)
        {
            Log.Error("No se pudo actualizar", ex);
            Sheet.Warn(L.T("No se pudo actualizar"), Errors.Friendly(ex));
        }
        finally
        {
            _installing = false;
        }
    }

    public static void OpenPage()
    {
        var url = S.Settings.LatestVersionUrl;
        if (!url.StartsWith("https://github.com/", StringComparison.OrdinalIgnoreCase)) url = "https://github.com/Nogui23/Umbra/releases";
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (Exception ex) { Sheet.Warn("No se pudo abrir la página", ex.Message); }
    }
}

/// <summary>Windows notifications (the ones that appear at the corner of the screen), for when the app is not in front.</summary>
static class DesktopNotice
{
    static System.Windows.Forms.NotifyIcon? _icon;
    static Action? _onClick;

    /// <summary>True when the user would not see a message inside the app.</summary>
    public static bool AppHidden => Application.Current.MainWindow is not { IsActive: true, WindowState: not WindowState.Minimized };

    public static void Show(string title, string text, Action? onClick = null)
    {
        if (App.Quiet) return;
        try
        {
            if (_icon is null)
            {
                _icon = new System.Windows.Forms.NotifyIcon
                {
                    Icon = Environment.ProcessPath is { } exe ? System.Drawing.Icon.ExtractAssociatedIcon(exe) : null,
                    Text = "Umbra",
                };
                _icon.BalloonTipClicked += (_, _) => Application.Current.Dispatcher.BeginInvoke(() => _onClick?.Invoke());
            }
            _onClick = onClick;
            _icon.Visible = true;
            _icon.ShowBalloonTip(6000, title, text, System.Windows.Forms.ToolTipIcon.None);
        }
        catch (Exception ex)
        {
            Log.Error("No se pudo mostrar el aviso de Windows", ex);
        }
    }

    /// <summary>Removes the icon so it does not stay in the notification area after the app closes.</summary>
    public static void Dispose()
    {
        _icon?.Dispose();
        _icon = null;
    }
}
