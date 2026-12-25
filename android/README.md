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
    Google.java             Cuenta de Google: OAuth dispositivo (google.com/device) + YouTube Data API v3
    AndroidDownloader.java  descargador HTTP para el extractor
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

Salida: `android/MatTube.apk` y `android/MatTube-v0.5.0.apk` (firmados con `android/keystore/mattube.jks` si no existe se crea solo).
Requiere el Android SDK (build-tools 34, platform android-34) en `%LOCALAPPDATA%\Android\Sdk`.

## Cómo funciona

- **Búsqueda / canales / playlists**: `MainActivity.Bridge.call()` ejecuta `Api.handle()` en un hilo y devuelve el JSON a la WebView con `window.__nativeCallback`.
- **Reproducción**: la WebView llama `Android.playerAction('play', {items, index})`; `PlayerService` resuelve las URLs con `Api.handle('video')`, elige la mejor pista de video `avc1` ≤ calidad máxima y el mejor audio `m4a`, y reproduce video-only + audio con `MergingMediaSource` (los directos usan HLS).
- **Cambio de pista sin pausa (precarga)**: con Reproducción automática activa, ~30 s antes de terminar el video actual se resuelven los enlaces del siguiente y se prepara un segundo `ExoPlayer` (con su propio `LoadControl` de 45-90 s) que bufferea el siguiente con `playWhenReady=false`; al terminar, el reproductor precargado pasa a ser el activo (se le añade el `Player.Listener`, la superficie, la sesión y la notificación) y el anterior se libera. Si la precarga falla o no está lista, se recurre al `playIndex` normal. También aplica a `next()` manual si el siguiente ya estaba precargado.
- **Segundo plano / pantalla apagada**: el servicio es en primer plano (`foregroundServiceType="mediaPlayback"`), con `MediaSession`, notificación con controles y `ExoPlayer` (audio focus + wake lock/wifi lock con `WAKE_LOCK`). Cuando `PlayerActivity` se pausa se suelta la superficie y se desactiva la pista de video: sigue solo el audio.
- **TV / Fire TV**: `LEANBACK_LAUNCHER`, banner, `uses-feature touchscreen=false`, foco visible y D-pad en el reproductor (OK: pausa; ←/→: ±10 s; arriba/abajo: mostrar/ocultar controles; atrás: sale y el audio sigue).
- **Datos locales**: suscripciones, playlists e historial en `localStorage`; calidad, Reproducción automática y credenciales/tokens de Google en `SharedPreferences`.
- **Cuenta de Google (opcional)**: `Google.java` implementa OAuth 2.0 para TV y dispositivos de entrada limitada: `POST oauth2.googleapis.com/device/code` (scope `youtube.readonly`) → muestra el código de usuario y abre `google.com/device` → sondea `oauth2.googleapis.com/token` y guarda el refresh token. Con el access token llama a YouTube Data API v3 (`channels`, `playlists`, `playlistItems`, `videos`, `subscriptions`) y devuelve a la WebView las playlists (con videos, duración y vistas) y las suscripciones, que se guardan en `localStorage` y se refrescan con «Actualizar desde YouTube». El cliente OAuth (tipo *TVs and Limited Input devices*, proyecto “Gemini API” de Google Cloud con YouTube Data API v3 habilitada y app en producción) está integrado en `assets/oauth.json`; el usuario solo pulsa «Iniciar sesión con Google» en Ajustes y confirma el código en google.com/device. Google muestra el aviso «no verificó esta app» (app OAuth personal sin verificación); se continúa con «Configuración avanzada → Ir a MatTube (no seguro) → Permitir». «Ver más tarde» (WL) y «Me gusta» (LL) no los expone la API de YouTube; el código intenta leerlos y los omite si falla.
