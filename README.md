# Lumen

Cliente ligero y bonito para [Jellyfin](https://jellyfin.org), con estética tipo Apple TV / Infuse.
Funciona en **Windows**, **Android TV / Google TV**, **teles LG (webOS)** y en el **navegador**.

## Instalar

La forma fácil es la página del proyecto (GitHub Pages), con enlaces a la última versión de todo.

- **Windows:** descarga `Lumen-Setup-<versión>.exe` de [Releases](../../releases/latest). No necesita administrador,
  crea accesos directos y se actualiza sola. Windows puede avisar de que la app es nueva: «Más información» →
  «Ejecutar de todas formas».
- **Android TV:** instala la app *Downloader* desde Google Play y escribe la dirección corta que aparece en la página
  del proyecto (termina en `/tv`), o instala `Lumen-tv.apk` de [Releases](../../releases/latest). La app avisa sola
  cuando hay una versión nueva. Con VLC instalado, el 4K y el HDR se reproducen en VLC.
- **Tele LG:** las de 2022 en adelante (webOS 22+) usan `app.lumen.jellyfin_<versión>_all.ipk`; las de 2016 a
  2021 (webOS 3–6), `…_all-webos3.ipk`, sin subtítulos con estilo ni audio Dolby descodificado por la app.
  En las dos: LG no deja instalar apps fuera de su tienda sin el
  modo desarrollador, así que hay que hacerlo una vez desde el PC:
  1. Crea una cuenta gratuita en [LG Developer](https://webostv.developer.lge.com), instala en la tele la app
     *Developer Mode* desde la LG Content Store, entra con esa cuenta y activa *Dev Mode Status* y *Key Server*.
  2. En el PC instala las herramientas de LG: `npm install -g @webos-tools/cli`.
  3. Registra la tele con `ares-setup-device` (la IP y la frase de acceso salen en la app *Developer Mode*).
  4. Instala Lumen: `ares-install -d <nombre-de-la-tele> app.lumen.jellyfin_<versión>_all.ipk`.

  El modo desarrollador caduca a las 50 horas: abre *Developer Mode* en la tele y pulsa *Extend* de vez en cuando
  (si caduca, la app se borra y hay que volver a instalarla). En la tele, el reproductor es el de LG: no hay mpv ni
  VLC, así que lo que la tele no reproduzca lo convierte el servidor.
- **Navegador:** abre la página del proyecto → «Abrir Lumen». El servidor Jellyfin debe tener dirección `https`.

Para entrar hace falta una cuenta en un servidor Jellyfin. Quien comparte su servidor puede mandar un enlace de
invitación con la dirección ya puesta: `https://<usuario>.github.io/<repo>/?server=https://mi-jellyfin.ejemplo.com`.

## Qué hace

- La ventana aparece al instante; la conexión con el servidor va aparte y nunca bloquea la interfaz.
- Dos direcciones por servidor (casa y fuera); usa la primera que conteste.
- Reproducción directa de la imagen original siempre que se puede. Si el audio es Dolby Digital, DTS o TrueHD,
  el servidor convierte solo el audio.
- En Windows, lo que el reproductor integrado no muestra bien (HDR, Dolby Vision, Atmos/TrueHD/DTS, subtítulos de
  anime con estilo) pasa a **mpv**, integrado en la ventana. En Android TV, el 4K y el HDR pasan a **VLC**.
- Subtítulos ASS/SSA con libass (JASSUB), subtítulos en español automáticos, saltar intro (con el plugin
  Intro Skipper en el servidor), siguiente episodio, progreso sincronizado con Jellyfin.
- Búsqueda de títulos, actores y directores; marcar temporadas enteras como vistas; recomendaciones que cambian.
- En la tele se maneja con el mando: flechas, OK, Atrás y los botones multimedia.
- Con amigos: puntuar con estrellas, recomendar a otro usuario, lista «Tengo que verla» y ver quién más la ha visto.
  Necesita el pequeño servicio de la carpeta [`social`](social/README.md) instalado junto a Jellyfin.

### Atajos en el reproductor (Windows)

| Tecla | Acción |
| --- | --- |
| Espacio / K | Reproducir / pausa |
| ← / → | −10 s / +30 s |
| ↑ / ↓ | Volumen |
| F o doble clic | Pantalla completa |
| M | Silenciar |
| N | Siguiente episodio |
| S | Saltar intro |
| Esc | Salir |

## Desarrollo

```bash
npm install
npm start          # Windows (Electron)
npm run dev        # en el navegador: http://localhost:5178
npm run web        # construye la web estática en site/
npm run webos      # construye la app de LG webOS: dist/app.lumen.jellyfin_<versión>_all.ipk
npm run webos3     # la misma para teles LG antiguas (webOS 3–6, 2016–2021): …_all-webos3.ipk
```

- **mpv** no está en el repositorio (pesa más de 100 MB): descarga una build de mpv para Windows
  ([shinchiro/mpv-winbuild-cmake](https://github.com/shinchiro/mpv-winbuild-cmake/releases)) y copia `mpv.exe`
  y sus DLL en `vendor/mpv/`.
- **Instalador de Windows:** `npm run instalador` → `dist/Lumen-Setup-<versión>.exe`.
- **Android TV:** `bash android/build.sh` → `dist/Lumen-tv.apk`. Usa el SDK de Android y el JDK de Android Studio,
  sin Gradle. La clave de firma vive fuera del repositorio, en `~/.lumen/` (`lumen-tv.keystore` + `keystore.pass`);
  si no existe se crea una. Las teles con la app instalada solo aceptan actualizaciones firmadas con la misma clave.
- **Publicar una versión:** sube `version` en `package.json` y ejecuta `npm run release -- "novedades"`
  (necesita `gh` con sesión iniciada). Las apps instaladas la encuentran solas.
- La web se publica sola en GitHub Pages en cada push a `main` (`.github/workflows/web.yml`).

Configuración y registro de la app de Windows en `%APPDATA%\Lumen\` (`config.json`, `lumen.log`).

## Licencia

MIT
