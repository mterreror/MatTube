# Traer playlists y suscripciones desde tu cuenta de YouTube

Estado (MatTube 0.5.10): **implementadas** la 1 (playlist por enlace), la 2 (Google Takeout: el importador sigue en el código pero **su botón se quitó de la interfaz**) y la 4 (inicio de sesión con Google: ventana real de Chrome/Edge + cookies guardadas + botón “Actualizar desde YouTube”). La 3 (cookies del navegador del sistema) se probó y se descartó. Nota: el login dentro de Electron fue rechazado por Google (“Es posible que no sean seguros este navegador o la app”), por eso se usa Chrome real.

MatTube no inicia sesión con Google; estas son las vías para traer tus playlists y suscripciones reales, con lo que gana y pierde cada una.

| # | Opción | ¿Playlists públicas / no listadas? | ¿Privadas? | ¿"Ver más tarde"? | ¿Suscripciones? | Estado | Riesgo |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Enlace de playlist | ✅ | ❌ | ❌ | — | implementado | bajo |
| 2 | Google Takeout (CSV) | ✅ | ✅ | ❌ (es historial, no la lista) | ✅ | **implementado** | bajo |
| 3 | Cookies del navegador | ✅ | ✅ | ✅ | ✅ | probado y descartado en este PC | alto |
| 4 | YouTube Data API v3 + OAuth | ✅ | ✅ | ❌ | ✅ | no implementado (alternativa futura) | bajo |

## Cómo se usa hoy (Google Takeout)

1. Entra a https://takeout.google.com con tu cuenta.
2. **Deselecciona todo** y marca solo **YouTube y YouTube Music**.
3. En *All YouTube data included* (o "All YouTube data included") desmarca todo y deja solo **subscriptions** y **playlists** → OK. (History es opcional; no hace falta y agranda mucho el ZIP.)
4. Siguiente paso → *Export once* / *Exportar una vez* → `.zip` → **Crear exportación**. Espera el correo/aviso y descarga el ZIP.
5. En MatTube: **Playlists → Importar desde Google Takeout** → elegís el `.zip` y listo.

Qué hace el importador (`src/main/takeout.js`):

- Lee el ZIP por streaming con `yauzl` (no lo descomprime entero, no carga archivos gigantes) y reconoce los CSV por su contenido, no por el idioma de las carpetas.
- `subscriptions.csv` (`Channel Id`, `Channel Url`, `Channel Title`) → tus suscripciones reales, sin duplicar las que ya tenías.
- `playlists/playlists.csv` (id, título, descripción...) + los CSV con `Video ID` (uno por playlist o combinados) → playlists **locales** guardadas en `library.json` con su lista de IDs (máx. 300 por playlist al cargar por enlace; las importadas guardan todas). Las **privadas** y no listadas también se muestran porque los IDs vienen en el archivo.
- Al abrir una playlist importada, MatTube resuelve título, canal y miniatura de cada video con el endpoint público oEmbed (6 en paralelo, se cachea en `library.json`). Los que responden 401/404 quedan como **"Video privado o no disponible"** (atenuados, no se pueden abrir); los públicos se reproducen normal aunque la playlist sea privada.
- Si Google divide el export en varios ZIP, hay que importar cada uno que traiga datos de YouTube. Con solo subscriptions + playlists suele ser un único ZIP liviano.

Limitaciones: un video que sea privado (no solo la playlist) no se puede reproducir sin sesión; "Ver más tarde" no viene como lista en Takeout; las playlists importadas no se sincronizan solas (si cambias la lista en YouTube, hay que reexportar e importar de nuevo; reimportar actualiza las existentes sin duplicarlas).

## 1. Pegar el enlace

En **Playlists** (o con **Abrir enlace**) pegas `https://www.youtube.com/playlist?list=...` y MatTube la carga con `yt-dlp --flat-playlist -J` y la guarda en la biblioteca local.

- A favor: cero configuración, no toca tu cuenta.
- En contra: solo playlists públicas o no listadas. Las privadas y "Ver más tarde" dan error.

## 3. Cookies del navegador (`yt-dlp --cookies-from-browser`) — descartada en este PC

Se probó con `scripts` de diagnóstico (diciembre 2026) en este equipo:

- **Chrome**: `Could not copy Chrome cookie database` (base bloqueada / cifrada).
- **Edge**: `Failed to decrypt with DPAPI` (App-Bound Encryption).
- **Brave**: yt-dlp sí puede leer sus cookies, pero no había sesión de YouTube iniciada. Solo funcionaría si inicias sesión en Brave (o instalas Firefox y lo haces ahí).

Además, exponer las cookies de tu sesión de Google a la app es riesgoso si compartes el equipo o el `.exe`, la sesión caduca y automatizar la cuenta puede disparar verificaciones. Por eso no se usa como función de la app.

## 4. YouTube Data API v3 con OAuth (recomendado si quieres privadas sin cookies)

1. En Google Cloud Console: proyecto nuevo → habilitar **YouTube Data API v3**.
2. Credenciales → **ID de cliente OAuth** → tipo *App de escritorio*.
3. La app abre el navegador del sistema, autorizas con la cuenta y el scope `youtube.readonly`, y guarda el *refresh token* cifrado con `safeStorage` de Electron.
4. Con ese token:
   - `playlists.list(mine=true)` → todas tus playlists (públicas, no listadas y privadas) con ID y título.
   - `playlistItems.list(playlistId, maxResults=50)` → los videos de cada una.
   - `subscriptions.list(mine=true)` → tus suscripciones reales.

- Cuota gratuita: 10.000 unidades/día; listar cuesta 1 unidad por página de 50, así que sobra para uso personal.
- Mientras el proyecto esté en modo **Testing** y tu cuenta figure como usuario de prueba, no hace falta la verificación de Google.
- A favor: la vía "limpia", sin cookies, y las listas privadas se cargan solas. Los videos públicos de cualquiera de esas listas se reproducen por ID con yt-dlp.
- En contra: configuración inicial (30–45 min), hay que mantener el flujo OAuth, y **"Ver más tarde" no es accesible por API** (Google lo bloquea desde hace años): para eso queda Takeout o cookies. Videos privados de otros canales tampoco se pueden reproducir sin sesión.

## Resumen

1. Playlists por enlace público/no listado: **funcionando**.
2. Google Takeout para suscripciones y playlists (privadas incluidas): **funcionando** en MatTube 0.3.0.
3. Cookies: descartada en este equipo.
4. OAuth con la API v3: pendiente, solo si se quiere sincronizar sin exportar.

"Ver más tarde" y "Me gusta" como listas completas quedan fuera de la API; si de verdad se necesitan, la vía práctica sería leerlos del export de Takeout o usar cookies puntualmente.
