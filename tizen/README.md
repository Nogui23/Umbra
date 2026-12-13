# Umbra para Samsung TV (Tizen)

Versión de Umbra para televisores Samsung. Está hecha y ajustada para el **UE50RU7172UXXH** (serie RU7100 de 2019,
Tizen 5.0), y debería funcionar igual en cualquier Samsung de 2018 en adelante.

La app de Windows (WPF + VLC) no puede ejecutarse en una tele: los televisores Samsung solo admiten aplicaciones web.
Por eso esta carpeta contiene un port completo a HTML/JavaScript que reutiliza la misma lógica (Xtream Codes, M3U,
XMLTV, Jellyfin / Emby, Plex, favoritos, progreso, control parental) y usa el reproductor del televisor (**AVPlay**)
en lugar de VLC.

El código web es el mismo que el de la app de Android TV / Fire TV (`android/app/src/main/assets/www`), salvo el
reproductor (AVPlay en lugar de VLC), las teclas del mando de Samsung y los Ajustes. Lo que en Android depende de la
parte nativa de la app (descargas, carpetas, actualizaciones…) aquí queda desactivado: ver
[Diferencias con la versión de Android](#diferencias-con-la-versión-de-android).

La versión es la de Umbra (`Directory.Build.props` en la raíz del repositorio): `build.ps1` la escribe en el
`config.xml` del paquete, igual que hace Gradle con la app de Android.

> Umbra es solo un reproductor. No ofrece canales ni contenido; necesitas tu propia suscripción IPTV o lista.

## Qué incluye

- Acceso con **Xtream Codes**, con el enlace de una **lista M3U** (guía XMLTV opcional), con un servidor
  **Jellyfin / Emby** (usuario y contraseña) o con **Plex** (usuario y contraseña de Plex, con código de verificación
  en dos pasos si lo usas, o un token; sin dirección se usa el primer servidor de tu cuenta que responda). Varias
  cuentas. Las películas y series de Jellyfin, Emby y Plex se reproducen tal como están guardadas, sin convertir, y
  Jellyfin / Emby recibe el progreso de lo que ves.
- **Inicio**, **TV en directo** (categorías, guía de cada canal, catch-up), **Películas**, **Series**, **Buscar**,
  **Cuenta** y **Ajustes**, en español o inglés.
- **Perfiles**: cada persona tiene sus favoritos, su progreso, su «Seguir viendo» y su audio y subtítulos
  preferidos. Con más de un perfil la app empieza con «¿Quién está viendo?»; se cambia desde el perfil del menú
  lateral y se gestionan en Ajustes → Perfiles. Las categorías bloqueadas valen para todos los perfiles.
- Favoritos, «Seguir viendo» (películas y series, con el episodio por el que vas), episodios vistos y siguiente
  episodio automático. Mantén pulsado OK sobre algo de «Seguir viendo» para quitarlo, o «Limpiar» para vaciarlo.
- Audio y subtítulos preferidos: el idioma que eliges en el reproductor se aplica solo en los siguientes vídeos.
  Los subtítulos forzados (solo las frases en otro idioma) se activan solos si la tele da el nombre de la pista.
- Temporizador de apagado (15 a 120 minutos o al terminar el vídeo) y conexiones libres de la cuenta en Inicio.
- **Brillo** del reproductor (del 40 al 100 %, para ver de noche) y formatos de imagen Automático, 16:9, 4:3, 21:9 y
  Ajustar a la pantalla. Los vídeos empiezan en Automático, con su forma original, como en Windows y Android.
- **Ajustes** también desde la pantalla de cuentas, sin entrar en ninguna (por ejemplo, para cambiar el idioma).
- Control parental con PIN (inicial `0000`).
- Reproductor con lista de canales para hacer zapping, pistas de audio, subtítulos, formato de imagen y
  reanudación.

### Diferencias con la versión de Android

Lo que la app de Android hace con su parte nativa y no tiene equivalente en una app web de Samsung:

- **Descargas y Biblioteca**: una app web de la tele no puede guardar vídeos para verlos sin conexión.
- **Carpeta o NAS**: no puede listar carpetas, memorias USB ni carpetas compartidas (SMB) de la red.
- **Actualizaciones desde la app**: una app de desarrollo solo se instala desde el PC; para actualizar, vuelve a
  ejecutar `build.ps1` con la nueva versión.
- **Copia de seguridad** (exportar / importar), **foto de perfil** y **registro**: necesitan elegir y guardar archivos.
- **Velocidad de reproducción** y **bajada suave del volumen** al final del temporizador: AVPlay no cambia la
  velocidad con sonido ni tiene volumen propio (solo el de la tele). Con el reproductor del navegador sí aparecen.
- **Búfer de red** configurable y contraseñas cifradas con el almacén de claves de Android.

### Diferencias con la versión de Windows

- Todo se maneja con el mando; no hay ratón ni atajos de teclado.
- La lista M3U tiene que ser un **enlace** (`http://` o `https://`); no se pueden elegir archivos.
- Los formatos que se reproducen son los que admite el televisor. En este modelo **no hay audio DTS**: una película
  con solo pista DTS se verá sin sonido. H.264, HEVC (también 4K), AAC, AC3 y E-AC3 funcionan.
- No hay tráiler ni carga de subtítulos desde archivo. El volumen es el de la tele.
- Las guías XMLTV comprimidas (`.gz`) solo funcionan si el servidor las entrega descomprimidas.
- Las contraseñas se guardan en el almacenamiento privado de la app en la tele, sin cifrar.

## Mando

| Botón | Acción |
|---|---|
| Flechas / OK | Moverse y elegir |
| Volver | Atrás (en el menú lateral, salir de la app) |
| OK sobre un campo de texto | Abre el teclado de la tele |
| Mantener OK sobre un canal | Añadir o quitar de favoritos |
| Mantener OK sobre una categoría | Bloquear o desbloquear con PIN |
| Tools (si el mando lo tiene) | Lo mismo que mantener OK |

En el reproductor:

| Botón | Acción |
|---|---|
| ↑ ↓ o CH + / − | Canal anterior / siguiente (TV en directo) |
| OK | Lista de canales (directo) o controles (películas y series) |
| ← → | −10 s / +30 s (películas y series); en directo, muestra los controles |
| Números | Ir al canal con ese número |
| Play / Pausa, ⏪ ⏩, Stop | Pausa, retroceder / avanzar, cerrar |
| Rojo / Verde / Amarillo / Azul | Formato de imagen / Lista de canales / Audio / Subtítulos |
| Tools (si el mando lo tiene) | Todas las opciones: canales, audio, subtítulos, imagen, brillo, temporizador |
| Info | Muestra los controles |
| Volver | Oculta los controles o cierra el reproductor |

## Instalar en la tele

Samsung no permite instalar apps propias desde un USB: hay que enviarlas desde el PC con **Tizen Studio**, firmadas
con un certificado que incluya tu tele. Es gratis; se hace una vez y lleva unos 20 minutos.

### 1. Preparar el PC

Vale cualquiera de las dos opciones; `build.ps1` detecta la que tengas.

- **Extensión «Tizen» de Visual Studio Code** (la más ligera). Trae su propio Device Manager y Certificate
  Manager, que se abren desde el panel de la extensión.
- **[Tizen Studio](https://developer.tizen.org/development/tizen-studio/download)** (versión con IDE). En su
  **Package Manager** instala *Tizen SDK tools* (pestaña *Main SDK*) y *TV Extensions* y *Samsung Certificate
  Extension* (pestaña *Extension SDK*).

### 2. Activar el modo desarrollador en la tele

1. La tele y el PC deben estar en la misma red.
2. En la tele abre **Apps**, y con el mando escribe **1 2 3 4 5** (en el mando sin números: botón `123` y luego
   los dígitos). Aparece la ventana *Developer mode*.
3. Ponlo en **On**, escribe la **IP de tu PC** y acepta.
4. Apaga la tele manteniendo pulsado el botón de encendido unos segundos (reinicio completo) y vuelve a encenderla.
   En Apps verás el aviso *Developer mode*.
5. Apunta la IP de la tele: *Ajustes → General → Red → Estado de red → Config. IP*.

### 3. Crear el certificado

Los pasos son los mismos en Tizen Studio y en la extensión de VS Code.

1. Abre **Device Manager** → *Remote Device Manager* → **+**, añade la IP de la tele (puerto `26101`) y activa la
   conexión. La tele debe aparecer como conectada.
2. Abre **Certificate Manager** → **+** → **Samsung** → **TV**.
3. Crea un perfil nuevo (por ejemplo `UmbraTV`) y un *author certificate* nuevo **rellenando el nombre del
   autor**, e inicia sesión con tu [cuenta Samsung](https://account.samsung.com) cuando lo pida.
4. En *distributor certificate* deja el nivel **Public** y pon el **DUID** de la tele. El DUID es un código de
   13 letras y números, **no el modelo** (`UE50RU7172UXXH` no vale). Si no se rellena solo, se obtiene así con la
   tele conectada (el `sdb.exe` de la extensión está en
   `%USERPROFILE%\.tizen-extension-platform\server\sdktools\data\tools`; el de Tizen Studio, en
   `C:\tizen-studio\tools`):

   ```powershell
   sdb shell 0 getduid
   ```

5. Termina el asistente y deja ese perfil marcado como activo (✓).

### 4. Empaquetar e instalar

En PowerShell, desde la carpeta del repositorio:

```powershell
.\tizen\build.ps1 -TvIp 192.168.1.50
```

(cambia la IP por la de tu tele). El script crea `tizen\dist\Umbra.wgt` (con la versión de
`Directory.Build.props`), lo instala y abre la app. Después la tienes en **Apps** como cualquier otra. Para
actualizarla, ejecuta lo mismo con la nueva versión: se instala encima y conserva cuentas, favoritos y progreso
mientras el certificado sea el mismo.

> El `.wgt` va firmado con **tu** certificado, que solo vale para las teles cuyo DUID incluye. Un `.wgt` hecho por
> otra persona no se instala en tu tele: cada uno tiene que empaquetarlo con su propio certificado.

Sin `-TvIp` solo crea el paquete. Si las herramientas no están en su carpeta habitual, añade
`-TizenStudio <carpeta>`; si tienes varios perfiles de certificado, `-CertProfile <nombre>`.

Con Tizen Studio también puedes hacerlo desde el IDE: *File → Import → Tizen → Tizen Project* sobre la carpeta
`tizen`, y luego *Run As → Tizen Web Application* con la tele conectada.

### Problemas habituales

| Síntoma | Causa |
|---|---|
| `sdb connect` no conecta | Modo desarrollador apagado, IP del PC mal escrita en la tele, o cortafuegos bloqueando el puerto 26101 |
| La instalación falla con error de certificado o de firma (`Check certificate error`, `Invalid format of certificate`) | El certificado no es de tipo **Samsung**, o en el campo DUID no está el DUID real de la tele (por ejemplo, se escribió el modelo). Crea el certificado de nuevo |
| La app desaparece al cabo de un tiempo | En algunos firmwares las apps de desarrollo caducan; vuelve a ejecutar el script |
| Un canal o una película no abre | La app prueba sola varias formas de conectar (la otra dirección del servidor, TS / HLS, el reproductor del navegador). Si ninguna funciona, bajo el mensaje aparece una línea **Detalle** con el error real: `TIMEOUT` es que el servidor no contesta, `PLAYER_ERROR_CONNECTION_FAILED` que rechaza la conexión y `PLAYER_ERROR_NOT_SUPPORTED_FILE` / `_FORMAT` que la tele no admite ese vídeo |
| Todo carga pero ningún vídeo abre (`TIMEOUT`, `Unknown error`) y en el PC sí funciona | El DNS que usa la tele no responde y cada dominio nuevo tarda más de lo que espera el reproductor. Pon uno a mano: *Ajustes → General → Red → Estado de red → Config. IP → Config. DNS → Introducir manualmente* → `8.8.8.8` |
| Vídeo sin sonido | La pista de audio es DTS, que este televisor no decodifica; prueba otra pista con el botón amarillo |

## Probar en el PC

La interfaz se puede abrir en Chrome o Edge sirviendo la carpeta por HTTP:

```powershell
npx http-server tizen -p 8080
```

Sirve para ver las pantallas y la navegación con las flechas, Enter y Esc. Dos límites: el navegador aplica CORS,
así que la mayoría de servidores IPTV rechazarán las peticiones (en la tele no ocurre; Jellyfin, Emby y Plex sí
suelen permitirlas), y sin AVPlay el vídeo usa el reproductor del navegador, que no admite MPEG-TS.

## Estructura

- `config.xml`: manifiesto de la app Tizen (permisos, identificador). La versión la pone `build.ps1`.
- `index.html`, `css/app.css`, `css/media.css`: página única, maquetada para 1920×1080.
- `js/core.js`: utilidades, almacenamiento (`localStorage` e IndexedDB) y peticiones HTTP.
- `js/platform.js`: sustituye al puente nativo de Android (`native.js`); da la versión y el modelo de la tele.
- `js/sources.js`: cliente Xtream Codes, lector M3U y guía XMLTV (port de `src/Umbra.Core`).
- `js/sources-media.js`: Jellyfin / Emby y Plex.
- `js/state.js`: ajustes, cuentas, favoritos, progreso y control parental.
- `js/ui.js`: navegación con el mando, listas virtuales, diálogos y teclado numérico del PIN.
- `js/player.js`: reproductor (AVPlay en la tele, `<video>` en el navegador).
- `js/views.js`: pantallas y Ajustes. `js/i18n.js`, `js/i18n-media.js`: textos en inglés. `js/main.js`: arranque.

Al cambiar el código web de Android, los archivos compartidos se pueden comparar con
`git diff --no-index android/app/src/main/assets/www/js tizen/js`: las diferencias que debe haber son las marcadas
como de Samsung TV / Tizen en los comentarios.

El código es JavaScript ES2017 sin compilar ni dependencias: el motor web de Tizen 5.0 es Chromium 63.

---

## English (short)

Umbra for Samsung TVs (built for the 2019 RU7100 series, Tizen 5.0; any 2018+ model should work). It is a full
HTML/JavaScript port of the Windows app that plays through the TV's AVPlay engine, with the same web code as the
Android TV app: Xtream Codes, M3U, Jellyfin / Emby and Plex. Downloads, the library, folders / NAS, in-app updates
and backups need the Android app's native side and are not available here. The package version comes from
`Directory.Build.props`. To install it you need Tizen
Studio with the TV and Samsung Certificate extensions, developer mode enabled on the TV (Apps → type `12345`), a
Samsung certificate profile that contains your TV's DUID, and then:

```powershell
.\tizen\build.ps1 -TvIp <tv-ip>
```
