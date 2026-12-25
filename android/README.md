# MatTube Android / Fire TV

APK universal (móvil, tableta, Android TV y Fire TV) de MatTube, hecho en Java + WebView con
NewPipeExtractor v0.27.2 (extracción) y ExoPlayer 2.19.1 (reproducción).

## Estructura

```
android/
  app/src/main/AndroidManifest.xml
  app/src/main/java/com/mat/tube/
    MainActivity.java       WebView + puente JavaScript (Android.call / playerAction / playerState)
    Api.java                NewPipeExtractor → JSON (search, next, video, playlist, channel, resolve)
    AndroidDownloader.java  descargador HTTP para el extractor
    PlayerService.java      ExoPlayer + servicio en primer plano + MediaSession + notificación + cola
    PlayerActivity.java     pantalla de video con controles (táctil y D-pad)
  app/src/main/assets/www/  interfaz HTML/CSS/JS (responsive vertical/horizontal, modo TV)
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
- **Segundo plano / pantalla apagada**: el servicio es en primer plano (`foregroundServiceType="mediaPlayback"`), con `MediaSession`, notificación con controles y `ExoPlayer` (audio focus + wake lock/wifi lock con `WAKE_LOCK`). Cuando `PlayerActivity` se pausa se suelta la superficie y se desactiva la pista de video: sigue solo el audio.
- **TV / Fire TV**: `LEANBACK_LAUNCHER`, banner, `uses-feature touchscreen=false`, foco visible y D-pad en el reproductor (OK: pausa; ←/→: ±10 s; arriba/abajo: mostrar/ocultar controles; atrás: sale y el audio sigue).
- **Datos locales**: suscripciones, playlists e historial en `localStorage`; calidad en `SharedPreferences`.
