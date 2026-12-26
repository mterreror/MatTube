# MatTube Android / Fire TV

APK universal (móvil, tableta, Android TV y Fire TV) de MatTube, hecho en Java + WebView con
NewPipeExtractor v0.27.2 (extracción) y ExoPlayer 2.19.1 (reproducción).

## Estructura

```
android/
  app/src/main/AndroidManifest.xml
  app/src/main/java/com/mat/tube/
    App.java                Application (contexto estático para SharedPreferences)
    MainActivity.java       WebView + puente JavaScript (Android.call / playerAction / playerState / openUrl)
    Api.java                NewPipeExtractor → JSON (search, next, video, playlist, channel, resolve)
    Google.java             Cuenta de Google: puente de login (WebView o código) + sync OAuth/YouTube Data API v3
    GoogleCookie.java       Login estilo escritorio: cookies de YouTube, lectura de /feed/playlists y /feed/channels
    GoogleWebLoginActivity.java  WebView con la página de inicio de sesión de Google (como la ventana de Chrome de escritorio)
    AndroidDownloader.java  descargador HTTP para el extractor (añade las cookies de YouTube)
    PlayerService.java      ExoPlayer + servicio en primer plano + MediaSession + notificación + cola
    PlayerActivity.java     pantalla de video con controles (táctil y D-pad)
  app/src/main/assets/www/  interfaz HTML/CSS/JS (responsive vertical/horizontal, modo TV)
  app/src/main/assets/oauth.json  cliente OAuth de MatTube (clientId/clientSecret) integrado en el APK
  app/src/main/res/         iconos, banner TV, tema, notificación
  tools/                    fix_zip.py (empaquetado) y make-android-icons.ps1
  build.mjs                 compilación sin Gradle (aapt2 + javac + D8(r8) + zipalign + apksigner)
  build/jdk17/              JDK 17 portátil (Temurin) usado para compilar
  build/libs-src/           jars del extractor + ExoPlayer (ver resolve_exo.mjs)
  build/r8-9.6.3.jar        D8 moderno (lee bytecode Java 17)
```

## Compilar

```powershell
node android/build.mjs
```

Salida: `android/MatTube.apk` y `android/MatTube-v0.5.10.apk` (firmados con `android/keystore/mattube.jks` si no existe se crea solo).
Requiere el Android SDK (build-tools 34, platform android-34) en `%LOCALAPPDATA%\Android\Sdk`.

## Cómo funciona

- **Búsqueda / canales / playlists**: `MainActivity.Bridge.call()` ejecuta `Api.handle()` en un hilo y devuelve el JSON a la WebView con `window.__nativeCallback`.
- **Reproducción**: la WebView llama `Android.playerAction('play', {items, index})`; `PlayerService` resuelve las URLs con `Api.handle('video')`, elige la mejor pista de video `avc1` ≤ calidad máxima y el mejor audio `m4a`, y reproduce video-only + audio con `MergingMediaSource` (los directos usan HLS).
- **Cambio de pista sin pausa (precarga)**: con Reproducción automática activa, ~30 s antes de terminar el video actual se resuelven los enlaces del siguiente y se prepara un segundo `ExoPlayer` (con su propio `LoadControl` de 45-90 s) que bufferea el siguiente con `playWhenReady=false`; al terminar, el reproductor precargado pasa a ser el activo (se le añade el `Player.Listener`, la superficie, la sesión y la notificación) y el anterior se libera. Si la precarga falla o no está lista, se recurre al `playIndex` normal. También aplica a `next()` manual si el siguiente ya estaba precargado.
- **Segundo plano / pantalla apagada**: el servicio es en primer plano (`foregroundServiceType="mediaPlayback"`), con `MediaSession`, notificación con controles y `ExoPlayer` (audio focus + wake lock/wifi lock con `WAKE_LOCK`). Cuando `PlayerActivity` se pausa se suelta la superficie y se desactiva la pista de video: sigue solo el audio.
- **TV / Fire TV**: `LEANBACK_LAUNCHER`, banner, `uses-feature touchscreen=false`, foco visible y D-pad en el reproductor (OK: pausa; ←/→: ±10 s; arriba/abajo: mostrar/ocultar controles; atrás: sale y el audio sigue).
- **Datos locales**: suscripciones, playlists e historial en `localStorage`; calidad, Reproducción automática y credenciales/tokens de Google en `SharedPreferences`.
- **Cuenta de Google (opcional), estilo escritorio (principal)**: «Iniciar sesión con Google» abre `GoogleWebLoginActivity` (WebView con user-agent de Chrome móvil) en `accounts.google.com/ServiceLogin`; el usuario elige su cuenta como en la ventana de Chrome de escritorio. Al llegar a YouTube con sesión (`SAPISID`/`SID` en las cookies), se guardan las cookies de youtube.com en `SharedPreferences` (`googleWebCookie`) y se cierra. `GoogleCookie.sync()` lee `https://www.youtube.com/feed/playlists` y `/feed/channels` con esas cookies (extrayendo `ytInitialData` y siguiendo continuaciones con `youtubei/v1/browse`), añade «Ver más tarde» (WL) y «Me gusta» (LL) intentando leerlos con NewPipeExtractor, y el contenido de cada playlist se obtiene con `Api.handle("playlist"/"next")`; `AndroidDownloader` añade las cookies a las peticiones a youtube.com para que NewPipeExtractor vea las playlists privadas/guardadas. Devuelve a la WebView el mismo JSON que el modo OAuth. Si Google bloquea el login en el navegador integrado («El navegador o la app no son seguros»), el usuario puede pulsar **Usar código de Google**: `Google.java` implementa OAuth 2.0 para TV y dispositivos de entrada limitada (`device/code` → código en google.com/device → `token`) y YouTube Data API v3 (`channels`, `playlists`, `playlistItems`, `videos`, `subscriptions`), con el cliente de `assets/oauth.json`; ahí «Ver más tarde» y «Me gusta» no los expone la API y se muestra el aviso de app no verificada (Configuración avanzada → Ir a MatTube → Permitir).
