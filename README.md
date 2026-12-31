# Umbra · IPTV for Windows

**English** · [Español](#español)

Native IPTV and media player for Windows (WPF + VLC). Sign in with your **Xtream Codes** details, an **M3U playlist**, a **Jellyfin / Emby** or **Plex** server, or a **folder / NAS** with your own videos.

> Umbra is only a player. It does not provide any channels or content; you need your own IPTV subscription or playlist.

**Fire TV / Android TV / phones**: there is also an Android version with the same features, made for the remote and, on phones and tablets, for touch (`Umbra-<version>-release.apk` in [Releases](https://github.com/Nogui23/Umbra/releases/latest)). See [android/README.md](android/README.md#english).

**Samsung TV (Tizen)**: there is a web version for Samsung TVs (2018 and later) with Xtream Codes, M3U, Jellyfin / Emby and Plex, played through the TV's own player; downloads, the library and folders / NAS are Android only. You package it and install it from your PC with your own Samsung certificate. See [tizen/README.md](tizen/README.md#english-short).

## Table of contents

- [Download](#download)
- [Requirements](#requirements)
- [Installation](#installation)
- [Usage](#usage)
- [Interface](#interface)
- [Features](#features)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Data and privacy](#data-and-privacy)
- [Project structure](#project-structure)
- [Tests](#tests)
- [Self-test](#self-test)

## Download

Get the latest version from [Releases](https://github.com/Nogui23/Umbra/releases/latest):

- **Windows**: `Umbra-Setup-<version>.exe`. Run it and open Umbra from the Start menu. It needs the [.NET 9 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/9.0) (x64): if it is missing, Windows says so when Umbra opens and offers to download it. A copy installed this way updates itself (see [Features](#features)).
- **Fire TV / Android TV / phones**: `Umbra-<version>-release.apk`. How to install it: [android/README.md](android/README.md#english).
- **Samsung TV**: there is no ready-made file, because each package is signed for one's own TV. See [tizen/README.md](tizen/README.md#english-short).

To build it yourself, read on.

## Requirements

- Windows 10 or 11, 64-bit
- [.NET 9 SDK](https://dotnet.microsoft.com/download/dotnet/9.0) (to build from source)
- [.NET 9 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/9.0) (to run the installed app or a published build)
- Git

LibVLC is installed automatically through NuGet; you do **not** need to install VLC.

## Installation

### Option A: Build from source

1. Clone the repository:

   ```bash
   git clone https://github.com/Nogui23/Umbra.git
   cd Umbra
   ```

2. Check that .NET 9 is installed:

   ```bash
   dotnet --version
   ```

3. Restore dependencies and build:

   ```bash
   dotnet build Umbra.sln -c Release
   ```

4. Run the app:

   ```bash
   dotnet run --project src/Umbra.App/Umbra.App.csproj -c Release
   ```

### Option B: Publish a standalone folder

```bash
dotnet publish src/Umbra.App/Umbra.App.csproj -c Release -o publish
```

Then run `publish\Umbra.exe`. You can copy the `publish` folder anywhere (it needs the .NET 9 Desktop Runtime).

### Option C: Visual Studio

Open `Umbra.sln` in Visual Studio 2022 (17.12 or later) with the **.NET desktop development** workload, set `Umbra.App` as the startup project and press `F5`.

## Usage

1. **Add account**:
   - **Xtream Codes**: server URL (`http://server:port`), username and password.
   - **M3U playlist**: a URL or an `.m3u` file. An XMLTV EPG guide is optional.
   - If you paste a `get.php?username=…&password=…` link, the full Xtream API is used: movie and series details, guide and catch-up.
   - **Jellyfin / Emby**: server address (`http://server:8096`), username and password.
   - **Plex**: your Plex username or email and password (the password only goes to plex.tv to get a token; Umbra keeps the token, not the password), or a token directly.
   - **Folder / NAS**: a folder on this computer or on your NAS (`\\NAS\Videos`). Subfolders are the categories, and files named `Show S01E02` are grouped as series.
2. The app remembers your accounts. Passwords and tokens are encrypted with Windows Data Protection (DPAPI), for your Windows user only. Next time it opens directly on the last account you used.
3. With more than one **profile**, Umbra first asks «Who's watching?».
4. Without any account, Umbra opens on the **Library** of downloaded videos.

## Interface

- **Single window**: the player opens inside the app, on top of the screen you were on, and closing it takes you back.
- **Fullscreen on start**. `F11` toggles fullscreen/windowed (can be disabled in Settings).
- **Monochrome design**: black, white and grays; the only color comes from posters and logos.
- **Spanish or English**: chosen in Settings → Display → Language (or on the sign-in screen) and applied at once, without restarting. Channel, movie and category names are your provider's.
- **Responsive**: the UI scales to the resolution (1024×768 up to 4K) and compacts columns in narrow windows. You can make it larger or smaller in Settings.
- **Animations**: screen transitions, sliding navigation selector, smooth scrolling and fading posters. If Windows has animations turned off, the app does not use them either.

## Features

- **Home**: shortcuts to TV, movies and series, recently watched, favorites and new releases.
- **Live TV**:
  - Categories, search, favorites and recently watched channels.
  - Per-channel program guide and **catch-up** (watch past programs) on supported channels.
- **Movies and series**:
  - Posters, detail pages (synopsis, cast, duration, rating and trailer), favorites and "Continue watching".
  - Seasons and episodes. Watched items are marked and the next episode plays automatically.
- **Global search** across channels, movies and series (`Ctrl+F`).
- **VLC player**:
  - Audio tracks, subtitles (also from file), volume, channel list for zapping and, on live TV, progress of the current program.
  - Picture format: Automatic (the video keeps its own shape, the default), 16:9, 4:3, 21:9 or Fit to screen.
  - Brightness, for watching at night (40 % to 100 %), and playback speed from 0.5× to 2× in movies and series.
  - Sleep timer: 15 to 120 minutes or at the end of the episode; the volume fades out before it stops.
  - On live TV, type a channel number to go to it.
- **Preferred audio and subtitles**: the player remembers the languages you choose and uses them in the next videos (shown and forgotten in Settings → Playback). With subtitles off, a **forced** track in the audio language (only the lines in another language: a sign, a character speaking another language) turns on by itself when the video has one.
- **Profiles**: each person has their own favorites, progress, «Continue watching» and preferred audio and subtitles, and a photo or initial. Locked categories are shared by all profiles, so parental control cannot be skipped by changing profile.
- **Downloads** of movies, episodes or whole seasons to watch offline: queue, pause, resume (an interrupted download goes on where it stopped), 1 to 3 at a time, and a Windows notification when one finishes. Downloaded videos play from disk, without using the connection.
- **Library** with everything downloaded and its details, even without any account. Export what you choose to a `.zip` without any account data, and import it on another computer or on Android.
- **Backup** of favorites, progress, «Continue watching», profiles and settings (Settings → Advanced). It does not include passwords, tokens, list links or the PIN.
- **Parental control**: right-click a category to lock it with a PIN (default PIN is `0000`).
- **Account**: status, expiry date, connections and allowed formats. Content can be refreshed from here, and Home shows the free connections.
- **Settings**: fullscreen, UI size, language, channel format (TS or HLS), network buffer, GPU acceleration, guide time offset, User-Agent, downloads folder and downloads at once, notifications and update checks.
- **Updates**: once a day Umbra asks GitHub for the latest release. If you accept, a copy installed with the installer downloads `Umbra-Setup-<version>.exe` from the release, checks its size and SHA-256, installs it without windows and opens again. A copy built from source only opens the release page. To publish a version, attach the installer (`installer\build.ps1`) and the Android `.apk` to the GitHub release.

## Keyboard shortcuts

| Key | Action |
|---|---|
| F11 | Fullscreen / windowed |
| Esc | Back (closes the player or open detail page) |
| Ctrl+F | Search |
| Space | Pause / resume |
| F, Alt+Enter or double-click on video | Fullscreen / windowed |
| ↑ ↓ (TV) or Page Up / Page Down | Previous / next channel |
| 0–9 | Go to a channel by its number (TV) |
| ← → | −10 s / +30 s (movies and series) |
| C or L | Channel list |
| M | Mute |
| A | Picture format |
| B / Shift+B | Brightness up / down |
| Mouse wheel, + / −, ↑ ↓ (movies and series) | Volume |

## Data and privacy

- Settings, accounts, profiles, favorites and progress: `%APPDATA%\Umbra`
- Downloaded videos: `Videos\Umbra` (can be changed in Settings)
- Cache of the content lists: `%LOCALAPPDATA%\Umbra\cache`
- Error log: `%APPDATA%\Umbra\app.log`. It does not include passwords or stream links.
- Set the `UMBRA_HOME` environment variable to store data and cache in a folder of your choice (portable use or testing).

## Project structure

- `src/Umbra.Core`: clients for Xtream Codes (`player_api.php`), M3U, Jellyfin / Emby, Plex and folders; XMLTV guide, catch-up, storage, profiles, downloads, library, backups and updates.
- `src/Umbra.App`: the WPF interface.
  - `App.xaml`: palette, typography and styles for all controls.
  - `Ui.cs` and `Motion.cs`: adaptive scaling and animations.
  - `MainWindow`: navigation bar, current screen and player layer.
  - `Player/PlayerView`: the player (LibVLCSharp), embedded in the main window.
  - `Views/`: Home, Live, Movies/Series, detail pages, Search, Downloads, Library, Profiles, Account, Settings and sign-in.
- `installer/`: Inno Setup installer (`build.ps1` publishes the app and builds `Umbra-Setup-<version>.exe`).
- `android/`: the Fire TV / Android TV app.
- `tizen/`: the Samsung TV app.
- `tests/`: quality checks of the three apps (see [Tests](#tests)).

The version number is in `Directory.Build.props` and is shared by the three apps; [CHANGELOG.md](CHANGELOG.md) lists what changed in each one.

## Tests

`test.ps1` checks the three apps; run it before every release. GitHub runs the same on every push and pull request (`.github/workflows/tests.yml`), including the Android emulator.

```powershell
.\test.ps1            # Windows, web interface and Android build
.\test.ps1 -Device    # also on the open Android emulator or connected device
.\test.ps1 -Jellyfin  # also the whole Windows and Android apps against Jellyfin
.\test.ps1 -Only web  # one part: windows, web, android, device or jellyfin
```

- **Windows** (`tests/Umbra.Core.Tests`, xUnit): Xtream, M3U, XMLTV guide, downloads, audio and subtitle languages, the English of every text of the app.
- **Web interface** (`tests/web`, Node 22 + jsdom): the Android / Fire TV interface starts and fits every screen (TV, tablet, phone, camera cutout, navigation bar, on-screen keyboard); ES2017 syntax for old TVs; English of every text, also on Samsung TV.
- **Android**: debug build and lint (for instance, calls missing on Android 5.1).
- **Device** (`tests/android/device-layout.mjs`): the debug APK on the emulator at phone, tablet and TV sizes; screenshots in `tests/android/out`.
- **Jellyfin** (`tests/jellyfin`, `tests/windows/jellyfin.ps1`, `tests/android/jellyfin.mjs`): signs in, loads the library, opens a movie and a series, shows the posters and plays a few seconds of a movie, in the Windows app and in the Android app. It uses `tests/jellyfin/fake-server.mjs`, a small server that answers like Jellyfin (also on GitHub). To use your own server, define `JELLYFIN_URL`, `JELLYFIN_USER` and `JELLYFIN_PASSWORD` and run `.\test.ps1 -Jellyfin`: the tests only read, never mark anything as watched, download nothing, and erase the account from the emulator afterwards.
- `tests/fixtures/shared-cases.json`: cases that Windows and Android must answer the same way.

## Self-test

Development self-test (off-screen window, no sound, does not use your saved accounts): walks through every screen, plays a channel and a movie, and leaves screenshots and `report.txt` in the given folder. The last argument is the window size to test.

```bash
publish/Umbra.exe --selftest-xtream http://server:port username password C:\output 1600x900
```

To try the player by hand on a video file, in a normal window: `publish/Umbra.exe --selftest-play C:\video.mkv`.

---

# Español

[English](#umbra--iptv-for-windows) · **Español**

Reproductor IPTV y multimedia nativo para Windows (WPF + VLC). Entras con tus datos de **Xtream Codes**, una **lista M3U**, un servidor **Jellyfin / Emby** o **Plex**, o una **carpeta / NAS** con tus propios vídeos.

> Umbra es solo un reproductor. No ofrece canales ni contenido; necesitas tu propia suscripción IPTV o lista.

**Fire TV / Android TV / móviles**: también hay una versión para Android con las mismas funciones, pensada para el mando y, en móviles y tablets, para el dedo (`Umbra-<versión>-release.apk` en [Releases](https://github.com/Nogui23/Umbra/releases/latest)). Consulta [android/README.md](android/README.md).

**Samsung TV (Tizen)**: hay una versión web para televisores Samsung (de 2018 en adelante) con Xtream Codes, M3U, Jellyfin / Emby y Plex, que usa el reproductor de la propia tele; las descargas, la biblioteca y las carpetas / NAS son solo de Android. Se empaqueta e instala desde el PC con tu propio certificado de Samsung. Consulta [tizen/README.md](tizen/README.md).

## Índice

- [Descarga](#descarga)
- [Requisitos](#requisitos)
- [Instalación](#instalación)
- [Uso](#uso)
- [Interfaz](#interfaz)
- [Funciones](#funciones)
- [Atajos](#atajos)
- [Datos y privacidad](#datos-y-privacidad)
- [Estructura del proyecto](#estructura-del-proyecto)
- [Tests](#tests-1)
- [Autoprueba](#autoprueba)

## Descarga

Descarga la última versión de [Releases](https://github.com/Nogui23/Umbra/releases/latest):

- **Windows**: `Umbra-Setup-<versión>.exe`. Ejecútalo y abre Umbra desde el menú Inicio. Necesita el [.NET 9 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/9.0) (x64): si falta, Windows lo avisa al abrir Umbra y ofrece descargarlo. Una copia instalada así se actualiza sola (consulta [Funciones](#funciones)).
- **Fire TV / Android TV / móviles**: `Umbra-<versión>-release.apk`. Cómo instalarla: [android/README.md](android/README.md).
- **Samsung TV**: no hay un archivo listo para descargar, porque cada paquete se firma para la tele de cada uno. Consulta [tizen/README.md](tizen/README.md).

Para compilarla tú, sigue leyendo.

## Requisitos

- Windows 10 u 11, 64 bits
- [.NET 9 SDK](https://dotnet.microsoft.com/download/dotnet/9.0) (para compilar desde el código)
- [.NET 9 Desktop Runtime](https://dotnet.microsoft.com/download/dotnet/9.0) (para ejecutar la app instalada o una versión publicada)
- Git

LibVLC se instala solo mediante NuGet; **no** hace falta tener VLC instalado.

## Instalación

### Opción A: compilar desde el código

1. Clona el repositorio:

   ```bash
   git clone https://github.com/Nogui23/Umbra.git
   cd Umbra
   ```

2. Comprueba que tienes .NET 9:

   ```bash
   dotnet --version
   ```

3. Restaura las dependencias y compila:

   ```bash
   dotnet build Umbra.sln -c Release
   ```

4. Ejecuta la app:

   ```bash
   dotnet run --project src/Umbra.App/Umbra.App.csproj -c Release
   ```

### Opción B: publicar una carpeta independiente

```bash
dotnet publish src/Umbra.App/Umbra.App.csproj -c Release -o publish
```

Después abre `publish\Umbra.exe`. Puedes copiar la carpeta `publish` a donde quieras (necesita el .NET 9 Desktop Runtime).

### Opción C: Visual Studio

Abre `Umbra.sln` en Visual Studio 2022 (17.12 o posterior) con la carga de trabajo **Desarrollo de escritorio con .NET**, marca `Umbra.App` como proyecto de inicio y pulsa `F5`.

## Uso

1. **Añadir cuenta**:
   - **Xtream Codes**: URL del servidor (`http://servidor:puerto`), usuario y contraseña.
   - **Lista M3U**: una URL o un archivo `.m3u`. La guía EPG en formato XMLTV es opcional.
   - Si pegas un enlace `get.php?username=…&password=…`, se usa la API Xtream completa: fichas de películas, series, guía y catch-up.
   - **Jellyfin / Emby**: dirección del servidor (`http://servidor:8096`), usuario y contraseña.
   - **Plex**: tu usuario o correo de Plex y tu contraseña (la contraseña solo se envía a plex.tv para obtener un token; Umbra guarda el token, no la contraseña), o directamente un token.
   - **Carpeta / NAS**: una carpeta de este equipo o de tu NAS (`\\NAS\Vídeos`). Las subcarpetas son las categorías, y los archivos `Serie S01E02` se agrupan como series.
2. La app recuerda tus cuentas. Las contraseñas y los tokens se guardan cifrados con la protección de datos de Windows (DPAPI), solo para tu usuario. La próxima vez entra directamente a la última cuenta que usaste.
3. Con más de un **perfil**, Umbra pregunta primero «¿Quién está viendo?».
4. Sin ninguna cuenta, Umbra se abre en la **Biblioteca** de vídeos descargados.

## Interfaz

- **Una sola ventana**: el reproductor se abre dentro de la app, encima de la pantalla en la que estabas, y al cerrarlo vuelves a ella.
- **Pantalla completa al abrir**. `F11` cambia entre pantalla completa y ventana (se puede desactivar en Ajustes).
- **Diseño monocromo**: negro, blanco y grises; el único color es el de las carátulas y los logos.
- **Español o inglés**: se elige en Ajustes → Pantalla → Idioma (o en la pantalla de acceso) y cambia al momento, sin reiniciar. Los nombres de canales, películas y categorías son los de tu proveedor.
- **Adaptable**: la interfaz se escala sola a la resolución (de 1024×768 a 4K) y en ventanas estrechas compacta las columnas. En Ajustes puedes hacerla más grande o más pequeña.
- **Animaciones**: transiciones entre pantallas, selector de navegación deslizante, desplazamiento suave y carátulas que aparecen con fundido. Si Windows tiene las animaciones desactivadas, la app tampoco las usa.

## Funciones

- **Inicio**: accesos a TV, películas y series, lo último que has visto, tus favoritos y las novedades.
- **TV en directo**:
  - Categorías, búsqueda, favoritos y canales vistos recientemente.
  - Guía de programación de cada canal y **catch-up** (ver programas ya emitidos) en los canales que lo permiten.
- **Películas y series**:
  - Carátulas, fichas (sinopsis, reparto, duración, nota y tráiler), favoritas y «Seguir viendo».
  - Temporadas y episodios. Se marca lo que ya has visto y el siguiente episodio se reproduce solo.
- **Búsqueda global** en canales, películas y series (`Ctrl+F`).
- **Reproductor VLC**:
  - Pistas de audio, subtítulos (también desde archivo), volumen, lista de canales para hacer zapping y, en directo, el progreso del programa en emisión.
  - Formato de imagen: Automático (el vídeo conserva su forma; es el predeterminado), 16:9, 4:3, 21:9 o Ajustar a la pantalla.
  - Brillo, para ver de noche (del 40 % al 100 %), y velocidad de reproducción de 0,5× a 2× en películas y series.
  - Temporizador de apagado: de 15 a 120 minutos o al terminar el episodio; baja el volumen poco a poco antes de parar.
  - En directo, escribe el número de un canal para ir a él.
- **Audio y subtítulos preferidos**: el reproductor recuerda los idiomas que eliges y los usa en los siguientes vídeos (se ven y se olvidan en Ajustes → Reproducción). Con los subtítulos desactivados, si el vídeo trae una pista **forzada** del idioma del audio (solo las frases en otro idioma: un cartel, un personaje que habla otra lengua), se activa sola.
- **Perfiles**: cada persona tiene sus favoritos, su progreso, su «Seguir viendo», su audio y subtítulos preferidos y una foto o su inicial. Las categorías bloqueadas valen para todos los perfiles, para que el control parental no se salte cambiando de perfil.
- **Descargas** de películas, episodios o temporadas enteras para verlas sin conexión: cola, pausa, reanudar (una descarga cortada sigue donde se quedó), de 1 a 3 a la vez y un aviso de Windows al terminar. Lo descargado se reproduce desde el disco, sin usar la conexión.
- **Biblioteca** con todo lo descargado y sus fichas, incluso sin ninguna cuenta. Exporta lo que elijas a un `.zip` sin ningún dato de tu cuenta e impórtalo en otro equipo o en Android.
- **Copia de seguridad** de favoritos, progreso, «Seguir viendo», perfiles y ajustes (Ajustes → Avanzado). No incluye contraseñas, tokens, enlaces de listas ni el PIN.
- **Control parental**: haz clic derecho sobre una categoría para bloquearla con PIN (el PIN inicial es `0000`).
- **Cuenta**: estado, fecha de caducidad, conexiones y formatos permitidos. Desde aquí también se actualiza el contenido, y en Inicio se ven las conexiones libres.
- **Ajustes**: pantalla completa, tamaño de la interfaz, idioma, formato de los canales (TS o HLS), búfer de red, aceleración por GPU, ajuste horario de la guía, User-Agent, carpeta de descargas y descargas a la vez, avisos y comprobación de actualizaciones.
- **Actualizaciones**: una vez al día Umbra pregunta a GitHub cuál es la última versión. Si aceptas, la copia instalada con el instalador descarga `Umbra-Setup-<versión>.exe` de esa versión, comprueba su tamaño y su SHA-256, lo instala sin ventanas y se vuelve a abrir. Una copia compilada desde el código solo abre la página de la versión. Para publicar una versión, adjunta a la versión de GitHub el instalador (`installer\build.ps1`) y el `.apk` de Android.

## Atajos

| Tecla | Acción |
|---|---|
| F11 | Pantalla completa / ventana |
| Esc | Volver (cierra el reproductor o la ficha abierta) |
| Ctrl+F | Buscar |
| Espacio | Pausa / continuar |
| F, Alt+Intro o doble clic en el vídeo | Pantalla completa / ventana |
| ↑ ↓ (TV) o Re Pág / Av Pág | Canal anterior / siguiente |
| 0–9 | Ir a un canal por su número (TV) |
| ← → | −10 s / +30 s (películas y series) |
| C o L | Lista de canales |
| M | Silenciar |
| A | Formato de imagen |
| B / Mayús+B | Subir / bajar el brillo |
| Rueda del ratón, + / −, ↑ ↓ (películas y series) | Volumen |

## Datos y privacidad

- Ajustes, cuentas, perfiles, favoritos y progreso: `%APPDATA%\Umbra`
- Vídeos descargados: `Vídeos\Umbra` (se puede cambiar en Ajustes)
- Caché de las listas de contenido: `%LOCALAPPDATA%\Umbra\cache`
- Registro de errores: `%APPDATA%\Umbra\app.log`. No incluye contraseñas ni enlaces de los streams.
- Con la variable de entorno `UMBRA_HOME` la app guarda datos y caché en la carpeta que indiques (uso portátil o pruebas).

## Estructura del proyecto

- `src/Umbra.Core`: clientes de Xtream Codes (`player_api.php`), M3U, Jellyfin / Emby, Plex y carpetas; guía XMLTV, catch-up, almacenamiento, perfiles, descargas, biblioteca, copias de seguridad y actualizaciones.
- `src/Umbra.App`: la interfaz WPF.
  - `App.xaml`: paleta, tipografía y estilos de todos los controles.
  - `Ui.cs` y `Motion.cs`: escala adaptable y animaciones.
  - `MainWindow`: barra de navegación, pantalla actual y capa del reproductor.
  - `Player/PlayerView`: el reproductor (LibVLCSharp), integrado en la ventana principal.
  - `Views/`: Inicio, Directo, Películas/Series, fichas, Buscar, Descargas, Biblioteca, Perfiles, Cuenta, Ajustes y acceso.
- `installer/`: instalador de Inno Setup (`build.ps1` publica la app y genera `Umbra-Setup-<versión>.exe`).
- `android/`: la app para Fire TV / Android TV.
- `tizen/`: la app para televisores Samsung.
- `tests/`: pruebas de calidad de las tres apps (ver [Tests](#tests-1)).

El número de versión está en `Directory.Build.props` y lo comparten las tres apps; [CHANGELOG.md](CHANGELOG.md) recoge qué cambia en cada una.

## Tests

`test.ps1` comprueba las tres apps; pásalo antes de cada versión. GitHub hace lo mismo en cada push y pull request (`.github/workflows/tests.yml`), también en el emulador de Android.

```powershell
.\test.ps1            # Windows, interfaz web y compilación de Android
.\test.ps1 -Device    # también en el emulador abierto o el dispositivo conectado
.\test.ps1 -Jellyfin  # también las apps enteras de Windows y Android con Jellyfin
.\test.ps1 -Only web  # una parte: windows, web, android, device o jellyfin
```

- **Windows** (`tests/Umbra.Core.Tests`, xUnit): Xtream, M3U, guía XMLTV, descargas, idiomas de audio y subtítulos, el inglés de cada texto de la app.
- **Interfaz web** (`tests/web`, Node 22 + jsdom): la interfaz de Android / Fire TV arranca y cabe en todas las pantallas (TV, tablet, móvil, notch, barra de navegación, teclado en pantalla); sintaxis ES2017 para las teles antiguas; el inglés de cada texto, también en Samsung TV.
- **Android**: compilación de depuración y lint (por ejemplo, llamadas que no existen en Android 5.1).
- **Dispositivo** (`tests/android/device-layout.mjs`): la APK de depuración en el emulador con tamaños de móvil, tablet y TV; capturas en `tests/android/out`.
- **Jellyfin** (`tests/jellyfin`, `tests/windows/jellyfin.ps1`, `tests/android/jellyfin.mjs`): inicia sesión, carga la biblioteca, abre una película y una serie, muestra los pósters y reproduce unos segundos de una película, en la app de Windows y en la de Android. Usa `tests/jellyfin/fake-server.mjs`, un pequeño servidor que responde como Jellyfin (también en GitHub). Para usar tu propio servidor, define `JELLYFIN_URL`, `JELLYFIN_USER` y `JELLYFIN_PASSWORD` y ejecuta `.\test.ps1 -Jellyfin`: las pruebas solo leen, no marcan nada como visto, no descargan nada y borran la cuenta del emulador al acabar.
- `tests/fixtures/shared-cases.json`: casos que Windows y Android deben responder igual.

## Autoprueba

Autoprueba para desarrollo (ventana fuera de pantalla, sin sonido, no usa tus cuentas guardadas): recorre todas las pantallas, reproduce un canal y una película, y deja capturas y `report.txt` en la carpeta indicada. El último argumento es el tamaño de ventana que se quiere probar.

```bash
publish/Umbra.exe --selftest-xtream http://servidor:puerto usuario clave C:\salida 1600x900
```

Para probar el reproductor a mano con un archivo de vídeo, en una ventana normal: `publish/Umbra.exe --selftest-play C:\video.mkv`.
