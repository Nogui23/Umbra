# Registro de versiones

Todos los cambios de Umbra, de la versión más nueva a la más antigua.

Las versiones siguen [versionado semántico](https://semver.org/lang/es/): `mayor.menor.parche`.
Sube el **parche** para correcciones, la **menor** para funciones nuevas y la **mayor** cuando algo deja de funcionar como antes (por ejemplo, datos guardados que no se pueden leer).

El número está en [Directory.Build.props](Directory.Build.props) y aparece en Ajustes, al final de la página.

## [Sin publicar]

_Nada todavía._

## [1.4.0] - 2026-12-31

### Nuevo

- **Diseño propio para móviles Android**: en un móvil, en horizontal, la interfaz deja de ser la de la tele en pequeño. Los textos se leen sin acercarse y los botones tienen tamaño para el dedo. El menú pasa a iconos con el nombre debajo, y las pantallas aprovechan todo el ancho. Fire TV, Android TV y las tablets siguen igual.
- **Reproductor para móviles**: pausa, saltos y anterior o siguiente van grandes en el centro de la pantalla, y las demás opciones, en una fila abajo.
- **Inicio de sesión sin arrastrar en el móvil**: los campos van en dos columnas y «Conectar» está arriba, donde el teclado no lo tapa.

### Cambiado

- **Icono nuevo**: el gato sustituye a la luna en Windows, Android, Fire TV y Samsung. En Android 8 o posterior el icono toma la forma que use tu móvil.

### Corregido

- **Android: la pausa con el dedo**: tocar justo el dibujo del botón de pausa pausaba y reanudaba a la vez.
- **Android: cámara frontal y barras del sistema**: la interfaz ya no queda debajo de la cámara ni de una barra de navegación que no se oculta.
- **Fire OS 5 (Android 5.1)**: los avisos de las descargas y de las actualizaciones usaban una función que ese sistema no tiene y podían cerrar la app.

## [1.3.1] - 2026-12-15

### Cambiado

- **Ajustes → Actualizaciones va primero**: arriba del todo se ve la versión instalada («Umbra 1.3.1»), lo que encontró la última comprobación («Es la última versión», con la fecha, o «Hay una versión nueva») y un botón «Buscar actualizaciones». En Windows y en Android.

### Corregido

- **Android: «Actualización cancelada» sin explicación**: cuando Android cancela la instalación (su propia confirmación o un aviso de Play Protect cerrado sin instalar), Umbra explica qué hacer para instalarla y lo apunta en el registro con el motivo que da Android.

## [1.3.0] - 2026-12-15

### Nuevo

- **Ver novedades antes de actualizar**: el aviso de una versión nueva tiene un botón «Ver novedades» con la lista de cambios que trae (las notas de la versión en GitHub). En Windows se despliega dentro del mismo aviso, y en Ajustes → Actualizaciones hay un botón «Novedades». En Android se abre aparte, se recorre con las flechas del mando o con el dedo, y «Volver» lleva otra vez a la pregunta. «Buscar actualizaciones» en Ajustes las muestra igual, con formato (antes salía el texto en bruto, cortado).
- **Reproductor táctil en Android**: la barra de avance se toca y se arrastra con el dedo; la imagen salta al soltarla y mientras tanto se ve el tiempo elegido. Tocar la pantalla fuera de los botones pausa o reanuda la película; con la lista de canales abierta, la cierra.
- **Windows: pausar con un clic en cualquier sitio** del reproductor que no sea un control, también sobre la barra de abajo, el título o las zonas oscuras (antes solo en el centro de la imagen). Los botones, las barras de tiempo, volumen y brillo, la lista de canales y el aviso de error no pausan. El doble clic sigue poniendo la pantalla completa.

### Corregido

- **Icono de la pausa**: con el vídeo en pausa, el círculo del centro muestra ▶ (reanudar), como el botón, en vez del símbolo de pausa, que parecía decir que estaba parado. En Windows, Android y Samsung.
- **Android: imágenes de servidores de casa**: los carteles y logos de Jellyfin, Emby o Plex servidos por `http` en la red local, o con un certificado que el dispositivo no reconoce, se vuelven a pedir a través de la app cuando fallan, en vez de quedarse con la inicial.

## [1.2.1] - 2026-12-13

### Corregido

- **Android en tablets y móviles**: la interfaz ya no se sale de la pantalla ni corta contenido por los bordes. Se ajusta de nuevo cada vez que cambia el tamaño de la ventana (al girar a horizontal, al ocultarse las barras del sistema, con la cámara frontal o en pantalla dividida) y queda centrada en pantallas que no son 16:9.

## [1.2.0] - 2026-12-12

### Nuevo

- **Umbra para Fire TV y Android TV** (`Umbra-<versión>-release.apk`), con las mismas funciones que la versión de Windows y pensada para el mando: Xtream, M3U, Jellyfin, Plex y carpetas o NAS; perfiles; descargas; y biblioteca y copia de seguridad compatibles con Windows. Cómo instalarla y compilarla: [android/README.md](android/README.md).
- **Actualizaciones automáticas**: una vez al día se consulta a GitHub la última versión publicada (se puede desactivar). Cuando hay una nueva, Umbra pregunta si quieres actualizar y, si aceptas, la descarga, comprueba que ha llegado entera (tamaño y SHA-256) y la instala. En Windows lo hace sin ventanas y se vuelve a abrir sola (solo en copias instaladas con el instalador; las compiladas desde el código abren la página de la versión). En Android 12 o posterior se instala sin más pantallas y un aviso permite volver a abrirla. En Fire TV, Android pide confirmar una vez.
- **Brillo en el reproductor**, pensado para ver de noche: un control junto al volumen (40 % a 100 %) y las teclas **B** / **Mayús+B**. Oscurece la imagen con una capa negra, sin alterar los colores.
- **Formato de imagen «Ajustar a la pantalla»**: el vídeo llena la ventana y se adapta si cambia de tamaño. Se elige con la tecla **A**; los vídeos empiezan en «Automático», con su forma original.
- **Los vídeos tardan menos en abrirse**: el reproductor se prepara al arrancar la app en vez de al pulsar reproducir.

- **Perfiles**, comunes a todas las listas y a la Biblioteca: cada persona tiene sus favoritos, su progreso, su «Seguir viendo» y su audio y subtítulos preferidos, sin mezclarse con los demás.
  - Con más de un perfil, la app empieza con «¿Quién está viendo?».
  - Arriba a la derecha se ve el perfil en uso; al pulsarlo se cambia de perfil o se gestionan.
  - Cada perfil puede tener una **foto propia** (JPG o PNG, recortada en círculo) o su inicial sobre un color.
  - Las categorías bloqueadas se comparten entre los perfiles de una lista, para que el control parental no se salte cambiando de perfil.
  - Lo que había antes pasa al primer perfil, «Principal», sin perder nada. La copia de seguridad guarda todos los perfiles con sus fotos.

- **Audio y subtítulos preferidos**: el reproductor recuerda el idioma de audio y de subtítulos (o subtítulos desactivados) que eliges y lo aplica solo en los siguientes vídeos. Se ve y se olvida en Ajustes → Reproducción.
- **Subtítulos forzados**: con los subtítulos desactivados (o sin ellos en tu idioma), si el vídeo trae una pista forzada del idioma del audio («Forzados», «Forced»…), se activa sola y muestra solo las frases en otro idioma: un cartel, un personaje que habla otra lengua. En la versión de Samsung depende de que la tele dé el nombre de la pista.
- **Series en «Seguir viendo»**: aparecen junto a las películas con el episodio por el que vas («T2 E5»); al acabar un episodio pasa al siguiente y la serie sale al terminar el último. Lo más reciente va primero.
- **Cambiar de canal escribiendo el número** en directo (teclado o teclado numérico): salta tras una pausa corta o con Intro, también a canales de otra categoría.
- **Velocidad de reproducción** de 0,5× a 2× en películas y series; se mantiene en los siguientes vídeos mientras el reproductor sigue abierto.
- **Temporizador de apagado**: 15 a 120 minutos o «al terminar este episodio»; baja el volumen poco a poco y pausa (en directo, detiene el canal para liberar la conexión).
- **Copia de seguridad** de favoritos, progreso, «Seguir viendo» y ajustes (Ajustes → Avanzado). Sin contraseñas, tokens, enlaces de listas ni el PIN; al importarla se une con lo que ya hay.
- **Aviso de Windows** cuando termina una descarga con la app minimizada o detrás de otras ventanas (se puede desactivar).

### Corregido

- **Barra de avance**: al soltarla o al saltar ±10/30 s, el vídeo va al punto elegido y la barra se queda ahí mientras carga; antes a veces volvía atrás y el salto no se hacía bien.
- **Windows**: con la imagen en «Automático», las franjas a los lados o arriba y abajo son siempre negras (a veces salían blancas).
- **Cuentas de carpeta**: los títulos ya no pierden el paréntesis final («Película (2023)» salía como «Película (2023»).
- **Android**: Jellyfin, Emby y Plex ven el nombre real del aparato (antes, «Fire TV» en todos), y los textos dicen «este dispositivo» en vez de «el Fire TV».

### Seguridad

- Las descargas y los `.zip` importados solo se guardan con extensiones de vídeo: un proveedor o un `.zip` no pueden dejar un programa (`.exe`, `.lnk`…) en la carpeta de descargas.
- Importar un `.zip` de biblioteca comprueba que cada archivo no ocupe más de lo que declara (archivos «bomba») y que las carátulas sean imágenes de verdad.
- Las carátulas de una descarga solo se copian del disco cuando el vídeo viene de una carpeta o NAS; un proveedor en línea no puede hacer que se copie (y luego se exporte) un archivo privado del equipo.
- Una copia de seguridad ya no puede cambiar la página que abre «Ver novedades», ni crear cuentas de carpeta con rutas de dispositivo, ni traer fotos que no sean PNG; los ajustes fuera de rango se corrigen y los archivos de más de 64 MB se rechazan.
- El tráiler de una película solo abre páginas web (http/https).
- Los nombres reservados de Windows (`CON`, `NUL`, `COM1`…) ya no rompen una descarga.

## [1.1.0] - 2026-11-16

### Nuevo

- **Descargas** de películas y episodios para verlos sin conexión:
  - Botón «Descargar» en la ficha de cada película y en cada episodio, y «Descargar temporada».
  - Pantalla Descargas con cola, pausa, reanudar y eliminar; las descargas cortadas siguen desde donde se quedaron.
  - Tiempo estimado restante y velocidad.
  - Ajustes: carpeta de descargas, descargas a la vez (1 a 3) y, opcional, reconectar cuando el servidor frena la descarga.
  - Si la cuenta no tiene conexiones libres, las descargas se pausan mientras ves un vídeo.
  - Lo descargado se reproduce desde el disco, sin usar la conexión.
- **Biblioteca** con todo lo descargado:
  - Películas y series con su ficha (sinopsis, reparto, carátula y fondo) guardada en el disco.
  - Se abre sin entrar en ninguna cuenta: es la primera pantalla cuando no hay ninguna abierta.
  - **Exportar** lo que elijas a un `.zip` sin ningún dato de tu cuenta, e **importar** ese `.zip` en otro equipo.
  - Ajustes desde la propia biblioteca, mostrando solo los que le afectan cuando no hay listas añadidas.
- **Nuevas fuentes de contenido**:
  - **Jellyfin y Emby** (servidor, usuario y contraseña).
  - **Plex**, con usuario y contraseña (se guarda solo el token) o directamente con el token.
  - **Carpeta o NAS**: los vídeos de una carpeta del equipo o compartida; los archivos `Serie S01E02` se agrupan como series.
- **Conexiones libres** de la cuenta en la pantalla de inicio.
- **Limpiar «Seguir viendo»**: quitar una película (clic derecho) o vaciarlo entero, y «Quitar de «Seguir viendo»» en la ficha.

### Corregido

- Las descargas fallaban con «error 302» cuando el proveedor redirige el archivo de https a http.
- La carátula de una descarga en curso se recargaba sin parar.
- El mensaje de biblioteca vacía salía pegado a la izquierda.

## [1.0.0] - 2026-11-14

Primera versión.

- Cuentas **Xtream Codes** y listas **M3U** (con guía XMLTV opcional), guardadas cifradas con DPAPI.
- **TV en directo** con categorías, favoritos, guía de programación y catch-up.
- **Películas y series** con fichas, temporadas, «Seguir viendo» y siguiente episodio automático.
- Búsqueda global, control parental con PIN, estado de la cuenta y ajustes.
- Reproductor VLC integrado en la ventana, interfaz adaptable, en español e inglés.

[Sin publicar]: https://github.com/Nogui23/Umbra/compare/v1.3.1...HEAD
[1.3.1]: https://github.com/Nogui23/Umbra/compare/v1.3.0...v1.3.1
[1.3.0]: https://github.com/Nogui23/Umbra/compare/v1.2.1...v1.3.0
[1.2.1]: https://github.com/Nogui23/Umbra/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/Nogui23/Umbra/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/Nogui23/Umbra/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/Nogui23/Umbra/releases/tag/v1.0.0
