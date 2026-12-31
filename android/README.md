# Umbra para Android TV y Fire TV

**Español** · [English](#english)

La versión de Umbra para la tele: las mismas funciones que Umbra 1.4.0 para Windows, pensada para manejarse con el mando. Funciona en **Amazon Fire TV** (Stick, Stick 4K, Cube…) y en cualquier Android TV con Android 5.1 o posterior y procesador ARM. También en **móviles y tablets** Android, en horizontal y con el dedo: es el mismo `.apk`, y en el móvil la interfaz cambia a botones y textos más grandes.

- Cuentas **Xtream Codes**, **listas M3U**, **Jellyfin / Emby**, **Plex** y **carpetas** (del dispositivo, de un USB o de un NAS con `smb://`).
- Directo con guía de programación y catch-up, películas, series, búsqueda, favoritos y «Seguir viendo».
- **Perfiles** con foto, control parental con PIN y audio y subtítulos preferidos.
- **Descargas** para ver sin conexión, y **Biblioteca** que se exporta e importa con el mismo `.zip` que Umbra para Windows.
- **Copia de seguridad** compatible con la de Windows (perfiles, favoritos, progreso y ajustes, sin contraseñas).
- Reproductor VLC: pistas de audio y subtítulos, formato de imagen, velocidad, brillo y temporizador.
- En español e inglés. Se actualiza sola desde las versiones de GitHub.

> Umbra solo es un reproductor. No incluye canales ni contenido: necesitas tu propia suscripción o lista.

## Instalar en un Fire TV

El archivo que se instala es `Umbra-1.4.0-release.apk`. Hay dos formas de hacerlo.

### 1. Activa las opciones de desarrollador (una sola vez)

1. En el Fire TV, ve a **Configuración → Mi Fire TV → Acerca de**.
2. Pulsa **OK** siete veces sobre el nombre del dispositivo (*Fire TV Stick…*) hasta que diga que ya eres desarrollador.
3. Vuelve a **Mi Fire TV → Opciones para desarrolladores**.

### Opción A: con la app Downloader (sin ordenador)

1. Instala **Downloader** (de AFTVnews) desde la tienda de Amazon.
2. En **Opciones para desarrolladores → Instalar aplicaciones desconocidas**, activa **Downloader**.
3. Sube el `.apk` a un sitio con enlace directo, por ejemplo como archivo de una versión de GitHub, y escribe ese enlace en Downloader.
4. Cuando termine la descarga, pulsa **Instalar**. Después Downloader te ofrece borrar el `.apk`; ya no hace falta.

### Opción B: desde el ordenador con ADB

1. En **Opciones para desarrolladores**, activa **Depuración ADB**.
2. Mira la IP del Fire TV en **Mi Fire TV → Acerca de → Red**.
3. En el ordenador, con las [herramientas de plataforma de Android](https://developer.android.com/tools/releases/platform-tools) instaladas:

   ```powershell
   adb connect 192.168.1.50:5555
   ```

   La primera vez el Fire TV pregunta si permites la depuración desde ese ordenador: acepta.

4. Instala (o actualiza, sin perder los datos):

   ```powershell
   adb install -r Umbra-1.4.0-release.apk
   ```

Umbra aparece en **Aplicaciones**. Para tenerla a mano, mantén pulsado el botón de opciones (☰) sobre ella y elige **Mover** o **Añadir a favoritos**.

### Actualizaciones

Umbra busca una versión nueva en GitHub una vez al día al abrirse (o al pulsar *Buscar actualizaciones ahora* en **Ajustes → Actualizaciones**) y pregunta si quieres actualizar. Si aceptas, descarga el `.apk` de esa versión, comprueba su tamaño y su SHA-256 y lo instala:

- **Android 12 o posterior**: se instala sola, sin más pantallas. Android cierra Umbra al terminar y no la deja abrirse sola: aparece el aviso *Umbra se ha actualizado*; tócalo, o ábrela desde el inicio.
- **Fire TV y Android 11 o anterior**: aparece la pantalla del sistema *¿Instalar?* y hay que confirmar una vez. Android no permite saltársela.

La primera vez Android pide permiso para que Umbra instale aplicaciones: actívalo y vuelve a pulsar *Instalar*.

Para que funcione, cada versión de GitHub tiene que llevar el `.apk` de release como archivo adjunto, firmado con la misma clave (ver más abajo).

## Uso con el mando

| Botón | Qué hace |
| --- | --- |
| Flechas y **OK** | Moverse y elegir |
| **Atrás** | Volver; en el reproductor, cerrar |
| **Opciones (☰)** o mantener **OK** | Menú de lo seleccionado: bloquear una categoría, descargar un episodio, borrar una descarga… |
| **Reproducir / Pausa** | Pausar y seguir |
| **Rebobinar / Avanzar** | −10 s / +30 s |
| Arriba / Abajo en directo, sin los controles en pantalla | Canal anterior / siguiente |
| Izquierda / Derecha en una película, sin los controles | −10 s / +30 s |

## Dónde se guardan las cosas

- Ajustes, cuentas, perfiles y progreso: en los datos privados de la app.
- **Descargas**: en `Android/data/io.github.nogui23.umbra/files/Movies/Umbra`, o en el USB si lo eliges en **Ajustes → Descargas**. **Se borran al desinstalar Umbra**: exporta la biblioteca antes si quieres conservarlas.
- Biblioteca exportada y copias de seguridad: en `Download/Umbra`.
- Registro de errores: **Ajustes → Avanzado → Registro**. No incluye contraseñas ni enlaces de los streams.

## Limitaciones

- **Fire OS 8 (Android 11 o posterior)**: para abrir un `.zip` o una copia que Umbra no ha creado (copiados desde Windows, o exportados antes de reinstalar), Umbra necesita el permiso **Acceso a todos los archivos**. El selector de archivos muestra arriba **Permitir ver todos los archivos**, que abre la pantalla del sistema. Si tu Fire TV no la tiene, concédelo desde el ordenador con ADB:

  ```powershell
  adb shell appops set --uid io.github.nogui23.umbra MANAGE_EXTERNAL_STORAGE allow
  ```

  Sin ese permiso, Umbra sigue viendo sus propias exportaciones, las fotos y los vídeos.
- Los vídeos de una cuenta **Carpeta / NAS** se reproducen directamente y no se pueden descargar: ya son archivos tuyos.
- Solo procesadores ARM (todos los Fire TV). La compilación de depuración incluye también x86_64 para el emulador.

## Compilar

Necesitas [Android Studio](https://developer.android.com/studio) (trae el JDK 17) o un JDK 17 con el SDK de Android 34.

```powershell
cd android
.\gradlew.bat assembleDebug     # app\build\outputs\apk\debug\Umbra-<versión>-debug.apk
.\gradlew.bat assembleRelease   # app\build\outputs\apk\release\Umbra-<versión>-release.apk
```

La versión se toma de [Directory.Build.props](../Directory.Build.props), igual que en Windows.

### Clave de firma

La compilación de release se firma con la clave indicada en `android/keystore.properties`:

```properties
storeFile=umbra-release.jks
storePassword=…
keyAlias=umbra
keyPassword=…
```

`keystore.properties` y los `.jks` están en `.gitignore` y **no se suben al repositorio**. Guarda una copia de los dos en un sitio seguro: Android solo deja actualizar una app con la misma clave que la firmó. Si la pierdes, habrá que desinstalar Umbra (y perder sus datos) para instalar una versión firmada con otra clave. Sin `keystore.properties`, el release se firma con la clave de depuración.

### Cómo está hecha

Una actividad nativa en Kotlin con dos capas: abajo, el vídeo de **LibVLC**; encima, un **WebView** transparente con la interfaz (HTML, CSS y JavaScript, la misma base que la versión para Samsung TV). La interfaz habla con la parte nativa a través de `window.UmbraNative`.

- `app/src/main/java/…/umbra/`: actividad, reproductor VLC, descargas en segundo plano, biblioteca `.zip`, carpetas y NAS (SMB), archivos y actualizaciones.
- `app/src/main/assets/www/`: la interfaz.
  - `js/sources.js`, `js/sources-media.js`: Xtream, M3U, XMLTV, Jellyfin, Plex y carpetas.
  - `js/views.js`, `js/downloads.js`, `js/views-android.js`: pantallas.
  - `js/player.js`: controles del reproductor.
  - `js/i18n.js`, `js/i18n-android.js`: textos en inglés.

---

# English

The TV version of Umbra: the same features as Umbra 1.4.0 for Windows, made for a remote control. It runs on **Amazon Fire TV** devices and on any Android TV with Android 5.1 or later and an ARM processor. It also runs on Android **phones and tablets**, held sideways and used by touch: it is the same `.apk`, and on a phone the interface switches to bigger buttons and text.

> Umbra is only a player. It does not provide any channels or content.

## Installing on a Fire TV

1. **Developer options**: go to *Settings → My Fire TV → About* and press **OK** seven times on the device name, then open *My Fire TV → Developer options*.
2. **With Downloader**: install *Downloader* from the Amazon store and turn it on under *Developer options → Install unknown apps*. Then enter a direct link to `Umbra-1.4.0-release.apk`, for example a GitHub release asset.
3. **Or with ADB**: turn on *ADB debugging*, find the IP under *About → Network*, then run `adb connect <ip>:5555` and `adb install -r Umbra-1.4.0-release.apk`.

Updates are checked daily from GitHub releases (*Settings → Updates*) and installed when you accept; the `.apk` is checked against the size and SHA-256 GitHub gives. On Android 12+ it installs by itself (then a notification offers to reopen Umbra); on Fire TV and Android 11 or older the system "Install?" screen asks once. Each release needs the signed release `.apk` attached. The first time, Android asks you to allow Umbra to install apps.

## Building

Run `.\gradlew.bat assembleRelease` in `android` (JDK 17, Android SDK 34). The release is signed with the key named in `android/keystore.properties` (git-ignored). Keep a backup of that file and of the `.jks`: updates must be signed with the same key.

## Limitations

- On Fire OS 8 (Android 11+), opening a `.zip` or backup that Umbra did not write needs **All files access**. The file picker offers it; if the device has no screen for it, run `adb shell appops set --uid io.github.nogui23.umbra MANAGE_EXTERNAL_STORAGE allow`.
- Downloads are deleted when Umbra is uninstalled; export the library first to keep them.
- Videos from a Folder / NAS account are played directly and cannot be downloaded.
