# MatTube

Reproductor de YouTube sin anuncios para **Windows**, **Android** y **Android TV / Fire TV**, pensado para uso personal y para compartir con conocidos.

## App Android / Fire TV (APK)

- Descarga directa del APK: https://github.com/mterreror/MatTube/releases/latest/download/MatTube.apk
- Release `v0.5.21`: https://github.com/mterreror/MatTube/releases/tag/v0.5.21 (assets `MatTube.apk` y `MatTube-v0.5.21.apk`). Al compilar localmente queda en `android/MatTube.apk` (no se versiona en git).
- **Código de Downloader**: `6014415` · enlace corto: http://aftv.news/6014415 (descarga directa del APK; escribe el código en Downloader y pulsa Go). Descarga directa: https://github.com/mterreror/MatTube/releases/latest/download/MatTube.apk
- **Instructivo en PDF**: [`docs/MatTube-Instructivo.pdf`](docs/MatTube-Instructivo.pdf).
- Funciona en teléfonos, tabletas, Android TV y Fire TV (Android 5.1 / Fire OS 5 o superior, `minSdk 22`). Un solo APK: interfaz vertical y horizontal responsive, y navegación con control remoto (D-pad) en TV.
- Qué incluye: búsqueda, reproducción sin anuncios (NewPipeExtractor v0.27.2 + ExoPlayer 2.19.1, video+audio por separado), pantalla de reproducción con controles táctiles/remoto, cola con anterior/siguiente, autoavance y Reproducción automática (toggle en el reproductor y en Ajustes: al terminar pasa al siguiente y al final de la cola vuelve a empezar; el siguiente video se precarga ~30 s antes del final para cambiar de pista sin pausa), canales y suscripciones locales, playlists por enlace, **Cuenta de Google opcional** (Ajustes → Cuenta de Google: inicio de sesión con tu cuenta en la página de Google dentro de la app, estilo escritorio, para traer tus playlists incluidas «Ver más tarde» y las guardadas de otros canales, y tus suscripciones; alternativa «Usar código de Google»), historial local, calidad por defecto 720p estable o fija (1080p/720p/480p/360p).
- **Segundo plano y pantalla apagada**: la reproducción sigue con la pantalla apagada o desde otra app mediante un servicio en primer plano con MediaSession, notificación con controles y wake lock (el video se pausa y sigue el audio).
- Versión visible debajo del nombre (`v0.5.21`) en la barra lateral, la cabecera y Ajustes.
- Reproducción: selección de **pista de audio** (original/doblajes) y **subtítulos** desde la barra de controles; por defecto usa el audio original y subtítulos desactivados.
- Menú **Cerrar**: detiene la reproducción en segundo plano y cierra la app por completo.
- **Aviso y actualización dentro de la app**: al abrir la app consulta la última release de GitHub; si hay una más nueva aparece una campanita arriba que descarga el APK dentro de la app con barra de progreso, abre el instalador, borra el archivo descargado al terminar/cancelar y muestra «Actualizada a la versión X.X.X» al reabrir.
- **Cuenta de Google en Android (opcional)**: inicio de sesión estilo escritorio. En Ajustes → Cuenta de Google, **Iniciar sesión con Google** abre la página de cuenta de Google dentro de la app (`GoogleWebLoginActivity`, WebView con user-agent de Chrome); al elegir la cuenta se guardan las cookies de youtube.com y se sincronizan las playlists (incluidas «Ver más tarde» y las guardadas de otros canales) y las suscripciones leyendo `/feed/playlists` y `/feed/channels` con cookies (como `src/main/google.js` en escritorio); el contenido de cada playlist se lee con NewPipeExtractor, que recibe las cookies. Como alternativa, si Google bloquea el navegador integrado, está **Usar código de Google** (OAuth 2.0 para TV y dispositivos de entrada limitada + YouTube Data API v3, con el cliente OAuth de MatTube integrado en `android/app/src/main/assets/oauth.json`; en ese modo «Ver más tarde» y «Me gusta» no los expone la API y Google muestra el aviso de app no verificada → **Configuración avanzada → Ir a MatTube (no seguro) → Permitir**). En la misma tarjeta están **Actualizar desde YouTube** y **Cerrar sesión**. La sesión (cookies o token) se guarda en el dispositivo; sin sesión, las suscripciones, playlists e historial se guardan solo en el dispositivo.
- Compilación (sin Gradle, con el SDK + JDK 17 portátil en `android/build/jdk17`): `node android/build.mjs` → `android/MatTube.apk`. Detalles en `android/README.md`.

---

Reproductor de YouTube sin anuncios para Windows, pensado para uso personal y para compartir con conocidos. La interfaz está hecha en Electron y la reproducción la hace **mpv**, que resuelve los streams con **yt-dlp**. La app no pasa por el reproductor de YouTube, así que no hay publicidades que bloquear.

## Qué hace

- Búsqueda de videos y reproducción sin anuncios (1080p por defecto, hasta 4K en Configuración).
- **Reproducción embebida dentro de la app** (en la ficha del video) y **pantalla completa real** (todo el monitor): al pulsar cualquier tecla aparece la barra de controles abajo (se oculta sola a los ~3 s). Teclas: `Espacio` pausa/reanuda, `←`/`→` ±5 s, `↑`/`↓` volumen, `F` entra/sale de pantalla completa, `Esc` sale. También se puede volver a la ventana separada de mpv (Configuración → Modo de reproducción).
- Transmisiones en vivo (HLS).
- Suscripciones locales (canales que sigues) y feed **Inicio** con lo último de tus canales.
- Playlists guardadas a partir de un enlace público o no listado.
- **Cuenta de Google (inicio de sesión real, estilo Vanced)**: Configuración → Cuenta de Google → *Iniciar sesión con Google*. Google bloquea el login en navegadores integrados (Electron), así que MatTube abre una ventana de **Chrome/Edge real** con un perfil temporal propio; tú escribes tu cuenta ahí (la contraseña no pasa por MatTube) y al detectar la sesión guarda las cookies en tu equipo y sincroniza **tus playlists (privadas incluidas), “Ver más tarde” y tus suscripciones** con sus videos, títulos y duraciones. *Sincronizar ahora* (en Configuración) o **“Actualizar desde YouTube”** (en Playlists) traen las playlists y suscripciones nuevas y quitan las que borraste en tu cuenta; *Cerrar sesión* borra las cookies guardadas. En Playlists también hay ⏮/⏭ y autoavance al reproducir desde una lista, y sigue disponible guardar playlists pegando su enlace. (El importador de Google Takeout queda solo como código interno, sin botón en la interfaz.)
- Historial con progreso y botón **Reanudar** (abre el video y sigue donde lo dejaste).
- Abrir enlaces de video, canal o playlist; descripción y capítulos.
- Elegir calidad máxima, actualizar yt-dlp y abrir la carpeta de datos.
- Elegir **pista de audio** y **subtítulos** desde la barra del reproductor (también en pantalla completa), con el audio original por defecto.

## Lo que no hace (a propósito)

- No inicia sesión con Google: no hay feed personalizado, "Ver más tarde", videos +18, solo para miembros, comentarios ni likes.
- No es una app oficial de YouTube y usar clientes sin anuncios va contra sus términos de servicio. Es para uso personal.
- Esas reproducciones no generan ingresos por publicidad para los creadores.

## Inicio rápido

Doble clic en **`iniciar.bat`** (en la raíz del proyecto): abre `dist\win-unpacked\MatTube.exe` si existe; si no, el portable más reciente de `dist\`; y si no hay nada compilado, ejecuta la app desde el código fuente con Electron (`npx electron .`).

## Probar la app ya compilada

Mira la carpeta `dist/`:

| Archivo | Cómo se usa |
| --- | --- |
| `MatTube-0.5.21-portable.exe` | Un solo archivo. Se ejecuta directo (se descomprime solo en `%TEMP%` al abrir; el primer arranque tarda unos segundos). |
| `MatTube-0.5.21-win.zip` | Se descomprime y se ejecuta `MatTube.exe`. Arranque más rápido y las actualizaciones de yt-dlp desde Configuración sí quedan guardadas. |

Notas para compartirla:

- No está firmada con certificado de código. Windows SmartScreen puede mostrar "Windows protegió tu PC": hay que ir a **Más información → Ejecutar de todas formas**.
- Pesan ~161 MB (portable) y ~215 MB (zip) porque incluyen Electron, mpv y yt-dlp.
- En la versión portable, "Actualizar yt-dlp" funciona en esa sesión pero al reiniciar se vuelve a extraer la versión incluida en el `.exe`. Para que la actualización quede permanente, usa la versión `.zip` o vuelve a generar el portable.

## Datos del usuario

Todo se guarda en `%APPDATA%\MatTube\`: `library.json` (suscripciones, playlists guardadas, historial con progreso y configuración) y, si inicias sesión con Google, `google-cookies.json` / `google-cookies.txt` (cookies de tu sesión de YouTube, en texto plano local, necesarias para leer tus playlists y para yt-dlp) y `google-session.json` (solo el estado). Nada se envía a servidores de MatTube; *Cerrar sesión* borra las cookies guardadas.

## Desarrollo

Requisitos: Windows 10/11 x64 y Node.js 22 o superior.

```powershell
npm install      # Electron, electron-builder y png-to-ico
npm start        # abre la app en modo desarrollo
npm run dist     # genera el portable .exe y el .zip en dist/
```

Binarios incluidos en `resources/bin/` (no están en git si clonas el repo):

- `yt-dlp.exe` — https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe
- `mpv.exe`, `mpv.com`, `d3dcompiler_43.dll` — build `mpv-x86_64` de https://github.com/shinchiro/mpv-winbuild-cmake/releases

### Estructura

```
src/main/main.js       proceso principal: ventana, ventana embebida del video, IPC, caché
src/main/ytdlp.js      búsqueda y metadatos con yt-dlp
src/main/library.js    biblioteca local en JSON (suscripciones, playlists, historial, ajustes)
src/main/player.js     mpv + socket IPC (reproducir, pausa, volumen, tiempo, seek)
src/main/takeout.js    importador de Google Takeout (ZIP → suscripciones y playlists)
src/main/google.js     cuenta de Google: login con Chrome/Edge por CDP, cookies y sincronización
src/preload/preload.js puente seguro (contextBridge) hacia el renderer
src/renderer/          interfaz: index.html, styles.css, app.js (sin framework)
src/renderer/controls.html + controls.js   barra de controles de pantalla completa
iniciar.bat            lanzador rápido para Windows
resources/bin/         mpv.exe, mpv.com, yt-dlp.exe, d3dcompiler_43.dll
build/                 icon.ico / icon.png y el script que los genera
scripts/               pruebas y utilidades de desarrollo
docs/                  evaluación de playlists desde tu cuenta
```

### Pruebas

```powershell
npm run test:backend   # búsqueda, video, canal, playlist, versiones y biblioteca (sin Electron)
npm run test:player    # mpv + IPC en modo headless: reproduce, pausa, volumen, reanuda y detiene
```

Pruebas de interfaz por CDP (Chrome DevTools Protocol):

```powershell
$env:MATTUBE_RDP = '9222'; npm start
# en otra terminal:
node scripts/cdp-test.js search "lofi hip hop"
node scripts/cdp-test.js video 0
node scripts/cdp-test.js play
node scripts/cdp-test.js pause   # resume, stop, history, settings, screenshot <archivo>
```

`scripts/screenshot.ps1` captura la ventana de MatTube (`-TitleMatch "*MatTube*"`) o la pantalla completa (`-FullScreen`). Los PNG quedan en `shots/` (ignorada por git).

Variables de entorno útiles: `MATTUBE_DEBUG=1` (loguea la consola del renderer), `MATTUBE_DEVTOOLS=1` (abre DevTools), `MATTUBE_RDP=9222` (puerto de depuración), `MATTUBE_BIN=<carpeta>` (binarios alternativos), `MATTUBE_MPV=<ruta>` / `MATTUBE_YTDLP=<ruta>`.

## Decisiones técnicas

- **¿Por qué mpv y no un `<video>`?** YouTube ya no entrega formatos con video y audio juntos (solo DASH separado: video-only + audio-only). mpv reproduce ambas pistas de forma nativa, con búsqueda, directos HLS, subtítulos y hasta 4K.
- **¿Cómo habla mpv con yt-dlp?** Con su hook `ytdl_hook`: se le pasa la ruta del `yt-dlp.exe` incluido vía `--script-opts=ytdl_hook-ytdl_path=...` y el formato con `--ytdl-format=...`.
- **¿Cómo se controla mpv?** Se lanza con `--input-ipc-server=\\.\pipe\mattube-mpv-<pid>-<n>`; el proceso principal se conecta a ese named pipe, observa `pause`, `time-pos`, `duration`, `volume`, `media-title` y envía comandos (`cycle pause`, `seek`, `set_property volume`). El renderer recibe el estado por IPC (`player:state`).
- **¿Cómo se embebe el video?** El proceso principal crea una `BrowserWindow` sin marco, hija (`parent`) de la principal y fuera de la barra de tareas; le pasa su HWND a mpv con `--wid=<hwnd>` y la posiciona sobre el rectángulo del marco del video, que el renderer calcula con `getBoundingClientRect()` + `getContentBounds()`. Se actualiza al hacer scroll, redimensionar o cambiar de vista, y se oculta cuando el marco sale de pantalla (el audio sigue). Para que la ventana nativa de mpv quede por encima del contenido de Chromium en Windows se usa `app.commandLine.appendSwitch('disable-direct-composition')`. La posición se sincroniza con `setTimeout(0)` y no con `requestAnimationFrame`: Chromium pausa rAF cuando la ventana nativa del video tapa la principal, y por eso el botón de volver de pantalla completa tardaba o no respondía.
- **Pantalla completa**: `mainWindow.setFullScreen(true)` + la ventana embebida se estira a los bounds del monitor (`screen.getDisplayMatching`). Como tapa toda la interfaz, la barra de controles es una ventana aparte (`controls.html`, sin marco, `focusable: false`, `alwaysOnTop` nivel `screen-saver`) pegada al borde inferior del monitor; se muestra al pulsar cualquier tecla o ante cambios de estado provocados por teclas de mpv (pausa, seek, volumen) y se autooculta a los ~3 s (el mouse sobre la barra reinicia el temporizador).
- **Teclas**: con foco en la interfaz se capturan en `before-input-event`; con foco en la ventana de mpv, `main.js` escribe `mpv-input.conf` en userData y mpv lo carga con `--input-conf`, donde `UNMAPPED`, `ESC` y `f` hacen `script-message mattube-key …` (llega por IPC como `client-message`). Las teclas con función propia de mpv (Espacio, flechas, 9/0…) las ejecuta mpv y la app detecta el cambio de estado para mostrar la barra. En pantalla completa se oculta el OSC de mpv (`script-message osc-visibility never`) y se restaura (`auto`) al salir.
Si algo falla, Configuración → *Modo de reproducción → Ventana separada de mpv* vuelve al comportamiento clásico.
- **Búsqueda y metadatos**: `yt-dlp "ytsearch24:<consulta>" --flat-playlist -J`, `yt-dlp -J <url>` para el video y `--flat-playlist -J --playlist-end N` para canales y playlists.
- **Google Takeout**: `yauzl` lee el ZIP por streaming (sólo los CSV) y el parser reconoce los archivos por su contenido, no por el idioma de las carpetas: `subscriptions.csv` (Channel Id / Channel Url / Channel Title), `playlists/playlists.csv` (metadatos) y los CSV con `Video ID` (uno por playlist o combinados). Cada playlist importada se guarda como lista local de IDs; al abrirla se resuelven título, canal y miniatura con el endpoint público oEmbed de YouTube (6 en paralelo) y se cachea el resultado. Los videos que responden 401/404 quedan como "Video privado o no disponible".
- **Cuenta de Google**: el login se hace en una ventana real de Chrome/Edge lanzada con `--user-data-dir` temporal y `--remote-debugging-port`; MatTube se conecta por CDP (`Network.getAllCookies`) y, cuando aparecen las cookies de YouTube, las guarda **todas** (incluidas las de sesión que Chrome descarta al cerrarse) en `google-cookies.json` y en formato Netscape para yt-dlp. La sincronización ya no usa navegador: pide `youtube.com/feed/playlists` y `/feed/channels` con esas cookies, extrae `ytInitialData` y sigue las continuaciones con `youtubei/v1/browse`; cada playlist se lista con `yt-dlp --cookies … --flat-playlist -J` (también `WL` = “Ver más tarde”). Se descartó el login dentro de Electron porque Google lo rechaza (“Es posible que no sean seguros este navegador o la app”).

## Créditos y licencias

- [mpv](https://mpv.io) — GPLv2+
- [yt-dlp](https://github.com/yt-dlp/yt-dlp) — Unlicense
- [Electron](https://www.electronjs.org) — MIT

MatTube no está afiliada a YouTube ni a Google.
