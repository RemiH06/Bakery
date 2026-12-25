# SearXNG en Bakery

Búsqueda web propia, con API JSON, para los proyectos que corren en Bakery. SearXNG le pregunta a varios buscadores y junta los resultados; ninguno de los motores activos genera respuestas con IA.

| Categoría | Motores | Estado al 2026-12-25 |
|---|---|---|
| `general` | Yahoo, Wikipedia | responden |
| `general` | DuckDuckGo | bueno, pero pide CAPTCHA por un rato si recibe varias consultas a la vez |
| `general` | Brave | 429 (`too many requests`) desde la primera consulta |
| `images` | Bing Images, Wikimedia Commons | responden |
| `images` | DuckDuckGo Images | contesta con un reto anti-bots; sale como `parsing error` |

Los que fallan se quedan activos: SearXNG los suspende solo unos minutos, los lista en `unresponsive_engines` y no estorban a los demás. No se rodean sus bloqueos; si vuelven, vuelven solos o al subir de versión.

Descartados para `general` (2026-12-25): **Bing** contesta 10 resultados completos de otro tema (la NFL para una noticia de música); **Mojeek** y **Startpage** piden resolver un captcha y la imagen los trae inactivos; **Qwant** niega el acceso; **Yep** da error y **Mwmbl** no contestó a tiempo.

Al probar un motor, contar cuántos resultados son **del tema**, no solo cuántos vienen completos, y hacerlo en un contenedor aparte que cargue solo ese motor: uno que no existe en la instancia no da error, la consulta se va a todos los demás.

## Dónde y cómo

En el Debian del WSL de Pixilate, solo en el tailnet (`127.0.0.1:8096` y `tailscale serve --http=8096`; el tráfico ya va cifrado por WireGuard).

```bash
mkdir -p ~/srv/searxng && cp <clon>/searxng/{compose,settings}.yml ~/srv/searxng/ && cd ~/srv/searxng
umask 077; printf 'SEARXNG_SECRET=%s\n' "$(openssl rand -hex 32)" > .env; chmod 644 settings.yml
docker compose up -d
```

En Windows: `tailscale serve --bg --http=8096 http://127.0.0.1:8096`. `settings.yml` tiene que poder leerlo el usuario 977 del contenedor (644). Tras editarlo: `docker compose up -d --force-recreate`.

## Usarlo desde un proyecto

```
GET http://<host del tailnet>:8096/search?q=...&format=json&categories=general   # results[]: url, title, content, engines
GET http://<host del tailnet>:8096/search?q=...&format=json&categories=images    # results[]: img_src, url, thumbnail_src, resolution
```

- También acepta `language` (`es`, `en`, `all`), `pageno` y `safesearch` (1, moderado, por defecto).
- Los buscadores ven la IP de casa y bloquean a quien pide de más: guardar en caché cada búsqueda y no lanzar lotes.
- Una lista vacía con `unresponsive_engines` lleno es un bloqueo, no «no hay resultados».
- Las URL de los resultados son contenido ajeno: quien las descargue filtra direcciones privadas y del tailnet (SSRF).

## Seguridad

| Qué | Amenaza que evita | Cómo se verifica |
|---|---|---|
| Solo `127.0.0.1` y tailnet, sin túnel ni Funnel | Que un tercero use la instancia y los buscadores bloqueen la IP de casa | `ss -ltn \| grep 8096` da solo `127.0.0.1`; por la IP de la LAN no responde |
| Imagen con versión y huella fijas | Que una etiqueta reescrita meta otra cosa | `docker inspect searxng-searxng-1` |
| Usuario 977, raíz de solo lectura, `cap_drop: ALL`, `no-new-privileges`, 512 MB | Que una falla al leer una página ajena escale al WSL | `docker inspect searxng-searxng-1` |
| `SEARXNG_SECRET` en `.env` 600, fuera del repo | Firmar peticiones con la llave de ejemplo | `stat -c %a .env` da `600` |
| Lista cerrada de motores (`keep_only`) | Que una imagen nueva active motores no revisados | `/config` lista solo los siete |

No tiene login: cualquier dispositivo que la ACL del tailnet deje entrar a Pixilate puede buscar. El limitador está apagado porque es para instancias públicas. Wikipedia exige un contacto y lo manda a Wikimedia; va uno genérico, sin datos de nadie (`general.contact_url`).

## Respaldo y apagado

- No guarda datos: no hay qué respaldar. El `.env` se vuelve a generar.
- Apagar: `tailscale serve --http=8096 off` en Windows y `docker compose -f ~/srv/searxng/compose.yml down` en el WSL.
- Subir de versión: elegir una etiqueta fechada en Docker Hub, cambiar etiqueta y huella en `compose.yml`, `docker compose up -d` y repetir las dos consultas de arriba.
