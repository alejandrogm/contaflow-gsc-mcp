# contaflow-gsc-mcp

MCP de solo lectura con el Search Console de **Contaflow**, el caso del Curso de IA para SEO.

Los datos son simulados. Las consultas son keywords reales del mercado contable en Colombia y México, y el sitio es el de Contaflow. Funciona igual que la herramienta `ranki_search_console` del MCP de Ranki, así que los skills que armes en el curso sirven igual para tu sitio.

## Requisitos

- Node.js 22.13 o más reciente (`node -v` para revisar)
- Git

## Instalación

```bash
git clone https://github.com/alejandrogm/contaflow-gsc-mcp.git
cd contaflow-gsc-mcp
npm install
```

La primera vez que corre descomprime el dataset en la carpeta `data`. Tarda menos de un segundo.

## Conectarlo en Claude Code

Desde la carpeta del repo:

```bash
claude mcp add contaflow-gsc-mcp -- node "$(pwd)/server.js" --version v0
```

En Windows (PowerShell):

```powershell
claude mcp add contaflow-gsc-mcp -- node "$PWD\server.js" --version v0
```

## Usar el dominio de tu copia del sitio

Si desplegaste tu propia copia de Contaflow, conéctalo con `--site-url` para que las URLs de Search Console coincidan con las de tu sitio:

```bash
claude mcp add contaflow-gsc-mcp -- node "$(pwd)/server.js" --version v0 --site-url https://tu-copia-de-contaflow/
```

Los datos son los mismos; solo cambia el dominio. Sin `--site-url` se usa `https://contaflow.ranki.workers.dev/`. La API local recibe la misma opción. Cuando cambies de versión, vuelve a incluirla.

## Versiones

El curso usa tres momentos de Contaflow. La tarjeta de cada clase dice cuál usar.

| Versión | Qué muestra | Clases |
| --- | --- | --- |
| `v0` | Contaflow antes de tocar el sitio | 6 a 12 (implementación) |
| `v1` | 6 semanas después de las ganancias prontas | 12 (al final) a 26 |
| `v2` | 12 semanas después, con URLs nuevas y problemas que hay que diagnosticar | 27 a 33 |

Para cambiar de versión, vuelve a conectarlo con otra versión. El nombre no cambia, así tus skills siguen funcionando:

```bash
claude mcp remove contaflow-gsc-mcp
claude mcp add contaflow-gsc-mcp -- node "$(pwd)/server.js" --version v1
```

Las fechas siempre son relativas a hoy. Los datos terminan hace 2 días, como en Search Console.

## Herramienta

Una sola herramienta, `search_console`, con las mismas acciones que `ranki_search_console`:

| Acción | Qué hace |
| --- | --- |
| `properties` | Lista la propiedad de Contaflow |
| `performance` | Clics, impresiones, CTR y posición por consulta, página, país, dispositivo o fecha |
| `sitemaps` | Sitemaps y URLs enviadas e indexadas |
| `url_inspection` | Estado de indexación de una lista de URLs |

La propiedad es `https://contaflow.ranki.workers.dev/`, o la URL que pases en `--site-url`.

## API para n8n y OpenBot

```bash
npm run api -- --version v0
```

Queda en `http://localhost:8787` con las mismas rutas que la API de Google Search Console:

| Método y ruta | Qué hace |
| --- | --- |
| `GET /webmasters/v3/sites` | Lista la propiedad |
| `POST /webmasters/v3/sites/{siteUrl}/searchAnalytics/query` | Rendimiento |
| `GET /webmasters/v3/sites/{siteUrl}/sitemaps` | Sitemaps |
| `POST /v1/urlInspection/index:inspect` | Inspección de una URL |

Ejemplo:

```bash
curl -X POST "http://localhost:8787/webmasters/v3/sites/https%3A%2F%2Fcontaflow.ranki.workers.dev%2F/searchAnalytics/query" \
  -H "content-type: application/json" \
  -d '{"startDate":"2026-11-01","endDate":"2026-11-30","dimensions":["query"],"rowLimit":10}'
```

Si n8n corre en Docker, usa `http://host.docker.internal:8787` en vez de `localhost`.

Para usar otro puerto: `PORT=9000 npm run api -- --version v0`.

## Solo lectura

No hay ninguna acción que escriba. Cualquier método que intente escribir responde 405.

## Pruebas

```bash
npm test
```
