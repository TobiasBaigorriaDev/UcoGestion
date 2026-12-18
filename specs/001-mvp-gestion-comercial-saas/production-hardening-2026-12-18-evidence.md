# Endurecimiento previo a producción — 2026-12-18

Tareas T236AN–T236AP. Rama `fix/production-hardening`, commit `c18b42b`.

## Decisiones

| Tema | Antes | Ahora |
| --- | --- | --- |
| Conexiones | Un pool por módulo, sin manejo de errores | Un pool compartido y acotado (`DATABASE_POOL_MAX`, 20) que tolera conexiones perdidas |
| Apagado | SIGTERM terminaba con código 1 | Termina los pedidos en curso (15 s) y sale con 0; el colector de trazas caído no es fatal |
| IP del cliente | El límite de login veía la IP del proxy | Usa `X-Forwarded-For` solo si llega desde `UCONEXT_TRUSTED_PROXY_IPS` |
| `RATE_LIMIT_PEPPER` | Caía a un valor público del repositorio | Obligatorio en producción, 32 caracteres o más |
| Métricas | Públicas | `Authorization: Bearer <METRICS_TOKEN>`; 404 en el proxy público |
| Secretos | Un archivo para API, worker y web | `API_ENV_FILE` y `WORKER_ENV_FILE`; web no recibe secretos |

## Verificación

Sobre una copia limpia del commit:

- `lint`, `typecheck`, `build` y `build:images`: correctos.
- Pruebas: web 361, shared 44, ui 8.
- Navegador, suite `critical` en Chromium: 6 de 6 escenarios.
- API, 5 archivos afectados (incluye las imágenes reales): 22 de 22.

Antes del commit, en la carpeta de trabajo:

- Suite completa de API: 715 de 725 aprobadas, 1 fallida y 9 sin resultado porque se cerraron procesos de prueba («Worker exited unexpectedly», ya visto en Windows antes de estos cambios). La fallida era el contrato OpenAPI: se corrigió. Ese archivo y los dos interrumpidos (`category-lifecycle` y `authorization-read-http`) pasaron después por separado. No se repitió la suite completa.
- Suites HTTP con `DATABASE_POOL_MAX=1`: sin bloqueos por conexiones anidadas. 176 de 179 aprobadas; la fallida (el mismo contrato) y los dos archivos interrumpidos (`authorization-route-matrix` y `catalog-and-invitation-http`) pasaron al repetirlos con una conexión.
- Imagen real en contenedores: sin secretos no arranca; métricas sin credencial 401; sobrevive al reinicio de PostgreSQL sin reiniciarse; SIGTERM en 3 s con código 0.
- Imágenes reproducibles: compilación independiente idéntica.

`pnpm audit --prod`: de 31 avisos (5 críticos) a 2 moderados de `minimatch`, solo en herramientas de lint.

## Límites

- 10 pruebas raíz de despliegue requieren PowerShell 7, que no está instalado en este equipo.
- No se probó en un servidor real ni detrás de un proxy o CDN real.
