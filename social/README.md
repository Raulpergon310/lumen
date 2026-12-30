# Lumen social

Un servicio pequeño que se instala junto a Jellyfin y le da a Lumen lo que Jellyfin no comparte entre usuarios:

- **Puntuaciones** de 1 a 5 estrellas en la ficha de cada película o serie. Todos ven la media y la nota de cada amigo.
- **Recomendar** una película o serie a uno o varios amigos, con un mensaje opcional. A ellos les sale un aviso al abrir
  Lumen, una fila «Te recomiendan tus amigos» en Inicio y una nota en la ficha.
- **Tengo que verla**: una lista propia que sale en Inicio. Lo que ya has visto desaparece solo.
- **Quién la ha visto**: en la ficha, para todos los usuarios y no solo para el administrador.
- **Pedir películas y series** que no están en el servidor (Pendientes → «Pedir una película o serie», o «Pídelo» al
  final de una búsqueda). Se busca en TMDB a través de Jellyfin, sin claves extra. El administrador recibe un aviso,
  puede rechazarlas con un motivo, y cuando el título aparece en la biblioteca la petición se marca sola y se avisa a
  quien la pidió. Si varios piden lo mismo, se juntan en una sola petición.
- **Audio y subtítulos por serie**: lo que cada uno elige en un episodio vale para toda la serie en todos sus
  dispositivos.
- **Avisos** en la versión web: quien los activa recibe una notificación cuando se añaden películas o episodios,
  cuando llega (o se rechaza) lo que pidió y cuando un amigo le recomienda algo; el administrador, además, cuando
  alguien pide un título. Llegan aunque Lumen esté cerrado. Solo de lo que ese usuario puede ver, y agrupados (una temporada entera es un
  aviso). Se mira cada 5 minutos y se espera a que termine la copia, así que tardan unos 5–10 minutos. Hace falta que
  el servicio esté publicado por https. En iPhone y iPad hay que añadir antes Lumen a la pantalla de inicio.
- **Avisos de lo que se quita**: cuando se borra una película o una serie entera, se avisa a quienes podían verla.
  Se comprueba dos veces, así que tarda unos 10–20 minutos desde que Jellyfin la quita de la biblioteca.
- **Privacidad**: cada usuario puede elegir en Ajustes no aparecer en «quién la ha visto».

Gasta muy poco: unos 30–50 MB de memoria y casi nada de procesador. Los datos van en la carpeta `data`: `data.json`,
`removed.json` (los títulos que hay, para saber cuáles se quitan) y, para los avisos, `push.json` (guarda la clave con la que se firman: si se borra, hay que volver a activarlos).

## Instalación con Docker (NAS)

1. En Jellyfin, ve a **Panel de control → Claves API → +** y crea una clave llamada `Lumen social`.
2. Copia esta carpeta `social` al NAS.
3. Edita `docker-compose.yml`: pon en `JELLYFIN_URL` la dirección de Jellyfin vista desde el NAS y en `JELLYFIN_API_KEY` la clave.
4. Arranca el servicio:

   ```bash
   docker compose up -d --build
   ```

## Instalación sin Docker

Necesitas Node.js 20 o más reciente. No hay que instalar nada más.

```bash
JELLYFIN_URL=http://localhost:8096 JELLYFIN_API_KEY=tu-clave node server.js
```

| Variable | Por defecto | Qué es |
| --- | --- | --- |
| `JELLYFIN_URL` | `http://localhost:8096` | Dónde está Jellyfin |
| `JELLYFIN_API_KEY` | (obligatoria) | Clave API de Jellyfin; nunca sale del servidor |
| `TMDB_API_KEY` | (vacía) | Para «Explorar»: clave gratuita de themoviedb.org → Ajustes → API. También vale guardarla en el archivo `data/tmdb-key`, sin reiniciar |
| `EXPLORE_USERS` | `raul` | Quién ve «Explorar», separados por comas |
| `PORT` | `8097` | Puerto del servicio |
| `DATA_DIR` | `./data` | Carpeta donde se guardan los datos |
| `PUBLIC_URL` | (vacía) | Dirección https desde fuera. Un dispositivo que encuentra el servicio en casa aprende esta y la usa cuando sale |

## Cómo lo encuentra Lumen

- **En casa:** si Jellyfin va por `http://`, Lumen prueba solo el puerto 8097 de la misma máquina. No hay que configurar nada.
- **En la web (https), sin configurar nada:** Lumen prueba también el puerto siguiente al de Jellyfin
  (Jellyfin en `:8443` → servicio en `:8444`) y la ruta `/lumen-social` del mismo dominio.
- **Desde fuera o en la web (https):** la web de Lumen va por https y no puede hablar con un servicio `http`. Publica el
  servicio en el mismo proxy inverso que Jellyfin, por ejemplo en `https://jellyfin.midominio.com/lumen-social/`
  (el servicio acepta cualquier prefijo antes de `/api/`). Después:
  - pon esa dirección en **Lumen → Ajustes → Amigos**, o
  - añádela al enlace de invitación para que tus amigos no tengan que tocar nada:
    `…/app/?server=https://jellyfin.midominio.com&social=https://jellyfin.midominio.com/lumen-social`

Ejemplo para Nginx, dentro del `server` de Jellyfin:

```nginx
location /lumen-social/ {
    proxy_pass http://127.0.0.1:8097/;
}
```

## Seguridad

Cada petición lleva la sesión de Jellyfin del usuario y el servicio le pregunta a Jellyfin quién es. Nadie puede
puntuar ni recomendar en nombre de otro, y sin una sesión válida no se ve nada. La clave API solo la usa el servicio
para saber qué usuarios hay y qué ha visto cada uno.
