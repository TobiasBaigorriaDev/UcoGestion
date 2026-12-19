# Plan técnico — MVP Sistema de Gestión Comercial SaaS — ESTADO: APROBADO

> D01 (§6.4) y D02 (§11.1.1) están resueltas e incorporadas al spec. Plan aprobado por la autorización explícita de completar todo lo necesario para dejar el proyecto listo para build.

> **D03 (§22), aprobado el 2026-10-11:** el usuario respondió «apruebo» a la propuesta de RF-317–RF-323 y su diseño, incluida la superficie POS offline y comprobante HTML local. Habilita las tareas D03 con TDD; no cierra pendientes previos.

## 1. Objetivo y restricciones

Implementar el spec cerrado como un SaaS web/PWA multi-tenant, con PostgreSQL como fuente de verdad, POS online y continuidad offline limitada. El diseño será un monolito modular TypeScript desplegado como aplicaciones web, API y worker del mismo repositorio y artefacto backend. No se introducen microservicios, event sourcing, CQRS distribuido, Redis ni Kubernetes.

`constitution.md` es la norma técnica transversal del proyecto y este plan se ajusta a ella. `DESIGN.md` es la convención visual aplicable: UcoNext, mobile-first, Plus Jakarta Sans, paleta verde, superficies glass moderadas, contraste mínimo 4.5:1 y degradación de blur en dispositivos modestos. `AGENTS.md` funciona como guía operativa derivada de estos documentos y no altera su precedencia.

## 2. Base técnica y decisiones propuestas

| Área | Decisión | Justificación |
| --- | --- | --- |
| Repositorio | `pnpm` workspaces + Turborepo | Mantiene tres paquetes compartidos y dos aplicaciones con bajo costo cognitivo. |
| Frontend | Next.js App Router + React + TypeScript | Soporta PWA, layouts responsive y composición server/client sin duplicar aplicaciones. |
| Backend | NestJS modular | DI, guards, pipes, módulos y testing encajan con el número de dominios y reglas de autorización. |
| API | REST JSON versionada en `/api/v1` | Contrato simple para web, PWA, sincronización y futuras integraciones. No se usarán Server Actions para mutaciones de negocio. |
| Persistencia | PostgreSQL + `node-postgres` + Drizzle ORM/Kit | Drizzle cubre esquema y CRUD; SQL explícito cubre locks, RLS, constraints y consultas especializadas. |
| Tenancy | Esquema compartido con `organization_id`, FKs compuestas y RLS | Menor costo operativo con aislamiento en aplicación, constraints y base de datos. |
| Contexto RLS | Transacción obligatoria por unidad de trabajo + `SET LOCAL` | Evita fuga de contexto entre conexiones del pool. |
| Concurrencia | `READ COMMITTED`, locks pesimistas ordenados y constraints | Resuelve stock/caja sin elevar todo el sistema a `SERIALIZABLE`. Los errores transitorios se reintentan de forma acotada. |
| Cantidades/dinero | PostgreSQL `numeric(20,3)`/`numeric(20,2)` + `decimal.js`; JSON decimal como string | Evita `float`/`number` y conserva reglas `HALF_UP` end-to-end. |
| Auth online | Sesiones opacas persistidas en PostgreSQL y cookie segura | Permite revocación inmediata sin listas de bloqueo JWT. |
| Validación | Zod 4 en contratos compartidos y pipes Nest propios | Un esquema valida API, cliente y payload offline sin compartir entidades de infraestructura. |
| Estado frontend | TanStack Query para servidor; Zustand solo para sesión/contexto POS; React Hook Form + Zod | Separa caché remota, estado efímero y validación de formularios. |
| Persistencia offline | Dexie sobre IndexedDB, cifrado por registro y cola append-only | IndexedDB es la persistencia PWA adecuada; Dexie simplifica transacciones y migraciones locales. |
| Desbloqueo offline | PIN por usuario/dispositivo, Argon2id y claves Web Crypto no exportables | Equilibra compatibilidad del navegador, cifrado en reposo y dispositivo autorizado. |
| Integridad offline | JWS de grant + ECDSA P-256 por dispositivo + secuencia/hash chain por sesión | Vincula configuración, identidad, dispositivo y orden de operaciones; no depende solo del reloj local. |
| Idempotencia | Registro permanente por operación + hash canónico del request | Los reintentos concurrentes devuelven el resultado original y detectan reutilización con otro payload. |
| Jobs | Outbox y worker PostgreSQL con `FOR UPDATE SKIP LOCKED` | Emails y exportaciones asíncronas sin agregar Redis. |
| Archivos | Almacenamiento S3-compatible mediante puerto | Archivos de las capacidades aprobadas; el proveedor queda reemplazable. |
| PDFs | `@react-pdf/renderer`; CSV en streaming | Comprobantes pequeños síncronos y reportes asíncronos paginados. |
| Observabilidad | Pino JSON + OpenTelemetry OTLP + métricas Prometheus + health checks Nest | Señales portables y correlacionadas sin fijar proveedor. |
| Tests | Vitest, Supertest, Testcontainers PostgreSQL, Playwright, axe-core y fast-check | Las garantías RLS, transaccionales y offline se prueban con infraestructura real; mocks solo en lógica pura. |
| Despliegue | Contenedores `web`, `api` y `worker`, PostgreSQL administrado y object storage | Un único monolito modular con procesos escalables independientemente, sin microservicios. |

## 3. Arquitectura lógica

```text
Browser / PWA
  ├─ Next.js shell + módulos UI
  ├─ IndexedDB cifrado + cola offline
  └─ Service Worker (app shell y coordinación de sync)
           │ HTTPS, REST, cookie + CSRF / device proof
           ▼
NestJS modular monolith
  ├─ HTTP controllers + validation + guards
  ├─ application use cases + policy checks
  ├─ domain policies/value objects/state machines
  ├─ Drizzle repositories + SQL crítico
  ├─ audit + idempotency + transactional outbox
  └─ worker entrypoint (email, reports, cleanup)
           │ transaction + SET LOCAL + RLS
           ▼
PostgreSQL ─────────────── S3-compatible object storage
```

Los controladores solo adaptan HTTP. Los casos de uso poseen el límite transaccional. Las entidades/políticas de dominio no importan NestJS, Drizzle ni componentes web. Los módulos se comunican mediante servicios de aplicación o puertos públicos; no acceden a tablas ajenas desde controladores. `reports` es la excepción controlada: posee consultas read-only que cruzan módulos bajo RLS y autorización.

## 4. Estructura de archivos prevista

```text
/
├─ apps/
│  ├─ web/
│  │  ├─ app/
│  │  │  ├─ (auth)/login/ reset-password/ accept-invitation/
│  │  │  ├─ (app)/[organizationId]/[branchId]/
│  │  │  │  ├─ dashboard/ pos/ catalog/ inventory/ cash/
│  │  │  │  ├─ customers/ suppliers/ purchases/ expenses/
│  │  │  │  ├─ reports/ audit/ users/ settings/
│  │  │  ├─ manifest.ts
│  │  │  ├─ global-error.tsx
│  │  │  └─ layout.tsx
│  │  ├─ src/
│  │  │  ├─ features/<domain>/{api,components,hooks,schemas}/
│  │  │  ├─ lib/api/{client,problem-details,query-client}.ts
│  │  │  ├─ lib/auth/ lib/tenant-context/ lib/format/
│  │  │  ├─ offline/
│  │  │  │  ├─ db/{schema,migrations,encrypted-store}.ts
│  │  │  │  ├─ crypto/{argon2,keys,envelope,canonicalize}.ts
│  │  │  │  ├─ grants/ queue/ sync/ session-chain/
│  │  │  │  └─ service-worker/
│  │  │  └─ test/{fixtures,fake-indexeddb}/
│  │  ├─ public/icons/
│  │  ├─ next.config.ts
│  │  └─ playwright.config.ts
│  └─ api/
│     ├─ src/
│     │  ├─ main.ts
│     │  ├─ worker.ts
│     │  ├─ app.module.ts
│     │  ├─ core/
│     │  │  ├─ auth/ tenancy/ authorization/ database/
│     │  │  ├─ idempotency/ audit/ outbox/ objects/
│     │  │  ├─ errors/ validation/ observability/ security/
│     │  │  └─ decimal/ time/
│     │  ├─ database/
│     │  │  ├─ schema/{identity,organization,catalog,inventory}.ts
│     │  │  ├─ schema/{cash,sales,purchases,expenses,offline}.ts
│     │  │  ├─ schema/{audit,jobs,reports}.ts
│     │  │  ├─ migrations/
│     │  │  └─ seeds/
│     │  └─ modules/
│     │     ├─ auth/ platform-admin/ organizations/ users/ branches/
│     │     ├─ catalog/ inventory/ cash/ sales/ customers/
│     │     ├─ suppliers/ purchases/ expenses/ offline-sync/
│     │     └─ audit/ dashboard/ reports/
│     ├─ test/{integration,e2e,concurrency,security}/
│     └─ drizzle.config.ts
├─ packages/
│  ├─ shared/src/{contracts,enums,value-schemas,problem-details}/
│  ├─ ui/src/{tokens,primitives,patterns,forms,feedback}/
│  └─ config/{typescript,eslint,vitest}/
├─ ops/
│  ├─ docker/ compose.yaml
│  ├─ migrations/ run-migrations.ps1
│  ├─ backup/ backup.ps1
│  ├─ restore/ restore-runbook.md
│  └─ observability/{otel-collector,prometheus-alerts}/
├─ package.json
├─ pnpm-workspace.yaml
├─ turbo.json
└─ .env.example
```

Cada módulo backend usa `domain/`, `application/`, `infrastructure/` y `presentation/http/` solo cuando tenga contenido real. Módulos CRUD simples pueden agrupar archivos, pero conservan la dirección de dependencias `presentation → application → domain`, con infraestructura implementando puertos.

## 5. Módulos y responsabilidades

| Módulo | Responsabilidad y API interna |
| --- | --- |
| `auth` | Usuarios globales, password Argon2id, sesiones opacas, reset, CSRF y rate limits. |
| `platform-admin` | Provisioning excepcional con pool/rol DB restringido y auditoría global. |
| `organizations` | Perfil, moneda, timezone, medios de pago y bloqueo estructural. |
| `users` | Membresías, OWNER invariant, sucursales asignadas e invitaciones. |
| `branches` | Sucursales, cajas y su activación/inactivación. |
| `catalog` | Ítems, tipos/unidades, categorías, precios y snapshots de catálogo. |
| `inventory` | Balance por sucursal, ledger, ajustes, transferencias, mínimos e incidencias offline. |
| `cash` | Sesiones, dispositivo exclusivo, movimientos, cierres, diferencias y conciliaciones. |
| `sales` | Cotización no persistida, confirmación, pagos mixtos, recibo y anulación. |
| `customers` | Ficha global tenant y permisos diferenciados de CASHIER. |
| `suppliers` | Ficha global tenant y lectura contextual de EMPLOYEE. |
| `purchases` | Compra `PENDING_PAYMENT`/`PAID`, pago total, inventario y anulación. |
| `expenses` | Gastos pagados, efecto de caja y anulación total. |
| `offline-sync` | Grants, bootstrap, envelopes firmados, hash chains, push/pull, conflictos y late data. |
| `audit` | Eventos append-only, consultas autorizadas y redacción. |
| `dashboard` | Agregados operativos sin costo/margen. |
| `reports` | Read models, filtros, exports CSV/PDF y jobs. |

## 6. Modelo de datos y constraints

### 6.1 Convenciones

- PK UUID v4 generada con `crypto.randomUUID()`; las operaciones offline generan el UUID en el cliente.
- Todas las tablas tenant incluyen `organization_id`; toda relación tenant usa FK compuesta `(organization_id, foreign_id)` hacia una clave única equivalente.
- Fechas en `timestamptz` UTC; la zona de organización solo interpreta entrada, presentación y límites de reportes.
- Dinero `numeric(20,2)`, cantidad `numeric(20,3)`, porcentaje `numeric(7,4)`. El API intercambia estos valores como strings canónicos.
- Estados como `text` con `CHECK`; evita la rigidez de enums PostgreSQL en migraciones futuras.
- Filas mutables llevan `version bigint` para optimistic concurrency y `updated_at`.
- Recursos con historia se desactivan mediante `status`; la eliminación física usa FK `RESTRICT` y un caso de uso que comprueba ausencia de referencias.
- SKU, barcode, identificadores fiscales, nombres de sucursal/caja y email usan columnas normalizadas e índices únicos según el spec. Los inactivos conservan la reserva del valor.

### 6.2 Tablas principales

| Área | Tablas y campos esenciales |
| --- | --- |
| Identidad | `users`, `auth_sessions(token_hash, idle_expires_at, absolute_expires_at, revoked_at)`, `password_reset_tokens`, `platform_admins`, `security_audit_events`. |
| Tenant | `organizations(base_currency, timezone, profile, operational_history_started_at)`, `memberships(role,status,revoked_at)`, `membership_branches`, `invitations(status,token_hash,expires_at)`. |
| Sucursales | `branches(status,name_norm)`, `cash_registers(status,name_norm)`, `payment_method_settings(method,enabled)`. |
| Catálogo | `catalog_categories`, `expense_categories`, `catalog_items(type,track_inventory,base_unit,price,price_version,status,sku_norm,barcode_norm,structural_locked_at)`. |
| Inventario | `branch_stocks(quantity,version)`, `stock_thresholds`, `inventory_movements(delta,source_type,source_id,source_line_id,effect_kind)`, `inventory_adjustments`, `stock_transfers`, `stock_transfer_lines`, `inventory_incidents`, `inventory_incident_sources`, `inventory_incident_corrections`. |
| Caja | `cash_sessions(status,owner_user_id,device_id,opening_cash,expected_cash,server_sync_seq,completeness)`, `cash_session_state_transitions`, `cash_movements(type,amount,source)`, `cash_closures`, `cash_difference_reviews`, `cash_session_conflicts`, `late_recovered_operations`. La exclusión única se aplica solo a la sesión normal bloqueante de una caja; una apertura offline incompatible se conserva como otra fila `CONFLICTED`. |
| Ventas | `sales(customer_id,currency,subtotal,discount,total,client_operation_id,receipt_snapshot)`, `sale_items` con snapshots, `sale_payments`, `sale_cancellations`, `sale_refunds`; estado actual derivado de confirmación/cancelación. |
| Partes | `customers(status,tax_id_norm,...)`, `suppliers(status,tax_id_norm,...)`. |
| Compras | `purchases(supplier_id,currency,total,client_operation_id)`, `purchase_items` con snapshots, `purchase_payments`, `purchase_cancellations`, `purchase_payment_reversals`; estado actual derivado de confirmación/pago/cancelación. |
| Gastos | `expenses(expense_category_id,amount,method,concept)`, `expense_cancellations`; estado actual derivado de creación/cancelación. |
| Offline | `devices(status,public_key,last_seen_at,last_config_version)`, `device_delivery_certificates(cert_id,context_hash,public_key_thumbprint,version)`, `offline_grants(jti,payload_hash,expires_at,revoked_at)`, `sync_operations(device_seq,session_seq,payload_hash,prev_hash,status)`, `sync_delivery_challenges(jti_hash,expires_at,used_at)`, `sync_checkpoints`, `configuration_versions`, `sync_conflicts`. Localmente, una base física por organización/dispositivo contiene stores particionados por identidad y una `delivery_queue` común con sobres opacos. |
| Transversal | `idempotency_records(scope,key,request_hash,status,response_code,response_body,resource_id,actor_user_id,branch_id,authorization_class)`, `audit_events`, `outbox_jobs`, `report_exports`, `object_files`. |

### 6.3 Ledger y proyecciones

`inventory_movements` y `cash_movements` son ledgers append-only; `branch_stocks.quantity` y `cash_sessions.expected_cash` son proyecciones transaccionales. Inventario usa unique `(organization_id, source_type, source_id, source_line_id, effect_kind)`, con todas esas columnas NOT NULL; TRANSFER_OUT/TRANSFER_IN distinguen los dos efectos. Caja usa unique `(organization_id, source_type, source_id, effect_kind)` consolidando líneas del mismo efecto. Movimiento y proyección se confirman juntos. El verificador alerta divergencias sin autocorregir.

`audit_events`, `inventory_movements`, `cash_movements`, el contenido económico confirmado y sus snapshots no admiten `UPDATE`/`DELETE` por el rol runtime. Los cambios de estado aprobados se representan mediante registros append-only de pago, cancelación o transición; una proyección mutable separada puede exponer el estado actual mediante funciones o repositorios acotados. El rol runtime no puede modificar líneas, importes ni snapshots. Triggers defensivos rechazan esas mutaciones aun ante errores de repositorio. Las reversiones insertan documentos/movimientos compensatorios.

### 6.4 D01 — Preservación histórica offline aprobada

RF-302–RF-308 complementan RF-06/07, RF-54/55 y RF-159/160. Se distinguen historial confirmado e incertidumbre offline: ambos bloquean cambios destructivos o estructurales, pero solo la ausencia demostrada de ambos permite esos cambios. Desactivar no libera referencias ni versiones; se mantienen los permisos y precondiciones de cada recurso.

Persistencia: `offline_configuration_exposures` registra organización, dispositivo, grant/época y versión que pudo usarse; `offline_exposure_resources` identifica los maestros alcanzados. Las relaciones usan FKs tenant compuestas. La moneda utiliza además `organizations.currency_permanently_locked_at` y una referencia a la declaración auditada de dispositivo irrecuperable. Este bloqueo es irreversible en el MVP aunque reaparezca el dispositivo. La incertidumbre de productos solo puede liberarse mediante prueba posterior; si se descubre historia real, pasa a aplicar el bloqueo histórico.

Implementación de lifecycle de catálogo: las exposiciones append-only referencian identidades tenant persistentes de ítems/categorías. Así conservan la evidencia aun cuando el maestro sin historia se borre tras liberar la exposición. Cada versión firmada registra `config_epoch`; las mutaciones de estado, estructura y borrado del catálogo avanzan la época bajo el lock de organización, y un grant nuevo solo acepta una versión de la época actual. Las rutas NestJS `/api/v1/catalog/items/:id/status`, `/structure`, `DELETE /api/v1/catalog/items/:id`, `/api/v1/catalog/categories/:id/status` y `DELETE /api/v1/catalog/categories/:id` exigen sesión tenant, CSRF, `If-Match` e `Idempotency-Key`.

La exposición se registra transaccionalmente ANTES de entregar configuración/grant utilizable. Una respuesta perdida conserva la exposición; un reintento es idempotente. Expiración, logout, revocación, ausencia de operaciones en servidor y declaración de pérdida nunca la liberan por sí solos. Las versiones necesarias para historia o exposición no se purgan.

La barrera para cambios estructurales congela de forma durable la creación local bajo la época anterior en todas las identidades/pestañas relevantes, drena operaciones y obtiene un checkpoint firmado con secuencia/hash y ACKs definitivos. El servidor confirma continuidad y cierre de todas las autorizaciones relevantes. Un checkpoint ordinario de sync no basta si aún permite crear operaciones con esa configuración. Un dispositivo inaccesible conserva incertidumbre.

Bajo el lock de lifecycle de organización y después los de catálogo en orden canónico, se revalidan historial, exposiciones, versiones y bloqueo permanente antes de confirmar la mutación con auditoría e idempotencia. Bootstrap/emisión de grants, liberación de exposiciones, primera operación y declaración de irrecuperable usan la misma coordinación: no puede aparecer una autorización antigua entre la prueba y el commit. Un cambio de versión no reactiva grants anteriores. Tras el commit, un dispositivo solo reanuda con configuración y autorización nuevas verificadas.

El ámbito se limita a moneda, semántica estructural y eliminación de recursos efectivamente referenciables offline; no impide cambios de precio ni convierte una descarga pública en historia. La desactivación de sucursal conserva las restricciones específicas de RF-28; D01 no autoriza omitirlas.

Las operaciones tardías usan la versión histórica para moneda, unidad, tipo y control de inventario y conservan sus IDs originales. No se altera el snapshot del cierre excepcional. La UI distingue bloqueo histórico, incertidumbre pendiente y bloqueo permanente de moneda sin revelar dispositivos u operaciones fuera de scope.

Pruebas obligatorias: configuración entregada con respuesta perdida; checkpoint obsoleto; grants múltiples; dos dispositivos donde solo uno sincronizó; nueva operación frente a barrera; cambio frente a emisión de grant; pérdida/reaparición del dispositivo; moneda permanentemente bloqueada; liberación sin historia; pendientes que revelan historia; desactivación y late data íntegra.

## 7. Tenancy, seguridad y autorización

### 7.1 RLS y unidad de trabajo

El pool usa un rol `uco_app` sin `BYPASSRLS`. Toda unidad de trabajo tenant:

1. obtiene un `PoolClient`;
2. ejecuta `BEGIN`;
3. ejecuta `SELECT set_config('app.organization_id', $1, true)`, `app.user_id` y `app.request_id`;
4. verifica membresía/rol/scope vigentes para comandos online; la ingestión histórica usa exclusivamente §11.3.1 dentro de la misma transacción, sin omitir identidad ni RLS;
5. ejecuta repositorios únicamente con `TenantTransaction`;
6. inserta auditoría/outbox/idempotencia;
7. confirma o revierte y libera la conexión.

La política RLS base usa `organization_id = nullif(current_setting('app.organization_id', true),'')::uuid`; sin contexto resulta en cero filas/default deny. RLS delimita tenant. `AuthorizationService` y guards aplican permisos y sucursales; los constraints compuestos impiden asociaciones cruzadas aunque falle una validación de aplicación.

`platform-admin` usa un pool separado y un rol DB limitado a funciones de provisioning explícitas; no reutiliza el pool tenant ni obtiene acceso operativo general.

Los flujos que todavía no poseen organización activa se separan explícitamente de las unidades de trabajo tenant:

- login, reset y descubrimiento de membresías usan repositorios globales con grants mínimos sobre tablas de identidad y una vista segura de membresías del usuario autenticado;
- el dispatcher de outbox usa una función `SECURITY DEFINER` con `search_path` fijo; su propietario es un rol NOLOGIN sin BYPASSRLS, con privilegios y política RLS exclusivos para reclamar metadatos de outbox entre organizaciones mediante lease. No tiene acceso a tablas comerciales. Solo el worker tiene EXECUTE; PUBLIC y el rol web no lo tienen. La función no acepta SQL ni tenant arbitrario y devuelve únicamente job ID, organization ID, tipo y lease; el payload se lee después bajo RLS tenant;
- cada handler abre después una `TenantTransaction`, reconstruye `organization_id`/actor/scope y vuelve a autorizar antes de leer datos o producir archivos;
- provisioning y recuperación OWNER siguen usando el pool de plataforma separado.

Ninguno de estos mecanismos concede `BYPASSRLS` a `uco_app` ni permite enumerar datos tenant.

### 7.2 Sesiones online

- Cookie `__Host-uco_session`, `HttpOnly`, `Secure`, `SameSite=Lax`, sin `Domain`, path `/`.
- Token aleatorio de 256 bits; solo su SHA-256 se persiste. Expiración idle de 12 h y absoluta de 7 días; sin “recordarme” en MVP.
- Password Argon2id server-side con parámetros almacenados y rehash transparente al iniciar sesión.
- CSRF synchronizer token ligado a sesión, header `X-CSRF-Token`, validación `Origin`/`Sec-Fetch-Site` y JSON estricto en mutaciones.
- Cambio de contraseña, reset, desactivación de usuario y revocación invalidan sesiones aplicables. Cada request vuelve a validar membresía y scope.
- Reset/invitación usan tokens aleatorios de un solo uso almacenados hasheados; las respuestas públicas no revelan si existe el email.
- Rate limit persistente en PostgreSQL para login/reset/invitaciones por IP y email normalizado; rate limit general adicional en reverse proxy.

### 7.3 Políticas de autorización

`packages/shared` define `Role` y `Permission` fijos. Nest registra globalmente `SessionGuard`, `TenantGuard`, `PermissionGuard` y `BranchScopeGuard`; `DeviceSessionPolicy` valida las operaciones de caja. Los guards rechazan temprano, pero el caso de uso repite las comprobaciones sensibles dentro de la transacción para evitar TOCTOU.

Login/reset y provisioning tienen políticas explícitas separadas. `sync/push` con sesión vigente y el canal `delivery/push` sin sesión del actor convergen en la misma ingestión histórica de §11.3.1. El segundo exige certificado firmado, challenge de un solo uso y prueba de posesión del dispositivo; su guard solo admite entrega y ACK mínimo. Ninguna ruta omite RLS. Las pruebas comprueban que la excepción no alcanza lectura ni mutaciones ordinarias.

Los maestros globales tenant —catálogo, clientes, proveedores— no se filtran por sucursal para OWNER/ADMIN. Sus operaciones asociadas sí. CASHIER/EMPLOYEE reciben DTOs proyectados sin campos prohibidos; no se confía en ocultar columnas desde React.

La vista Productos muestra el saldo de la sucursal activa para ítems inventariables. `GET /api/v1/catalog/items` proyecta `trackInventory` para distinguir ítems sin control de stock; la cantidad se consulta mediante el endpoint existente `GET /api/v1/inventory/stocks` bajo el scope de sucursal. La web reúne todas sus páginas antes de presentar saldos y trata una fila ausente o una consulta fallida como stock no disponible, nunca como cero. La clave de consulta incluye organización y sucursal.

### 7.4 Seguridad web

HTTPS obligatorio; CSP con nonce, `object-src 'none'`, `base-uri 'self'`, `frame-ancestors 'none'`, Trusted Types donde esté disponible, `nosniff`, Referrer Policy y Permissions Policy mínima. El service worker se sirve con `no-cache` y CSP propia. Los artefactos aprobados generados por el sistema usan nombre generado, content type/disposition seguro, tamaño acotado y almacenamiento sin ejecución activa. El MVP no incorpora una función genérica de uploads.

## 8. Contratos HTTP

### 8.1 Convenciones

- Base `/api/v1`; JSON UTF-8; decimal y cantidad como string; IDs UUID.
- Contexto: `X-Organization-Id`; las rutas con sucursal llevan `branchId` y se valida el scope. El “contexto activo” del cliente nunca sustituye estas verificaciones.
- Mutaciones de documentos/movimientos exigen `Idempotency-Key`; modificaciones CRUD usan `If-Match` con `version`.
- Errores `application/problem+json`: `type`, `title`, `status`, `code`, `detail`, `instance`, `traceId`, `fieldErrors`; conflictos incluyen versión/total vigente seguro.
- Listados usan cursor opaco y `limit` acotado. Filtros se validan con allowlists.
- Zod 4 es fuente de contrato request/response. Nest usa pipes/decorators internos que reciben el schema; OpenAPI se genera en CI y se compara por snapshot.

### 8.2 Endpoints por capacidad

| Prefijo | Endpoints principales |
| --- | --- |
| `/auth` | `login`, `logout`, `me`, `csrf`, `forgot-password`, `reset-password`, `accept-invitation`. |
| `/platform/organizations` | `POST` provisioning; recuperación OWNER explícita. |
| `/organizations` | listar membresías, contexto, perfil, moneda/timezone, medios de pago. |
| `/memberships`, `/invitations` | alta, cambios de rol/scope, revocación, reenvío. |
| `/branches`, `/cash-registers`, `/devices` | CRUD/estado y autorización/revocación de dispositivo. |
| `/catalog/items`, `/catalog/categories`, `/expense-categories` | CRUD, estado, precios, umbrales y búsqueda/barcode. |
| `/inventory` | stocks, movements, `adjustments`, `transfers`, `incidents/:id/resolve`. |
| `/cash-sessions` | `open`, movements, `begin-close`, `final-sync`, `close`, conflict reconciliation, unrecovered-device close, difference review. |
| `/sales` | `quote`, `POST` confirmación, `:id/cancel`, `:id/receipt`, `:id/receipt.pdf`. |
| `/customers`, `/suppliers` | CRUD/estado con proyecciones por rol. |
| `/purchases` | `POST`, `:id/pay`, `:id/cancel`. |
| `/expenses` | `POST`, `:id/cancel`. |
| `/offline` | `authorize`, `bootstrap`, `sync/push`, `sync/pull`, `delivery/challenge`, `delivery/push`, `session-finalize`, `status`. `delivery/*` no confía en cookies ni `X-Organization-Id`: deriva el tenant de un certificado servidor y limita la respuesta a challenge/ACK. |
| `/dashboard`, `/reports` | agregados, datasets filtrados, `exports`, descarga firmada. |
| `/audit` | búsqueda autorizada append-only. |
| `/health/live`, `/health/ready`, `/metrics` | operación; métricas protegidas por red/credencial técnica. |

`POST /sales/quote` es stateless: no crea una venta. Devuelve precios/versiones y total. `POST /sales` vuelve a calcular; ante cambio de precio retorna `409 PRICE_CHANGED` con cotización actual para aceptación y reintento con la misma intención pero nueva clave.

## 9. Transacciones, locking e idempotencia

### 9.1 Patrón común

Cada comando crítico ejecuta: autenticar y validar autorización mínima para el comando → adquirir idempotencia → cargar y bloquear agregados en orden canónico → revalidar tenant/rol/scope/estado/versiones → calcular con Decimal → persistir documento y snapshots → insertar ledgers/proyecciones → auditoría/outbox → guardar respuesta idempotente → commit.

La tabla `idempotency_records` tiene unique `(organization_id, scope, key)`. El INSERT concurrente espera al competidor. SHA-256 del payload canónico RFC 8785 distingue replay de reutilización. Antes de devolver una respuesta persistida se revalidan los permisos actuales sobre recurso y sucursal; ser el actor original NO exime de autorización. Otro actor o uno revocado no lee la respuesta por conocer la clave. La ingestión histórica usa una clase separada, verifica dispositivo/actor/envelope originales y devuelve solo ACK mínimo. Un hash diferente produce `409 IDEMPOTENCY_KEY_REUSED`; el registro vive mientras exista el negocio.

### 9.1.1 Jerarquía global de locks

Jerarquía global: idempotencia → organización/sucursal cuando se coordina lifecycle → caja (`cash_registers`) al coordinar apertura/conflicto/cierre → sesiones por ID → documento cabecera → catálogo/versiones por ID → conjunto completo de stock por `(branch_id, item_id)` → incidencias/proyecciones. Solo se toman locks necesarios y nunca en orden inverso. Para anulación/pago, los IDs se leen inicialmente sin lock y se revalidan después de bloquear primero la sesión. Los reintentos repiten autorizaciones y validaciones.

Deadlocks/`40001`/`40P01` admiten hasta tres reintentos internos con jitter solo si el caso de uso conserva exactamente la misma clave. Después se devuelve `409 CONCURRENT_MODIFICATION` o `503 RETRYABLE_TRANSACTION` sin efectos parciales.

### 9.2 Inventario

Toda operación reúne todos los pares afectados `(branch_id, item_id)`, los ordena globalmente y bloquea `branch_stocks` con `FOR UPDATE` exactamente en ese orden. Tras adquirirlos valida estado y cantidades. Venta online, decremento, transferencia y anulación de compra exigen saldo suficiente. Compra/ajuste positivo incrementan. Venta offline sincronizada puede cruzar cero: inserta movimiento, actualiza saldo y crea/actualiza `inventory_incident` en la misma transacción.

Transferencia construye la unión de filas origen y destino y la bloquea por `(branch_id, item_id)` sin agrupar por dirección. Inserta header/líneas y dos movimientos por línea. Cada efecto usa una identidad única `(source_type, source_id, source_line_id, effect_kind)`, con `effect_kind=TRANSFER_OUT|TRANSFER_IN`; un constraint permite ambos efectos legítimos y rechaza repetir cualquiera. No existe estado intermedio.

### 9.3 Caja

Toda operación online ordinaria de efectivo bloquea sesión, valida OPEN, dispositivo, permisos y saldo, e inserta movimiento/proyección atómicamente. Se usa efectivo aplicado, no recibido. La ingestión histórica dispone de vías explícitas para OPEN, CONFLICTED y late data de CLOSED_WITH_UNRECOVERED_DEVICE; no reutiliza la política online OPEN-only ni permite nuevas operaciones en estados finales.

Toda apertura online o importación offline bloquea `cash_registers`. Online rechaza si existe cualquier sesión OPEN/CLOSING/CONFLICTED. El índice parcial unique `(organization_id, cash_register_id) WHERE status IN ('OPEN','CLOSING')` incluye sesiones de ambos orígenes: una apertura offline compatible pasa a OPEN. Una incompatible se conserva como otra fila CONFLICTED, fuera del índice, sin cambiar el estado de la preexistente.

El cierre normal usa un protocolo idempotente en dos barreras:

1. El dispositivo propietario congela localmente nuevas operaciones de la sesión y drena su cola. Operaciones selladas antes de la congelación todavía pueden ingresar al servidor.
2. `begin-close` recibe checkpoint firmado y versión, toma locks caja/sesión y comprueba que todas las operaciones hasta ese checkpoint estén aplicadas con ACK definitivo. Solo entonces confirma OPEN→CLOSING con `close_attempt_id`. Rechaza nuevos envelopes; acepta replay de los ya aplicados. La congelación local persiste entre pestañas y reloads.
3. `final-sync` verifica cadena, secuencia, ACKs y ausencia de pendientes/fallos/reintentos. Recalcula `expected_cash` dentro de la transacción bloqueada y recién entonces habilita ingresar el contado.
4. `close` vuelve a bloquear sesión, valida close_attempt_id, versión y estado, verifica/recalcula esperado y confirma snapshot, revisión y transición final juntos. Una respuesta perdida usa la misma clave idempotente.
5. `abort-close` exige usuario autorizado y dispositivo operativo: CASHIER solo su sesión; OWNER/ADMIN dentro de scope. Invalida close_attempt_id, audita y confirma CLOSING→OPEN. Un formulario antiguo no puede cerrar tras aborto/reapertura. Una caída deja CLOSING recuperable; un dispositivo irrecuperable usa cierre excepcional.

La conciliación conserva CONFLICTED durante su preparación y exige congelación local, checkpoint, versión y locks antes de confirmar CLOSED_CONFLICT_RESOLVED. No introduce CONFLICTED→CLOSING. OWNER/ADMIN registra contado, diferencia, motivo y auditoría. Si falta el dispositivo, usa cierre excepcional. Un conflicto comercial aceptado recibe ACKED con referencia a la incidencia; no es una operación pendiente de transporte.

### 9.4 Ventas

La confirmación online bloquea sesión, catálogo/precio y stock; valida pagos activos, calcula líneas `quantity × unit_price`, redondea cada línea `HALF_UP`, suma subtotal, calcula descuento y valida pagos/vuelto. Persiste snapshots, movimientos de stock/caja, recibo y auditoría en una transacción. Una venta cero conserva sesión, stock y recibo, pero no crea pago cero.

La anulación bloquea primero sesión de reintegro si existe, después venta, catálogo y stocks según §9.1.1. Verifica CONFIRMED y crea cancelación, refunds históricos y movimientos compensatorios sin modificar líneas originales.

### 9.5 Compras y gastos

Compra PAID confirma documento, stock, pago y caja atómicamente. EMPLOYEE siempre crea PENDING_PAYMENT. El pago posterior bloquea sesión si es efectivo y después compra; unique `(organization_id, purchase_id)` impide segundo pago. La anulación sigue la misma jerarquía y rechaza una reversión sin stock.

Gasto confirmado es inmutable. Su anulación total crea un registro separado; si fue efectivo, registra ingreso compensatorio en una sesión válida. Reportes excluyen anulados del neto sin ocultarlos.

## 10. Máquinas de estado

| Agregado | Estados y transiciones permitidas |
| --- | --- |
| Invitation | `PENDING → ACCEPTED | EXPIRED | REVOKED`; reenvío revoca token anterior. |
| Membership | `ACTIVE ↔ INACTIVE`, `ACTIVE → REVOKED`; invariant de al menos un OWNER activo. |
| Catalog/Customer/Supplier/Branch/Register | `ACTIVE ↔ INACTIVE`; delete solo sin historia. |
| Device | `ACTIVE → REVOKED`; revocado solo sincroniza operaciones anteriores legítimas. |
| Sale | creación directa `CONFIRMED → CANCELLED`; sin borrador ni segunda cancelación. |
| Purchase | creación `PENDING_PAYMENT | PAID`; `PENDING_PAYMENT → PAID`; ambos → `CANCELLED`. |
| Expense | creación `CONFIRMED → CANCELLED`. |
| CashSession servidor | Normal: `OPEN → CLOSING → CLOSED`, con `CLOSING → OPEN` por aborto auditado. Una apertura offline incompatible se conserva como una fila separada `CONFLICTED → CLOSED_CONFLICT_RESOLVED`; la sesión preexistente conserva su estado. Excepcional: `OPEN | CLOSING | CONFLICTED → CLOSED_WITH_UNRECOVERED_DEVICE` según autorización y evidencia disponible. |
| Cash difference | `PENDING_REVIEW → REVIEWED`; `SELF_REVIEW` es atributo de la transición. |
| Inventory incident | `OPEN → PENDING_REVIEW → RESOLVED`; nueva venta conflictiva devuelve a `OPEN`. |
| Local sync operation | PENDING → SYNCING → ACKED o SECURITY_REJECTED; los fallos recuperables/dependencias pendientes vuelven a PENDING. Un conflicto comercial ya aplicado recibe ACKED. |
| Report export | `QUEUED → RUNNING → READY | FAILED → EXPIRED`. |

Las transiciones viven en políticas de dominio y también se protegen con `CHECK`, FKs, índices únicos y `WHERE status = ...` en actualizaciones condicionales.

## 11. Diseño offline y sincronización

### 11.1 Bootstrap y claves

El dispositivo genera primero la privada ECDSA P-256 no exportable y entrega la pública exportable al servidor autenticado. Después se emiten bootstrap y grant con actor/tenant/dispositivo/rol/scope/cajas/versión. exp se calcula desde validación y sincronización online completas, con máximo 72 h; login o sync fallido no renuevan ese plazo.

El cliente genera una DEK AES-256-GCM protegida por clave de dispositivo y KEK derivada del PIN con Argon2id (`m=64 MiB`, `t=3`, `p=1`, versionados). Reautenticarse levanta el bloqueo de intentos, pero no deriva por sí solo la KEK: abrir o reenvolver la DEK requiere el PIN original y la clave de dispositivo. No se promete recuperación de PIN olvidado.

Cada registro IndexedDB usa IV aleatorio, AAD con versión/schema/organización/dispositivo/tipo/id y AES-GCM. Bases lógicas y claves separan organización/dispositivo/usuario. Solo se guarda el catálogo activo, precios/versiones, stock conocido, permisos, cajas, medios, grants, sesión local y cola mínima; no se cachean clientes.

Logout/cambio de usuario destruye material de desbloqueo en memoria, impide nuevas operaciones y conserva ciphertext por identidad. Otro usuario no hereda datos ni permisos. La entrega de pendientes funciona mediante los sobres opacos y el canal limitado definido en §11.1.1, sin exigir login al actor revocado.

Después de cinco PIN fallidos se aplica backoff exponencial persistente; después de diez se bloquea el desbloqueo hasta reautenticación online. Estos límites, su versión y los intentos no pueden resetearse cerrando o recargando la pestaña.

### 11.1.1 D02 — Entrega opaca después de logout o revocación

RF-309–RF-316 separan tres capacidades: leer datos locales, crear operaciones y entregar bytes ya sellados. El PIN/DEK controla lectura; el grant y políticas vigentes controlan creación; un certificado de entrega ligado a la clave no exportable del dispositivo solo permite transportar sobres existentes. Logout, cambio de usuario o revocación eliminan material de desbloqueo en memoria y deshabilitan creación, pero conservan mientras haya pendientes la clave de dispositivo, el certificado público y la cola opaca. La limitación de una PWA frente a código comprometido sigue declarada en §19.

Al autorizar el dispositivo, el servidor emite un certificado opaco autenticado y cifrado para el propio servidor. Su interior contiene `device_id`, `organization_id`, thumbprint de la clave pública y versión; otra identidad local no puede inspeccionarlo. No es bearer: exige la clave privada del dispositivo. Para cada operación se genera una CEK aleatoria AES-256-GCM; el payload canónico ya firmado, grant y contexto histórico se cifran con ella, y la CEK se envuelve con la clave pública RSA-OAEP-3072/SHA-256 vigente del servidor publicada en el bootstrap. El sobre exterior versionado contiene solo certificado opaco, operation ID aleatorio, key ID, hashes, ciphertext y firma del dispositivo. Los campos exteriores se duplican dentro y se comparan tras descifrar. No contiene sesión, contraseña ni token bearer.

`SyncEnvelopeDecryptorPort` abstrae la custodia de claves privadas. Una clave de ingestión no se retira mientras cualquier exposición D01 pueda haber generado sobres con ella, incluidos dispositivos irrecuperables; backup/restore prueba también disponibilidad de esas claves. La rotación publica una clave nueva para creación y conserva las anteriores solo para descifrado.

Una sola base IndexedDB por organización/dispositivo permite que una transacción incluya stores cifrados particionados por identidad y la `delivery_queue` opaca compartida. La creación toma un lease local con fencing token para la secuencia del dispositivo; prepara firma/cifrado, y una transacción verifica el fence/head y escribe registro de negocio, sobre y nuevo head. Si falla o pierde el lease, no confirma ni consume secuencia. Así se evita una falsa atomicidad entre bases separadas.

Tras logout o con otra identidad activa, el service worker o el coordinador en foreground solo enumera la cola común y transmite bytes opacos. La UI ajena no recibe metadatos del actor, tenant, documento o contenido; muestra a lo sumo progreso genérico del dispositivo. No puede editar, cancelar ni descifrar sobres.

`POST /offline/delivery/challenge` autentica y descifra el certificado opaco y emite un nonce JWS corto ligado a su hash/origin. `delivery/push` exige prueba ECDSA sobre challenge y hash exacto del lote; consume el JTI una sola vez, aplica rate limit y valida formato/tamaño antes de descifrar el sobre. El certificado no revive al usuario ni autoriza lecturas. Tras derivar el tenant del contexto autenticado, abre `TenantTransaction` y ejecuta la misma validación histórica que el push autenticado.

El servidor devuelve por operación un ACK JWS mínimo con operation ID, envelope hash, resultado estable y ack key ID. ACKED incluye conflictos comerciales ya persistidos; SECURITY_REJECTED no produce efectos. Un fallo de transporte, clave temporalmente indisponible, dependencia pendiente o respuesta incierta conserva exactamente el sobre y reintenta. Al verificar ACK definitivo, una transacción IndexedDB elimina/inutiliza el payload y actualiza evidencia mínima; para sobres ajenos no expone el resultado comercial.

Pruebas obligatorias: logout antes/durante push; usuario B activa sync sin observar datos de A; actor/membresía/dispositivo revocados; sobre nuevo o alterado; certificado/challenge falsificado, vencido o repetido; tenant/header interno discordante; pérdida de ACK; rotación/restauración de clave; múltiples pestañas; crash entre cifrado y commit; limpieza solo tras ACK firmado; negativas contra todos los endpoints ordinarios.

### 11.2 Operación local

#### T236J — Contrato de categoría histórica (aprobado el 2026-10-10)

Por autorización explícita del usuario al retomar T236J, se amplía el contrato sin reinterpretar RF-269. Nuevos bootstraps usan `version=2`, configuración `schemaVersion=2` y cada ítem incluye `category: { id, name } | null`, incluida una categoría asignada desactivada. Nuevas líneas offline usan cotización `schemaVersion=2` y conservan ese mismo valor, validado contra la configuración firmada original. El contador `configurationVersion` sigue identificando la publicación; no sustituye la versión del schema. Grant y sobre criptográfico exterior conservan su versión: no cambia su formato.

Lectores y validadores mantienen el contrato anterior exacto: bootstrap v1, configuración y cotización sin `schemaVersion` ni `category`. Esos datos no prueban ausencia de categoría. La versión de cotización debe corresponder a la configuración histórica y no puede degradarse de v2 a v1. No se añaden defaults al payload antiguo ni se reescriben bytes, hashes, firmas, ACKs o configuraciones persistidas. Una configuración v1 ya verificada puede seguir generando operaciones con semántica v1 durante la vigencia de su grant; solo una nueva preparación online aporta la categoría conocida.

El catálogo incorpora `catalog_items.category_id` opcional con FK tenant `RESTRICT`, sin completar asignaciones anteriores. El alta existente acepta `categoryId` opcional, valida categoría activa de la misma organización, conserva autorización OWNER/ADMIN, auditoría y el hash idempotente previo cuando el campo no se envía. No se incorpora una pantalla ni un comando nuevo de reasignación en T236J.

Corrección T236P autorizada el 2026-10-11 [RF-50, RF-51, RF-221]: el formulario de alta y la edición existente permiten seleccionar una categoría activa o «Sin categoría». `GET /catalog/items/manage` informa `categoryId`; `PATCH /catalog/items/:id` acepta el campo opcional (omitido conserva la asignación, `null` la retira). Puede conservarse una categoría inactiva ya asignada; una nueva asignación exige categoría activa de la misma organización bajo lock. El comando conserva versión, autorización OWNER/ADMIN, auditoría e idempotencia en una transacción y no altera snapshots ni contratos offline. La migración 0110 concede únicamente UPDATE de `category_id` al rol runtime.

Corrección T236Q autorizada el 2026-10-11 [RF-43, RF-44, RF-46, RF-221]: el alta existente acepta `price` opcional como decimal string y permite cargarlo desde el formulario. Omitirlo conserva el contrato anterior. El frontend acepta coma o punto y hasta dos decimales; normaliza con Money. El servidor reutiliza la validación de precios existente y guarda ítem, primera versión inmutable de precio con moneda vigente, referencia monetaria, auditoría e idempotencia en la misma transacción bajo lock de organización. El ítem con precio inicial retorna `price`, `priceVersion: 1` y `version: 2`, respetando el trigger existente de cambios de precio. Se conservan snapshots y edición posterior de precio. No se necesitan nuevos permisos ni migraciones.

En PostgreSQL las líneas distinguen `category_snapshot_status`: `UNKNOWN` para documentos previos o ingestión v1; `NONE` para categoría explícitamente ausente; `ASSIGNED` para ID/nombre capturados. La migración no consulta maestros ni completa valores históricos. Ventas online y compras capturan la asignación y nombre bajo locks en la misma transacción del documento. La categoría histórica se referencia con FK tenant `RESTRICT` y referencia append-only; no se elimina aunque cambie la asignación del ítem. Los comprobantes nuevos conservan objeto/null y estado; los anteriores conservan sus datos sin inventar categorías. Si se presenta la categoría, `UNKNOWN` corresponde a «Categoría histórica desconocida», nunca a «Sin categoría». T236J conserva esa distinción en los datos; no agrega una columna visual nueva.

RF-269 se verifica con operaciones seguidas de cambio de asignación/nombre, categoría ausente y desactivada, versiones antiguas y nuevas, negativos de falsificación/degradación y tenant, replay estable y rollback PostgreSQL completo. Pendientes cifrados y almacenamiento local deben preservar lectura de ambos contratos sin migrar ni volver a sellar operaciones.

Dexie contiene `meta`, `catalog`, `stock_snapshot`, `cash_sessions`, `operations`, `sync_attempts` y `key_envelopes`. Una transacción local confirma sesión/venta y agrega un envelope append-only con UUID, secuencia de dispositivo, secuencia de sesión, `prev_hash`, payload canónico, hash, actor, grant/config versions y timestamps. ECDSA firma el hash. La operación confirmada no se edita; una corrección espera conexión y usa el flujo de anulación online.

El POS valida localmente unidad, precisión, precios sincronizados, rol, caja/dispositivo y stock conocido. Aun así, el servidor es la autoridad. Se usa `navigator.storage.persist()` cuando está disponible y la UI muestra última sincronización, vigencia del grant, operaciones pendientes y riesgo de operar con stock desactualizado.

### 11.3 Protocolo

1. `bootstrap`: descarga snapshot completo tenant/sucursal autorizado y manifiesto firmado con versiones. Para el volumen PyME del MVP se evita un motor genérico de replicación.
2. `push`: envía lotes acotados, preservando orden/dependencias. Apertura se procesa antes de sus ventas. Cada envelope se confirma en una transacción independiente para no perder operaciones válidas por otro conflicto.
3. El servidor valida firma, grant, configuración conocida, secuencia/hash chain, idempotencia y payload; no confía solo en `occurred_at`.
4. `ack`: ACKED confirma persistencia de la operación incluso con incidencia de inventario o sesión CONFLICTED; permite limpiar payload. Un fallo recuperable conserva PENDING y SECURITY_REJECTED conserva evidencia sin efectos.
5. `pull`: devuelve nueva configuración/snapshot y revocaciones. Primero se intenta recibir operaciones legítimas selladas con el grant anterior; después se aplica la revocación conocida y se bloquean nuevas operaciones.
6. La app sincroniza al recuperar `online`, al abrir/volver al foreground, manualmente y mediante Background Sync si el navegador lo soporta. No se depende de Background Sync para corrección funcional en iOS.

### 11.3.1 Autorización histórica de ingestión

`sync/push` tiene una frontera distinta de una mutación online. Un challenge de corta duración demuestra posesión de la clave privada del dispositivo y habilita únicamente entregar envelopes existentes; no habilita catálogo, reportes ni nuevas operaciones. El servidor valida la firma, el grant histórico, actor/tenant/dispositivo originales, la versión de configuración, la secuencia y el punto de conocimiento de revocación registrado mediante checkpoints monotónicos.

Un grant vencido al recibirse puede acreditar una operación creada durante su vigencia; no legitima crear después de exp. Se combinan grant, versiones, cadena, checkpoints de conocimiento y evidencia temporal, conservando occurred_at/received_at. Una firma y secuencia demuestran integridad/orden, no una hora absoluta confiable en un dispositivo comprometido; se conserva la limitación PWA de §19. La autorización histórica no reactiva el actor.

El ACK JWS contiene solo ID, hash, resultado estable y key ID; no incluye recibos ni datos privados. Solo un ACK definitivo verificado permite eliminar payload. El canal de entrega opaca de §11.1.1 funciona sin reactivar al actor.

El worker/service worker no activa una nueva versión de esquema local mientras existan datos sin migrar. Las migraciones Dexie son forward-only, transaccionales y se prueban con bases de versiones previas.

### 11.4 Cierre, conflicto y datos tardíos

El checkpoint final incluye la última secuencia y hash de la cadena de la sesión. El servidor compara continuidad y operaciones procesadas antes del cierre. Aperturas incompatibles crean una sesión offline `CONFLICTED` separada; la sesión que ya existía conserva su estado y ambas quedan vinculadas mediante `cash_session_conflicts`. OWNER/ADMIN concilia sin fusionar y después de aplicar una barrera final equivalente a la del cierre normal.

Dispositivo irrecuperable produce `CLOSED_WITH_UNRECOVERED_DEVICE`, snapshot del conocimiento disponible y `completeness=UNKNOWN`. Si llegan después operaciones legítimas, se aplican a ventas/inventario/caja como late data, se conserva el snapshot original, se recalculan derivados actuales y se exige revisión; el estado nunca se promociona a `CLOSED` normal.

## 12. Frontend, UX y design system

Next.js App Router renderiza shell, navegación y páginas iniciales; POS, formularios y módulos dependientes de IndexedDB son Client Components. Las mutaciones usan exclusivamente el cliente REST compartido para que online/offline tengan contratos equivalentes.

`packages/ui` materializa tokens de `DESIGN.md` con CSS variables y Tailwind CSS. Las primitivas interactivas se construyen sobre Radix UI, con foco visible, teclado y atributos ARIA; Plus Jakarta Sans se sirve con `next/font`. Glass blur se limita a contenedores importantes y se desactiva con `prefers-reduced-transparency`, `prefers-reduced-motion` o fallback de rendimiento.

TanStack Query maneja datos remotos y su invalidación. Zustand contiene organización/sucursal activas, terminal POS y estado de sync, sin duplicar entidades servidor. React Hook Form + Zod valida temprano; los errores del backend se mapean a campos y a un resumen accesible. Tablas poseen alternativa móvil en cards; gráficos incluyen tabla/texto equivalente.

El manifest usa modo `standalone`, iconos 192/512 y theme UcoNext. El service worker precachea únicamente app shell y assets versionados; las respuestas privadas de API no entran en Cache Storage. La PWA soporta las dos últimas versiones estables declaradas en el spec; las capacidades offline se detectan y se bloquea autorización si faltan IndexedDB, Web Crypto o Service Worker requeridos.

### 12.1 Flujos UI obligatorios

Cada capacidad visible se entrega como slice vertical con ruta, contrato API, autorización, estados `loading/empty/error/success/forbidden`, responsive y prueba de teclado. Las superficies mínimas son:

| Superficie | Flujos y estados que debe cubrir |
| --- | --- |
| Auth/onboarding | Login, solicitud/consumo de reset, aceptación/revocación/expiración de invitación, provisioning asistido y selección de organización. |
| Administración | Perfil, timezone, moneda bloqueada, usuarios/roles/sucursales, branches, cajas, dispositivos, medios de pago y maestros con confirmaciones de desactivación/borrado. |
| Catálogo/inventario | Alta/edición, advertencia de duplicados, barcode por teclado, stocks/mínimos, ajustes/compensaciones, transferencias e incidencias con permisos por rol. |
| POS/caja | Apertura, carrito por teclado/táctil, pagos mixtos, vuelto, total cero, aceptación explícita de `PRICE_CHANGED`, recibo/impresión, cierre/aborto, diferencias, autorrevisión excepcional, conflicto y cierre por dispositivo irrecuperable. |
| Compras/gastos | Recepción EMPLOYEE, compra pendiente/pagada, pago/anulación, gasto/anulación y elección válida de sesión/medio. |
| Consulta | Clientes, proveedores, dashboard, auditoría, reportes, exportación y estados asincrónicos del PDF. |
| Offline | Capability gate, autorización/PIN, vigencia del grant, última sincronización, cola propia, entrega opaca genérica de sobres ajenos sin metadatos, dependencias, estados recuperables/definitivos, conflictos, revocación y actualización bloqueada por migración. |

Los formularios no confían en ocultamiento visual para permisos. Los conflictos muestran la acción siguiente; `PRICE_CHANGED` presenta cotización anterior/nueva y exige confirmación explícita antes de un reintento con clave nueva. Los importes, stock, sesiones y operaciones offline muestran su estado textual además de color. `DESIGN.md` define los pares cromáticos permitidos, targets táctiles y feedback accesible.

## 13. Reportes, recibos y archivos

Dashboard y listados usan SQL agregado con índices por `(organization_id, branch_id, occurred_at/status)`. Ventas/compras/gastos anulados se muestran con estado pero se excluyen de netos. Resultado operativo es ventas netas menos gastos netos, sin costos ni margen.

CSV se genera en streaming y neutraliza celdas que empiecen con `=`, `+`, `-`, `@`, tab o CR mediante prefijo seguro. PDF de reporte se crea como job para evitar timeouts; `report_exports` guarda filtros normalizados, actor/scope, formato y estado. El worker vuelve a validar alcance al ejecutar, genera el archivo, lo sube a storage y entrega URL firmada de corta duración. Los objetos de exportación expiran a las 24 h; el usuario puede regenerarlos.

El recibo no fiscal se deriva del snapshot inmutable de la venta. HTML imprimible y PDF muestran referencia, estado, organización/sucursal/cliente snapshot, ítems, descuento, pagos y vuelto, siempre con “Comprobante no fiscal”. La falla de render/impresión no participa de la transacción de venta: si falla la generación posterior, se regenera desde el snapshot.

## 14. Auditoría, jobs y observabilidad

### 14.1 Auditoría

`audit_events` se inserta en la misma transacción del negocio. Almacena actor, tenant, sucursal, dispositivo, request/operation ID, entidad/acción, timestamp y `before/after` construidos con allowlist. No guarda tokens, hashes de password ni payloads sensibles completos. El rol runtime solo posee `INSERT/SELECT` autorizado; trigger rechaza update/delete.

Autenticaciones fallidas y eventos sin tenant van a `security_audit_events`. OWNER consulta todo el tenant; ADMIN consulta recursos globales que administra y eventos de sus sucursales; CASHIER/EMPLOYEE no acceden al módulo.

### 14.2 Outbox y worker

Email de invitación/reset y exportaciones insertan `outbox_jobs` en la transacción que crea la intención. `worker.ts` reclama filas con `FOR UPDATE SKIP LOCKED`, lease, intentos, exponential backoff y dead-letter. Los handlers son idempotentes por `job_key`. El proveedor de email implementa `EmailPort`; desarrollo usa Mailpit.

### 14.3 Señales

- Pino emite JSON con `trace_id`, `request_id`, componente, nivel, tenant/user/device cuando sea seguro; redacción central elimina cookies, headers auth y PII no necesaria.
- OpenTelemetry instrumenta HTTP, Nest, `pg`, jobs y sync; exporta OTLP. Métricas Prometheus: latencia/tasa de error, pool, transacciones reintentadas, jobs, sync por resultado, edad de operaciones server-side y conflictos.
- `/health/live` solo proceso; `/health/ready` comprueba PostgreSQL y object storage cuando sea necesario para la operación solicitada.
- Alertas iniciales: readiness falla 3 veces, error rate >5% durante 5 min con mínimo de tráfico, DB inaccesible 3 intentos, jobs dead-letter, sync failures >5% durante 10 min o conflicto sin revisar sobre umbral operativo.
- Logs operativos se retienen 30 días; auditoría sigue la vida de los registros históricos.

## 15. Migraciones, despliegue y recuperación

Drizzle Kit genera migraciones revisables en `apps/api/src/database/migrations`. RLS, roles, triggers, funciones, índices parciales y constraints avanzados se escriben en SQL manual dentro de la misma secuencia. CI crea una base vacía y otra desde la versión anterior, ejecuta migraciones y pruebas RLS. Producción ejecuta un job único de migración antes de iniciar la versión nueva; nunca `push` automático.

Desarrollo usa Compose con PostgreSQL, MinIO, Mailpit y OTel Collector. Producción usa tres procesos del mismo monorepo: Next.js, Nest API y worker Nest; un reverse proxy publica un mismo origen y enruta `/api/v1` al API. Secretos se inyectan desde el secret manager del proveedor. No se usa almacenamiento local persistente de contenedor.

Backup mínimo: `pg_dump --format=custom` nocturno cifrado hacia un bucket/cuenta independiente, 35 días de retención, checksums y registro de ejecución. Se conserva además el backup administrado del proveedor cuando exista. Una restauración automatizada mensual en entorno aislado ejecuta migraciones, checks de integridad/ledger y smoke tests; el resultado se registra. `restore-runbook.md` define responsables, DNS/secrets, restauración de DB/objetos, validación y retorno, apuntando a RPO ≤24 h y RTO ≤8 h.

## 16. Estrategia de testing

| Nivel | Herramienta | Alcance |
| --- | --- | --- |
| Unitario | Vitest | Money/Quantity, `HALF_UP`, permisos, estados, hash canonical, políticas sin I/O. |
| Property-based | fast-check | Invariantes de pagos, vuelto, stock, transferencias, redondeo e idempotencia. |
| Integración DB | Testcontainers PostgreSQL | RLS default-deny, FKs tenant, constraints, locks, ledgers, triggers y migraciones. No SQLite. |
| API | Nest + Supertest | Contratos Zod, Problem Details, CSRF, auth, permisos y transacciones completas. |
| Concurrencia | conexiones `pg` reales | Ventas simultáneas, lock order, deadlocks/retries, doble idempotency key, cierre vs movimiento. |
| Offline unit | Vitest + fake-indexeddb | cifrado dual, Dexie migrations, lease/fencing, cola opaca, grants, secuencia/hash chain, ACK firmado y limpieza segura. |
| Offline browser | Playwright Chromium/WebKit/Firefox | pérdida/retorno de red, logout/cambio de identidad, entrega opaca, reload, cierre de pestaña, sync parcial, revocación, rotación de clave y service-worker update. |
| E2E | Playwright | onboarding, roles, catálogo, inventario, caja, venta, compras, gastos, anulaciones y reportes. |
| Accesibilidad | Testing Library + axe-core + Playwright | teclado, foco, labels, estados, contraste y flujos críticos responsive. |
| Artefactos | tests de PDF/CSV | texto obligatorio, filtros/scope, snapshots y neutralización CSV. |
| Operación | smoke + restore drill | health, migración, backup restaurable y métricas/alertas. |

Los mocks se limitan a email, object storage, reloj y generación de entropía. Persistencia, RLS, transacciones, locks e idempotencia se prueban contra PostgreSQL real. Cada bug de concurrencia o sync agrega primero una prueba de regresión reproducible.

CI ejecuta `lint → typecheck → unit → integration/migrations → build → e2e crítico` sobre cada cambio. Un job nocturno amplía escenarios offline y motores Playwright. La compatibilidad de las dos últimas versiones estables se verifica en una matriz separada: Chrome y Edge mediante canales branded instalados; Firefox mediante las versiones estables objetivo en runners controlados; Safari mediante ejecución real en macOS para las versiones disponibles. WebKit Playwright aporta cobertura temprana, pero no se presenta como evidencia suficiente de Safari. La matriz registra versión, sistema operativo y resultado; una versión que no pueda automatizarse recibe smoke manual documentado antes de release. Cobertura se usa como señal: se exige cobertura de ramas elevada en políticas de dinero, permisos, estados, stock, caja y sync, no un porcentaje global artificial.

La entrega produce imágenes reproducibles de `web`, `api` y `worker`, ejecuta una sola migración versionada antes del rollout y corre smoke de rutas, readiness, worker y archivos. El plan está `APROBADO` y habilita `sdd-build`; la puerta final exige todos los scripts raíz verdes y luego `sdd-check` produce evidencia individual RF → implementación → prueba antes de cualquier veredicto de producción.

## 17. Secuencia de construcción para `sdd-build`

1. **Fundación:** workspace, config, Compose, Next/Nest, contratos, Problem Details, DB/migraciones, UoW/RLS, observabilidad base.
2. **Identidad y tenancy:** auth, sesiones, plataforma, organizaciones, membresías, invitations, branches y RBAC.
3. **Maestros:** catálogo/categorías, clientes/proveedores, cajas, payment methods, design system y shell responsive.
4. **Inventario:** balances/ledger, ajustes, mínimos, transferencias y pruebas de concurrencia.
5. **Caja y ventas online:** dispositivo/sesión, movimientos, quote/confirmación, pagos, recibo y anulaciones; las primitivas de cierre se preparan pero el cierre se expone después del protocolo de checkpoint/sync.
6. **Compras y gastos:** estados, pagos, efectos de stock/caja, anulaciones y permisos.
7. **Auditoría, dashboard y reportes:** read models, exports, PDFs, jobs y controles de alcance.
8. **Offline POS y cierre definitivo:** criptografía, Dexie, bootstrap, grant, cola, push/pull, barreras de cierre/aborto, conflictos, incidentes, cierre excepcional y late data.
9. **Hardening:** accesibilidad, navegadores, performance, alertas, backup/restore, seguridad y E2E completos.

Cada etapa se divide luego en tareas verticales TDD; ninguna etapa autoriza relajar RLS, auditoría o atomicidad para “integrarlo después”.

## 18. Decisiones deliberadamente diferidas

- Proveedor concreto de hosting/containers, PostgreSQL administrado, object storage, email y backend OTLP.
- CDN y edge rate-limit concretos; los contratos HTTP no dependen del proveedor.
- Particionado físico de `audit_events`/ledgers; se activará por métricas de volumen sin cambiar contratos.
- Read replica, caché Redis o réplicas del worker; no son necesarias para el MVP.
- Estrategia de multi-región, alta disponibilidad avanzada y PITR menor a 24 h, fuera de alcance.
- Notificaciones push de stock bajo; el MVP usa dashboard/reportes.

## 19. Riesgos técnicos y mitigaciones

| Riesgo | Impacto | Mitigación aceptada |
| --- | --- | --- |
| Seguridad PWA limitada frente a dispositivo completamente comprometido/XSS | Exposición de claves/datos locales | CSP estricta, dependencia mínima, Web Crypto no exportable, PIN+Argon2id, cifrado por registro, grants cortos y threat-model documentado. No se promete equivalencia a hardware nativo. |
| Reloj offline manipulable | Elusión de ventana temporal | Grant firmado, versión conocida, secuencias/hash chain, conocimiento de revocación y servidor como árbitro; timestamps locales no son prueba única. |
| Borrado de almacenamiento por usuario/SO | Pérdida de ventas no sincronizadas | Persistent Storage, estado visible, sync frecuente, advertencias y cierre bloqueado; un navegador no puede garantizar persistencia absoluta. |
| Complejidad de cierre y late data | Conciliaciones incorrectas | Dispositivo exclusivo, checkpoint final, estados explícitos, snapshots inmutables y E2E de fallos. |
| Deadlocks de stock multi-ítem | Latencia/fallos transitorios | Lock order canónico, transacciones cortas, retry acotado y pruebas concurrentes reales. |
| RLS mal configurada | Fuga cross-tenant | Default deny, rol sin bypass, `SET LOCAL`, repositorios con cliente transaccional, FKs compuestas y suite negativa RLS. |
| Proyección/ledger divergentes | Stock o caja incorrectos | Escritura atómica, constraints por source y verificador que alerta sin autocorregir. |
| PDFs/reportes grandes | Memoria/timeout | Jobs PostgreSQL, streaming CSV, archivos temporales en object storage y filtros/indexes. |
| Drizzle no cubre SQL avanzado | Fricción de ORM | SQL explícito es decisión de primera clase, revisado y probado con PostgreSQL real. |
| Dependencia de capacidades PWA por navegador | Offline desigual | Capability check, foreground sync obligatorio, Background Sync solo como mejora y matriz Playwright WebKit/Firefox/Chromium. |
| Backups existentes pero no restaurables | Pérdida prolongada | Restore mensual automatizado con checks de ledger y runbook medido. |
| Canal de entrega opaca comprometido o demasiado amplio | Forja de operaciones o acceso tras revocación | Certificado no bearer, challenge de un uso, prueba de posesión, sobre previo inmutable, validación histórica/RLS y ACK mínimo; pruebas negativas de endpoints. |
| Referencias offline desconocidas | Cambios administrativos pueden quedar bloqueados indefinidamente | D01 aprobada (§6.4): barreras verificables, versiones retenidas y bloqueo permanente de moneda cuando corresponde; UI explica el motivo. |
| Confusión WebKit/Safari | Declarar compatibilidad sin probar el navegador real | Matriz de motores en CI y verificación separada de navegadores branded/versiones con evidencia por release. |

## 20. Referencias técnicas verificadas

- [Next.js — Progressive Web Apps](https://nextjs.org/docs/app/guides/progressive-web-apps)
- [W3C — Web Cryptography Level 2](https://www.w3.org/TR/WebCryptoAPI/)
- [W3C — Indexed Database API 3.0](https://www.w3.org/TR/IndexedDB/)
- [Next.js — App Router](https://nextjs.org/docs/app)
- [Drizzle — PostgreSQL con node-postgres](https://orm.drizzle.team/docs/get-started-postgresql)
- [Drizzle — Transactions](https://orm.drizzle.team/docs/transactions)
- [Drizzle — Row-Level Security](https://orm.drizzle.team/docs/rls)
- [NestJS — OpenAPI](https://docs.nestjs.com/openapi)
- [Zod 4](https://zod.dev/)
- [Dexie — Transactions](https://dexie.org/docs/Dexie/Dexie.transaction%28%29)

## 21. Trazabilidad RF → plan

| RF | Capacidad | Componentes y verificación |
| --- | --- | --- |
| RF-01 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-02 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-03 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-04 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-05 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-06 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-07 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-08 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-09 | Organización y plataforma | §5–§8; `modules/platform-admin`, `modules/organizations`; integración RLS/provisioning |
| RF-10 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-11 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-12 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-13 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-14 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-15 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-16 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-17 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-18 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-19 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-20 | Autenticación y membresías | §7.2–§8; `modules/auth`, `modules/users`; tests de sesión, invitación y revocación |
| RF-21 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-22 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-23 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-24 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-25 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-26 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-27 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-28 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-29 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-30 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-31 | RBAC, sucursales y cajas | §5, §7.3, §10; `modules/users`, `modules/branches`; tests de matriz/scope |
| RF-32 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-33 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-34 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-35 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-36 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-37 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-38 | Barcode/POS | §8, §9.4, §12; catálogo + POS; prueba de entrada por teclado |
| RF-39 | Inicialización de stock | §6.2–§6.3, §9.2; `catalog` + `inventory`; integración sin movimiento |
| RF-40 | Ajuste inicial | §6.3, §9.2; `modules/inventory`; integración de ajuste/ledger |
| RF-41 | Cantidades | §6.1, §9; `Quantity`; property tests UNIT |
| RF-42 | Cantidades | §6.1, §9; `Quantity`; property tests de escala fraccionable |
| RF-43 | Aritmética decimal | §6.1, §9; value objects compartidos; property tests |
| RF-44 | Dinero y redondeo | §6.1, §9.4–§9.5; `Money`; property tests HALF_UP |
| RF-45 | Líneas comerciales | §9.4–§9.5; sales/purchases; property e integración de línea |
| RF-46 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-47 | Descuentos de venta | §8, §9.4, §12; `modules/sales`; tests por tipo y rol |
| RF-48 | Descuentos de venta | §8, §9.4, §12; `modules/sales`; tests de límites/subtotal |
| RF-49 | Descuentos de venta | §7.3, §9.4, §11–§12; sales/offline; tests negativos por rol |
| RF-50 | Categorías separadas | §5–§6, §8, §12; catalog/expenses; constraints tenant |
| RF-51 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-52 | Categoría de gasto | §5–§6, §8, §9.5; `modules/expenses`; tests de referencia activa |
| RF-53 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-54 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-55 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-56 | Catálogo y mínimos | §5–§6, §8, §12; `modules/catalog`; tests de constraints, precio y estado |
| RF-57 | Mínimos de stock | §6.2–§6.3, §8, §12; `modules/inventory`; tests por sucursal |
| RF-58 | Stock bajo | §6.2–§6.3, §12–§13; inventory/dashboard; tests de umbral inclusivo |
| RF-59 | Stock bajo | §6.2–§6.3, §12–§13; inventory/dashboard; test sin alerta cuando no hay mínimo |
| RF-60 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-61 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-62 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-63 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-64 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-65 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-66 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-67 | Inventario y transferencias | §6.3, §9.2; `modules/inventory`; integración ledger/stock/concurrencia |
| RF-68 | Clientes y proveedores | §5–§8; `modules/customers`, `modules/suppliers`; constraints tenant/unicidad |
| RF-69 | Clientes y proveedores | §5–§8; `modules/customers`, `modules/suppliers`; constraints tenant/unicidad |
| RF-70 | Clientes y proveedores | §5–§8; `modules/customers`, `modules/suppliers`; constraints tenant/unicidad |
| RF-71 | Clientes y proveedores | §5–§8; `modules/customers`, `modules/suppliers`; constraints tenant/unicidad |
| RF-72 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-73 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-74 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-75 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-76 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-77 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-78 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-79 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-80 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-81 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-82 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-83 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-84 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-85 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-86 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-87 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-88 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-89 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-90 | Ventas, pagos y anulaciones | §8, §9.4, §13; `modules/sales`; integración transaccional y E2E POS |
| RF-91 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-92 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-93 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-94 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-95 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-96 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-97 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-98 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-99 | Caja y diferencias | §6, §9.3, §10; `modules/cash`; locks, ledger y E2E de cierre |
| RF-100 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-101 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-102 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-103 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-104 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-105 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-106 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-107 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-108 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-109 | Compras y pagos | §6, §9.5, §10; `modules/purchases`; integración stock/caja/anulación |
| RF-110 | Gastos y medios de pago | §5–§9; `modules/expenses`, `modules/organizations`; permisos y caja |
| RF-111 | Gastos y medios de pago | §5–§9; `modules/expenses`, `modules/organizations`; permisos y caja |
| RF-112 | Gastos y medios de pago | §5–§9; `modules/expenses`, `modules/organizations`; permisos y caja |
| RF-113 | Gastos y medios de pago | §5–§9; `modules/expenses`, `modules/organizations`; permisos y caja |
| RF-114 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-115 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-116 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-117 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-118 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-119 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-120 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-121 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-122 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-123 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-124 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-125 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-126 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-127 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-128 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-129 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-130 | Offline POS base | §7.4, §11; `modules/offline-sync`, `web/src/offline`; Playwright offline |
| RF-131 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-132 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-133 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-134 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-135 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-136 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-137 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-138 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-139 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-140 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-141 | Idempotencia, atomicidad y operación | §7, §9, §14–§16; `core/idempotency`, `core/audit`, observabilidad |
| RF-142 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-143 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-144 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-145 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-146 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-147 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-148 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-149 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-150 | Dashboard y reportes | §8, §13; `modules/dashboard`, `modules/reports`; filtros/scope/exports |
| RF-151 | Seguridad API | §7–§8; guards, Zod, CSRF, rate limiting; tests de seguridad |
| RF-152 | Responsive y accesibilidad | §12, §16; `packages/ui`, Playwright/axe-core |
| RF-153 | Responsive y accesibilidad | §12, §16; `packages/ui`, Playwright/axe-core |
| RF-154 | Responsive y accesibilidad | §12, §16; `packages/ui`, Playwright/axe-core |
| RF-155 | Cierre seguro de caja | §9.3, §10, §11.4; `modules/cash`; concurrencia cierre/sync |
| RF-156 | Cierre seguro de caja | §9.3, §10, §11.4; `modules/cash`; concurrencia cierre/sync |
| RF-157 | Cierre seguro de caja | §9.3, §10, §11.4; `modules/cash`; concurrencia cierre/sync |
| RF-158 | Cierre seguro de caja | §9.3, §10, §11.4; `modules/cash`; concurrencia cierre/sync |
| RF-159 | Estructura de catálogo y stock | §6.2–§6.3, §9.2; constraints y locks estructurales |
| RF-160 | Estructura de catálogo y stock | §6.2–§6.3, §9.2; constraints y locks estructurales |
| RF-161 | Estructura de catálogo y stock | §6.2–§6.3, §9.2; constraints y locks estructurales |
| RF-162 | Estructura de catálogo y stock | §6.2–§6.3, §9.2; constraints y locks estructurales |
| RF-163 | Estructura de catálogo y stock | §6.2–§6.3, §9.2; constraints y locks estructurales |
| RF-164 | Concurrencia de inventario | §9.1–§9.2; SQL `FOR UPDATE`; tests con conexiones reales |
| RF-165 | Concurrencia de inventario | §9.1–§9.2; SQL `FOR UPDATE`; tests con conexiones reales |
| RF-166 | Concurrencia de inventario | §9.1–§9.2; SQL `FOR UPDATE`; tests con conexiones reales |
| RF-167 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-168 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-169 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-170 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-171 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-172 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-173 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-174 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-175 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-176 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-177 | Configuración y seguridad offline | §7.4, §11; grants, cifrado, revocación y limpieza |
| RF-178 | Invariante OWNER y administración | §7.2–§7.3, §10; membresías e integración concurrente |
| RF-179 | Invariante OWNER y administración | §7.2–§7.3, §10; membresías e integración concurrente |
| RF-180 | Invariante OWNER y administración | §7.2–§7.3, §10; membresías e integración concurrente |
| RF-181 | Invariante OWNER y administración | §7.2–§7.3, §10; membresías e integración concurrente |
| RF-182 | Invariante OWNER y administración | §7.2–§7.3, §10; membresías e integración concurrente |
| RF-183 | Invariante OWNER y administración | §7.2–§7.3, §10; membresías e integración concurrente |
| RF-184 | Invariante OWNER y administración | §7.2–§7.3, §10; membresías e integración concurrente |
| RF-185 | Permisos y atomicidad de compras | §7.3, §9.5; `modules/purchases`; tests por rol |
| RF-186 | Permisos y atomicidad de compras | §7.3, §9.5; `modules/purchases`; tests por rol |
| RF-187 | Permisos y atomicidad de compras | §7.3, §9.5; `modules/purchases`; tests por rol |
| RF-188 | Permisos y atomicidad de compras | §7.3, §9.5; `modules/purchases`; tests por rol |
| RF-189 | Permisos y atomicidad de compras | §7.3, §9.5; `modules/purchases`; tests por rol |
| RF-190 | Permisos de ajustes | §7.3, §9.2; `modules/inventory`; tests por motivo/rol |
| RF-191 | Permisos de ajustes | §7.3, §9.2; `modules/inventory`; tests por motivo/rol |
| RF-192 | Permisos de ajustes | §7.3, §9.2; `modules/inventory`; tests por motivo/rol |
| RF-193 | Permisos de ajustes | §7.3, §9.2; `modules/inventory`; tests por motivo/rol |
| RF-194 | Permisos de ventas y sesión | §7.3, §9.4; `modules/sales`, `modules/cash`; E2E actores |
| RF-195 | Permisos de ventas y sesión | §7.3, §9.4; `modules/sales`, `modules/cash`; E2E actores |
| RF-196 | Permisos de ventas y sesión | §7.3, §9.4; `modules/sales`, `modules/cash`; E2E actores |
| RF-197 | Permisos de ventas y sesión | §7.3, §9.4; `modules/sales`, `modules/cash`; E2E actores |
| RF-198 | Permisos de ventas y sesión | §7.3, §9.4; `modules/sales`, `modules/cash`; E2E actores |
| RF-199 | Revisión de diferencias | §9.3, §10; `cash_difference_reviews`; tests normal/self-review |
| RF-200 | Revisión de diferencias | §9.3, §10; `cash_difference_reviews`; tests normal/self-review |
| RF-201 | Revisión de diferencias | §9.3, §10; `cash_difference_reviews`; tests normal/self-review |
| RF-202 | Revisión de diferencias | §9.3, §10; `cash_difference_reviews`; tests normal/self-review |
| RF-203 | Revisión de diferencias | §9.3, §10; `cash_difference_reviews`; tests normal/self-review |
| RF-204 | Revisión de diferencias | §9.3, §10; `cash_difference_reviews`; tests normal/self-review |
| RF-205 | Moneda inmutable | §6.1–§6.2; `modules/organizations`; constraints y tests de bloqueo |
| RF-206 | Moneda inmutable | §6.1–§6.2; `modules/organizations`; constraints y tests de bloqueo |
| RF-207 | Permisos de gastos | §7.3, §9.5; `modules/expenses`; tests sesión/dispositivo/rol |
| RF-208 | Permisos de gastos | §7.3, §9.5; `modules/expenses`; tests sesión/dispositivo/rol |
| RF-209 | Permisos de gastos | §7.3, §9.5; `modules/expenses`; tests sesión/dispositivo/rol |
| RF-210 | Permisos de gastos | §7.3, §9.5; `modules/expenses`; tests sesión/dispositivo/rol |
| RF-211 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-212 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-213 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-214 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-215 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-216 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-217 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-218 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-219 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-220 | Maestros de clientes/proveedores | §5–§8; módulos de partes; DTOs proyectados y scope |
| RF-221 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-222 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-223 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-224 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-225 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-226 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-227 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-228 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-229 | Permisos y visibilidad de catálogo | §7.3, §12; catálogo/stock; tests de proyecciones por rol |
| RF-230 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-231 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-232 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-233 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-234 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-235 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-236 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-237 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-238 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-239 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-240 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-241 | Dispositivo exclusivo y cierre excepcional | §9.3, §10, §11.4; cash/offline; E2E pérdida y late data |
| RF-242 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-243 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-244 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-245 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-246 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-247 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-248 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-249 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-250 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-251 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-252 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-253 | Signos, dinero y caja disponible | §6.1, §9; value objects Decimal y property tests |
| RF-254 | Autoridad de precios | §8.2, §9.4, §11; quote/versionado y tests price-changed |
| RF-255 | Autoridad de precios | §8.2, §9.4, §11; quote/versionado y tests price-changed |
| RF-256 | Autoridad de precios | §8.2, §9.4, §11; quote/versionado y tests price-changed |
| RF-257 | Estados y reversión de compras | §9.5, §10; purchases/payments; integración idempotente |
| RF-258 | Estados y reversión de compras | §9.5, §10; purchases/payments; integración idempotente |
| RF-259 | Estados y reversión de compras | §9.5, §10; purchases/payments; integración idempotente |
| RF-260 | Estados y reversión de compras | §9.5, §10; purchases/payments; integración idempotente |
| RF-261 | Anulación de gastos | §9.5, §10; expenses/cash; integración de compensación |
| RF-262 | Anulación de gastos | §9.5, §10; expenses/cash; integración de compensación |
| RF-263 | Anulación de gastos | §9.5, §10; expenses/cash; integración de compensación |
| RF-264 | Anulación de gastos | §9.5, §10; expenses/cash; integración de compensación |
| RF-265 | Normalización y unicidad | §6.1–§6.2; índices únicos y tests de normalización |
| RF-266 | Normalización y unicidad | §6.1–§6.2; índices únicos y tests de normalización |
| RF-267 | Identidad y snapshots documentales | §6.2, §9.4, §13; sales/receipts; tests históricos |
| RF-268 | Identidad y snapshots documentales | §6.2, §9.4, §13; sales/receipts; tests históricos |
| RF-269 | Identidad y snapshots documentales | §6.2, §9.4, §13; sales/receipts; tests históricos |
| RF-270 | Identidad y snapshots documentales | §6.2, §9.4, §13; sales/receipts; tests históricos |
| RF-271 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-272 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-273 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-274 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-275 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-276 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-277 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-278 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-279 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-280 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-281 | Tiempo, sync e integridad local | §7.4, §11; offline queue/crypto/service worker; tests browser |
| RF-282 | Auditoría y aislamiento | §7, §14; audit/platform/RLS; suite negativa cross-tenant |
| RF-283 | Auditoría y aislamiento | §7, §14; audit/platform/RLS; suite negativa cross-tenant |
| RF-284 | Auditoría y aislamiento | §7, §14; audit/platform/RLS; suite negativa cross-tenant |
| RF-285 | Auditoría y aislamiento | §7, §14; audit/platform/RLS; suite negativa cross-tenant |
| RF-286 | Reportes, exportación y compatibilidad | §12–§16; reports/web; PDF/CSV/browser tests |
| RF-287 | Reportes, exportación y compatibilidad | §12–§16; reports/web; PDF/CSV/browser tests |
| RF-288 | Reportes, exportación y compatibilidad | §12–§16; reports/web; PDF/CSV/browser tests |
| RF-289 | Reportes, exportación y compatibilidad | §12–§16; reports/web; PDF/CSV/browser tests |
| RF-290 | Estados finales de caja | §9.3, §10–§11; state machine y tests de transición |
| RF-291 | Estados finales de caja | §9.3, §10–§11; state machine y tests de transición |
| RF-292 | Estados finales de caja | §9.3, §10–§11; state machine y tests de transición |
| RF-293 | Ciclo de invitaciones | §7.2, §10; users/invitations; tests expiración/reenvío |
| RF-294 | Ciclo de invitaciones | §7.2, §10; users/invitations; tests expiración/reenvío |
| RF-295 | Venta de total cero | §9.4; sales/cash/inventory/receipt; integración completa |
| RF-296 | Incidencias de inventario offline | §9.2, §10–§11; inventory incidents; tests de ciclo y permisos |
| RF-297 | Incidencias de inventario offline | §9.2, §10–§11; inventory incidents; tests de ciclo y permisos |
| RF-298 | Incidencias de inventario offline | §9.2, §10–§11; inventory incidents; tests de ciclo y permisos |
| RF-299 | Incidencias de inventario offline | §9.2, §10–§11; inventory incidents; tests de ciclo y permisos |
| RF-300 | Incidencias de inventario offline | §9.2, §10–§11; inventory incidents; tests de ciclo y permisos |
| RF-301 | Incidencias de inventario offline | §9.2, §10–§11; inventory incidents; tests de ciclo y permisos |
| RF-302 | Preservación histórica offline D01 | §6.4, §11; lifecycle, exposiciones/checkpoints, UI y pruebas de concurrencia/late data |
| RF-303 | Preservación histórica offline D01 | §6.4, §11; lifecycle, exposiciones/checkpoints, UI y pruebas de concurrencia/late data |
| RF-304 | Preservación histórica offline D01 | §6.4, §11; lifecycle, exposiciones/checkpoints, UI y pruebas de concurrencia/late data |
| RF-305 | Preservación histórica offline D01 | §6.4, §11; lifecycle, exposiciones/checkpoints, UI y pruebas de concurrencia/late data |
| RF-306 | Preservación histórica offline D01 | §6.4, §11; lifecycle, exposiciones/checkpoints, UI y pruebas de concurrencia/late data |
| RF-307 | Preservación histórica offline D01 | §6.4, §11; lifecycle, exposiciones/checkpoints, UI y pruebas de concurrencia/late data |
| RF-308 | Preservación histórica offline D01 | §6.4, §11; lifecycle, exposiciones/checkpoints, UI y pruebas de concurrencia/late data |
| RF-309 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-310 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-311 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-312 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-313 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-314 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-315 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-316 | Entrega opaca offline D02 | §7.3, §8.2, §11.1.1–§11.3.1; cifrado híbrido, canal delivery, RLS y pruebas de revocación |
| RF-317 | ID visible en confirmación (D03 aprobado) | §22.2–§22.3; `sale-confirmation.tsx`, POS online/offline; D03-A01, A04, A11 |
| RF-318 | Copia accesible del ID (D03 aprobado) | §22.3; `sale-confirmation.tsx`; D03-A01, A02, A04, A11 |
| RF-319 | ID en comprobante (D03 aprobado) | §22.2–§22.3; vista autorizada de recibo, renderer API y comprobante local; D03-A03, A04, A06, A11 |
| RF-320 | Identidad estable (D03 aprobado) | §22.2, §22.4; confirmación, Dexie, importer y delivery existentes; D03-A04–A06, A09, A10 |
| RF-321 | Consulta guiada por ID (D03 aprobado) | §22.3–§22.4; `sale-lookup.tsx`, API de detalle; D03-A07, A11 |
| RF-322 | Alcance autorizado (D03 aprobado) | §7, §22.2–§22.4; lectura tenant, RBAC, branch/session scope, retiro de identidad; D03-A08–A10 |
| RF-323 | Disponibilidad después de sync (D03 aprobado) | §11, §22.3–§22.4; confirmación/comprobante local y consulta online; D03-A04, A06, A07, A09, A10 |
| RF-329 | ID visible corto (D05 solicitado) | §24; `sale-code.ts`, confirmación, historial y comprobantes; D05-A01, A03 |
| RF-330 | Consulta por código (D05 solicitado) | §24; resolver autorizado y `SaleLookup`; D05-A02, A03 |
| RF-331 | Identidad técnica intacta (D05 solicitado) | §24; UUID/idempotencia/offline y snapshots existentes; D05-A01, A03 |
| RF-336 | Historial de compras (D07 solicitado) | §25; `purchases` list, snapshots de proveedor/productos, UI y pruebas PostgreSQL/navegador |
| RF-337 | Filtros y paginación de compras (D07 solicitado) | §25; fechas locales, estado, sucursal y cursor; pruebas HTTP/UI |
| RF-338 | Tendencias de compras (D07 solicitado) | §25; agregados por hora/día, anuladas excluidas y gráfico accesible; pruebas HTTP/navegador |
| RF-339 | Detalle y actualización (D07 solicitado) | §25; `PurchaseLookup`, invalidación de Query; pruebas UI/navegador |
| RF-340 | Autorización y accesibilidad (D07 solicitado) | §25; RLS, rol y branch scope, estados accesibles; pruebas PostgreSQL/Supertest/axe |
| RF-348 | Lectura de PLU y peso (D12 solicitado) | §30; `pos-cart.tsx`, prueba de carrito y escenario online/offline con NestJS y PostgreSQL |
| RF-349–RF-350 | Ventas por producto (D13 solicitado) | §31; reports y detalle de Ventas; pruebas PostgreSQL, HTTP y Playwright |
| RF-351–RF-352 | Detalle por comprobante y barras por producto (D14 solicitado) | §32; `report-sale-detail.tsx`, `product-sales-report.tsx`; pruebas de componente y Playwright |

## 22. D03 — ID de venta recuperable — APROBADO

### 22.1 Alcance y evidencia de revisión

Mostrar y copiar el ID visible derivado del UUID original de venta en confirmación online/offline y reproducirlo en el comprobante para usarlo en «Ventas → Consultar venta». D05 (§24) actualiza la presentación y consulta aprobadas en D03 a 12 caracteres, sin alterar el UUID técnico. No requiere excepción constitucional, numeración fiscal, buscador por referencia local ni consulta administrativa offline.

Revisión del estado actual:

- `SalesOperationsService.confirm` persiste `sales.id = clientOperationId` y devuelve `id`; `PosCheckout` conserva ID/clave en reintentos de transporte. `PosOnline` muestra éxito/total y acciones de comprobante, pero no el ID.
- `OfflineSales.confirm` persiste `id = draft.id`, devuelve ese ID en replay y sella venta/sobre atómicamente. `OfflineSaleImporter` inserta el mismo `sale.id`, conserva `localReference` y devuelve `reference = sale.id`. No hay necesidad de generar una identidad al sincronizar.
- `receiptLines` omite el ID y los snapshots actuales no tienen un campo de ID. Los endpoints JSON, HTML y PDF llaman a la lectura autorizada `SalesOperationsService.receipt`.
- `SaleLookup` ya explica dónde encontrar el ID y valida UUID; falta vincular la ayuda al campo y acreditar el recorrido desde el comprobante.
- `OfflineWorkspace` expone únicamente `OfflineSettings`. El motor de venta offline está ejercitado por harness, pero esa evidencia no acredita una pantalla de confirmación operable. D03 debe conectar el motor existente a la superficie «POS sin conexión» para cumplir RF-117 y RF-317–RF-319, sin declarar suficiente un harness.

La preparación de D03 modifica solo spec y plan. Se preservan los cambios previos del repositorio, incluidos los de catálogo, diseño, dashboard y tareas. La evidencia anterior no prueba todavía los criterios D03-A01–A11.

### 22.2 Identidad, contratos e historial

| Frontera | Diseño propuesto |
| --- | --- |
| Confirmación online | Conservar request `clientOperationId`, `Idempotency-Key` y respuesta `{ id, total, receipt }`. El ID visible proviene de `result.id` confirmado, nunca de un UUID generado al renderizar. |
| Confirmación offline | Conservar schemas v1/v2, `draft.id`, `sale.id`, `result.id`, `operationId` y `localReference`. La vista se construye después del commit local desde el registro cifrado de la identidad desbloqueada. No agregar campos a payloads firmados ni reescribir pendientes. |
| Comprobante API | Exponer `saleId: UUID` técnico y `saleCode` visible en una vista de lectura, derivados de `sales.id` en la misma consulta tenant autorizada que obtiene `receipt_snapshot`. JSON, HTML y PDF usan esa vista; el ID no se toma de un parámetro sin comprobar la venta. Actualizar tipo público del servicio, validación del contrato y snapshot OpenAPI si corresponde. |
| Comprobante local | Construir un DTO de presentación desde `sale.id`, `sale.receipt`, `sale.quote` y pagos persistidos mediante una API pública del controlador offline. Incluir ID y estado «Confirmada sin conexión · Pendiente de sincronización». No importar módulos internos de API en web. |
| Consulta | Mantener `GET /api/v1/sales/:id` y rutas `/:id/receipt`, `/:id/receipt/print`, `/:id/receipt.pdf` para UUIDs completos; agregar resolución autorizada del código visible según §24. No consultar por `OFF-…`, hash, ID de recibo o clave idempotente. |
| Historial anterior | Componer `saleId` en lectura sin UPDATE de snapshots, respuestas idempotentes guardadas, bytes cifrados o hashes. Los comprobantes regenerados obtienen el ID original. Una copia ya impresa/descargada antes del cambio no puede actualizarse retrospectivamente. |
| Persistencia | No se prevén migraciones PostgreSQL/IndexedDB ni dependencias nuevas para mostrar el ID. Conservar append-only, RLS, FKs, locks, atomicidad, auditoría y reglas de limpieza tras ACK. |

El recibo de confirmación guardado en idempotencia puede seguir con su forma anterior: la identidad autoritativa de esa respuesta es `id`. No actualizar respuestas históricas para añadir `saleId`. El DTO del endpoint de lectura se compone de manera independiente. Componer/renderizar/copiar un ID no crea otra operación comercial, movimiento, outbox ni evento `sale.confirmed`.

Los reintentos de resultado incierto mantienen payload, clave e ID. No convertir automáticamente una confirmación online incierta en una venta offline. `PRICE_CHANGED` es un rechazo previo al commit y conserva su flujo aprobado de aceptación explícita y nueva clave; no es un replay de venta confirmada. La ingestión histórica conserva ID aun con incidencia de stock, caja `CONFLICTED` o datos tardíos legítimos.

Toda lectura backend mantiene transacción contextualizada/RLS y autorización vigente por organización, rol y sucursal; conservar además RF-24/RF-144 para CASHIER y sus sesiones permitidas. Las pruebas deben incluir ventas ajenas en otra sesión, incluso con actor conocido. Si la revisión revela una brecha, comenzar con una regresión PostgreSQL/Supertest y aplicar la garantía existente sin ampliar permisos. El filtro visual de sucursal no constituye autorización.

### 22.3 Superficies y archivos previstos

| Archivo/componente | Responsabilidad y cambio previsto |
| --- | --- |
| `apps/web/src/features/sales/sale-confirmation.tsx` (nuevo) | Presentación reutilizable de confirmación, código visible de 12 caracteres seleccionable, botón «Copiar ID de venta», resultado anunciado con `role=status` y fallback manual. No generar IDs ni realizar mutaciones. |
| `apps/web/src/features/sales/pos-online.tsx`, `pos-checkout.tsx`, `pos.module.css` | Usar la confirmación reutilizable; preservar intención/replay y ventas consecutivas. CSS localizado para código legible en móvil y foco visible, conforme a DESIGN.md. |
| `apps/web/src/features/sales/sale-lookup.tsx` | Ayuda para ingresar los 12 caracteres del comprobante con `aria-describedby`; aceptar también UUID anterior y mantener estados y permisos existentes. |
| `apps/web/src/features/sales/sales-api.ts` | Validar el ID de confirmación como UUID; mantener compatibilidad con recibos históricos de respuesta. |
| `apps/api/src/modules/sales/sales-operations.service.ts`, `receipt-renderer.ts` | Vista de recibo con `saleId` y `saleCode` obtenidos en lectura autorizada; línea «ID de venta: …» con código visible compartida por HTML/PDF. No modificar snapshots comerciales para presentar identidad. |
| `apps/api/src/modules/sales/sales.controller.ts`, contratos/OpenAPI existentes | Mantener rutas y autorización. Reflejar solo la ampliación aditiva del DTO de lectura; validar UUID y conservar Problem Details y respuesta no privada ante denegación. |
| `apps/web/src/offline/offline-setup.ts`, `offline-pos.ts` | Exponer operaciones de POS y lectura del comprobante propio mediante controlador público que coordina las claves/autorización/sealer existentes. No entregar DEK, DB o datos ajenos a componentes de presentación. |
| `apps/web/src/features/offline/offline-workspace.tsx`, `offline-settings.tsx`, `offline-pos-workspace.tsx` (nuevo) | Conectar el POS local preparado/desbloqueado, reutilizar carrito/reglas de pago y confirmar por `OfflinePos.confirmSale`. Mostrar confirmación/ID y comprobante local reales. Bloquear/retirar vistas al lock, logout, cambio de contexto o revocación conocida. No simular ventas desde el harness. |
| `apps/web/src/features/sales/offline-receipt-actions.tsx` (nuevo) | Mostrar comprobante local con el mismo ID, abrir HTML imprimible y descargar ese HTML sin red. Escape de texto y ninguna credencial en el artefacto. El PDF existente queda disponible online después de sync; no llamar a endpoints privados sin conexión. |
| Tests de §22.4 y `ops/browser/run.mjs` | Incorporar regresiones y un escenario integrado en gates de navegador; no sustituir garantías por mocks de repositorios o fixtures que simulen sync. |

La superficie local permite consumidor final y exclusivamente las operaciones de POS ya autorizadas. La carga inicial puede requerir la preparación/autenticación online existente; una pestaña preparada debe operar sin red y recuperar pendientes tras reapertura/desbloqueo sin crear otra venta. No ampliar permisos de lectura offline después de revocación ni retener el payload más allá de la limpieza D02 para facilitar la UI.

El botón de copia usa el portapapeles disponible por acción del usuario y maneja rechazo/API ausente. El ID permanece como texto seleccionable completo; el aviso manual no confirma una copia fallida. La confirmación local explica: «Podés consultar esta venta online con este ID cuando se sincronice». Consultar venta continúa siendo online-only; pendiente no implica que el servidor ya pueda devolverla.

### 22.4 Pruebas y unidades TDD aprobadas

La aprobación habilita a `sdd-build` para ejecutar las tareas D03 de forma atómica y secuencial. Su estado y evidencia se registran en `tasks.md`.

| Unidad | RED requerido antes del cambio mínimo | Archivos/suites y criterios |
| --- | --- | --- |
| D03-T01: confirmación online y copia | ID ausente en éxito; copia exacta, teclado, rechazo/API ausente y segunda venta sin ID anterior. | `apps/web/test/pos-consecutive-sales.test.tsx`, nuevo `sale-confirmation.test.tsx`, `pos-checkout.test.tsx`; Testing Library + axe; A01, A02, A05, A11. |
| D03-T02: identidad en recibo autorizado | HTML/PDF/JSON no contienen el ID de venta; snapshot antiguo permanece inmutable tras regeneración. | `apps/api/test/sales-http.e2e.test.ts`, nuevo `receipt-renderer.test.ts`; extraer texto de PDF, no solo buscarlo en bytes comprimidos; Testcontainers + PostgreSQL runtime/Supertest; A03, A08, A11. |
| D03-T03: confirmación y comprobante locales operables | La UI offline no permite completar el recorrido real; éxito solo después del sellado dual, copia y artefacto local con ID original. | Nuevo `apps/web/test/offline-pos-workspace.test.tsx`; `offline-sale-confirmation.test.ts`, `offline-pos.test.ts`, `receipt-actions.test.tsx`; browser real con IndexedDB/Web Crypto; A04, A06, A09, A11. |
| D03-T04: sync estable y consulta guiada | Recorrido venta offline → comprobante/ID → entrega real → consulta por ID no acreditado. Negativas de tenant/sucursal/sesión y revocación con ID conocido. | `apps/web/test/sale-lookup.test.tsx`, `apps/api/test/historical-ingestion.integration.test.ts`, `sales-http.e2e.test.ts`, nuevo `apps/api/test/sale-id-browser.e2e.ts` integrado al gate; A05–A10. |
| D03-T05: resiliencia y cierre de evidencia | Aserciones faltantes de ID/recibo en reload, cierre de pestaña, ACK perdido, update, expiración/revocación y conflictos. Agregar regresiones antes de cualquier corrección necesaria. | `apps/web/test/browser/offline-pos.mjs`, `offline-update.mjs`, `offline-expiry.mjs`, `offline-resilience.mjs`, `receipt-safety.mjs`; `offline-migration.test.ts`, `offline-revocation.test.ts`, ingestión PostgreSQL; A06, A09, A10, A11. |

Añadir fast-check para secuencias variables de replay: cada replay devuelve la identidad inicial y no crea efectos nuevos. Esas propiedades unitarias complementan las transacciones reales, no prueban aislamiento/atomicidad por sí solas. Fake IndexedDB se limita al nivel unitario; los escenarios de navegador usan almacenamiento y criptografía reales, y los recorridos de sincronización/consulta usan API y PostgreSQL reales.

La matriz negativa incluye OWNER/ADMIN en y fuera de scope, CASHIER en sesión permitida/ajena, EMPLOYEE, tenant distinto, membresía revocada y ausencia de sesión autenticada, para detalle y las tres versiones del recibo. No entregar recibos mediante ACK ni reactivar acceso para recuperar un ID. Validar que el replay no duplica venta, pagos, ledgers, auditoría ni jobs; provocar rollback real en fallo de persistencia/auditoría y de sellado local.

Comandos de cierre tras implementar: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:e2e:critical`. Ejecutar además `pnpm test:e2e:nightly` con `BROWSER=chromium`, `firefox` y `webkit` para offline, y `pnpm test:e2e:catalog` porque el recorrido integrado propuesto se incorpora a `vitest.browser.config.mts`. Las ejecuciones focalizadas usan los configs existentes de Vitest antes del gate raíz. Aplicar las skills `impeccable` y `playwright` durante diseño/verificación UI conforme a AGENTS.md.

Registrar comandos, resultados RED/GREEN, versiones de navegador y artefactos en evidencia D03; ejecutar `sdd-check` para RF-317–RF-323 y regresiones vinculadas. Verificar explícitamente atomicidad, idempotencia, auditoría única, observabilidad existente sin secretos/labels de ID, errores y reintentos. Sin tests skip ni mocks de persistencia para esas garantías. Un check impedido o fallido se informa como pendiente, no como aprobado; WebKit no acredita Safari real ni cierra pendientes previos del gate T236.

### 22.5 Trazabilidad complementaria y riesgos

Las filas RF-317–RF-323 están agregadas a §21. D03 complementa la trazabilidad aprobada sin borrar filas anteriores:

| RF existentes | Relación con D03 | Verificación |
| --- | --- | --- |
| RF-81–RF-83, RF-267–RF-270 | ID global distinto de referencia local, comprobante reproducible e historial intacto. | A01, A03, A04, A06; T01–T03. |
| RF-114–RF-122, RF-131–RF-134, RF-275–RF-279 | Confirmación local, replay, sincronización legítima, rollback y preservación de pendientes. | A04–A06, A09, A10; T03–T05. |
| RF-02, RF-04, RF-21–RF-25, RF-144, RF-151, RF-285 | ID no autoriza; validación backend tenant/rol/sucursal/sesión. | A08, A09; T02, T04, T05. |
| RF-152–RF-154 | ID legible y controles accesibles/responsive. | A02, A07, A11; T01–T04. |
| RF-128–RF-129, RF-173–RF-177, RF-309–RF-316 | Identidad retirada, cifrado dual, ACK mínimo y limpieza segura. | A04, A06, A09, A10; T03–T05. |

| Riesgo | Mitigación propuesta |
| --- | --- |
| Confundir UUID con `OFF-…` o regenerarlo al sincronizar | Etiqueta única «ID de venta», referencia local adicional y aserciones de igualdad en todas las fronteras. |
| Renderizar el ID de la URL sin autorizar | Componer `saleId` desde la fila autorizada bajo RLS; negativas reales en detalle/JSON/HTML/PDF. |
| Reescribir snapshots/respuestas históricas o sobres firmados | DTO de lectura derivado, sin migración ni resellado; comparación de snapshot/bytes previos tras replay y update. |
| Presentar como consultable una venta pendiente | Estado local explícito y ayuda de disponibilidad después de sync; nunca inventar respuesta del servidor. |
| Portapapeles bloqueado o UUID recortado | Fallback manual seleccionable, anuncio accesible y prueba responsive/teclado. |
| Superficie offline actualmente incompleta | T03 conecta el motor real y T04 exige recorrido con API/PostgreSQL; no aceptar prueba de harness como entrega UI. |
| Exponer un comprobante de identidad retirada o conservarlo después de ACK | Control público offline ligado a identidad, retiro de vistas/URLs temporales, respeto a limpieza D02; ningún recibo en delivery/ACK. |
| Comprobantes locales descargados fuera de la PWA | Acción explícita del usuario; no persistir copias privadas adicionales en Cache Storage ni añadir credenciales al artefacto. |

**Aprobación recibida:** el usuario aprobó explícitamente D03 completo en spec y plan §22 el 2026-10-11 («apruebo»), incluida la integración mínima de la superficie POS offline y el comprobante local HTML imprimible/descargable; PDF online tras sincronización. Se habilita generar tareas y comenzar TDD. No cerrar T236 ni otras tareas pendientes con esta aprobación.


## 23. D04 — Historial de ventas autorizado por solicitud del usuario

Alcance: RF-324–RF-328, junto con RF-02/04/24/144/151/322. Incremento vertical con TDD, sin mutaciones nuevas ni cambios de roles.

`GET /api/v1/sales` exige `branchId` UUID; admite exclusivamente `from`, `to`, `status`, `cursor` y `limit` (1–100, predeterminado 25). Fechas ISO locales inclusivas, intervalo UTC calculado en PostgreSQL según `organizations.timezone`. Estado derivado de `sale_cancellations`, sin reescribir ventas. Lectura bajo `TenantTransaction.read`, RLS y los mismos predicados de membresía/branch/actor/titular del detalle. Fuera de scope devuelve página vacía sin datos; membresía revocada es rechazada por el guard existente.

Cursor opaco existente con fecha UTC a precisión de microsegundos e ID; orden `(confirmed_at DESC, id DESC)`, comparación estricta y `limit + 1`. Conserva el índice tenant/sucursal/fecha existente; no requiere migración. No congela un snapshot entre páginas: nuevos registros anteriores al cursor aparecen al volver a la primera página.

`SaleHistory` usa TanStack Query por organización/sucursal/filtros/cursor. `SaleLookup` conserva búsqueda por ID, detalle, anulación y comprobante; selección reinicia formulario de anulación y cambios de contexto remountan estado. Fechas inválidas, carga, vacío, reintento y navegación por teclado son explícitos. Anular invalida detalle e historial.

| RF | Implementación | Evidencia |
| --- | --- | --- |
| RF-324/325/327 | SalesController.list, SalesOperationsService.list | sales-http.e2e.test.ts: PostgreSQL runtime, filtros, empate a microsegundos, cursores y negativos tenant/branch/rol/sesión/revocación |
| RF-326/328 | SaleHistory, SaleLookup, sales-api | sale-lookup.test.tsx; escenario sales-history.mjs con Nest/PostgreSQL reales |

Rollback D04: quitar exclusivamente endpoint/método list, metadatos/snapshot asociados, contrato cliente de historial, SaleHistory y su conexión/estilos, más pruebas y documentación D04. Preservar las modificaciones D03 y previas. Sin cambio de datos, ledgers, auditoría, idempotencia ni offline; observabilidad y errores usan infraestructura HTTP existente.

### D06 — Tendencias y filtros en Ventas

RF-332–RF-335 amplían D04 con presets locales Hoy/semana calendario/mes calendario. `SaleHistory` comparte período y sucursal entre listado y tendencias, conserva la consulta por ID y reinicia paginación al cambiar filtros. El selector incluye una sucursal o todas las autorizadas; el backend revalida membresía, rol, sucursal y propiedad de sesión de CASHIER dentro de la transacción tenant, bajo RLS.

`GET /api/v1/sales/trends?from&to&branchId?&groupBy?` acepta fechas locales inclusivas con máximo 31 días. `groupBy=HOUR` exige un solo día y entrega 24 intervalos horarios locales; `DAY` agrupa fechas para semana y mes. SQL excluye anuladas y completa intervalos vacíos con cero. Devuelve importes decimales como texto y conteos enteros; la UI usa geometría exacta basada en enteros para los gráficos de líneas y ofrece tabla de valores sin depender del color. Para períodos en curso, la web recorta los puntos y filas de la tabla en la hora o fecha actual de la organización, conserva los intervalos transcurridos en cero y actualiza ese límite al avanzar el reloj o volver a la pestaña. Los períodos históricos conservan todos sus puntos. El listado `GET /sales` admite `branchId` opcional para todas las sucursales autorizadas y agrega `branchId` a cada fila. La web tolera la respuesta anterior sin `branchId` cuando consulta una sucursal concreta y usa esa sucursal como contexto. No hay migración ni mutación comercial.

| RF | Implementación y verificación |
| --- | --- |
| RF-332–RF-333 | `sale-history.tsx`, `sales.controller.ts`, `sales-operations.service.ts`; pruebas de UI y PostgreSQL para período, alcance y tenant. |
| RF-334–RF-335 | `GET /sales/trends`, `sales-api.ts`, `sale-history.tsx`, gráficos y valores accesibles; integración con días vacíos, anulaciones, filtro de sucursal y tenant; pruebas UI de corte horario y diario según zona horaria. |

## 24. D05 — ID de venta visible de 12 caracteres

La solicitud del usuario del 2026-10-11 y su elección posterior de 10–12 caracteres actualizan RF-317–RF-323 y agregan RF-329–RF-331. El UUID sigue siendo PK, `clientOperationId`, identidad de la cola offline y parámetro de las rutas existentes. El código visible usa Crockford Base32 de 60 bits tomados de los primeros 12 y últimos 3 dígitos hexadecimales del UUID v4. Así evita los bits fijos de versión y variante, permite derivación idéntica en navegador y API y no cambia los datos históricos.

`packages/shared/src/sale-code.ts` contiene codificación y normalización. La UI presenta y copia 12 caracteres en mayúsculas; la entrada ignora espacios/guiones, distingue el UUID completo anterior y tolera `O/0`, `I/L/1`. La lectura de comprobante JSON agrega `saleCode` derivado de la fila autorizada; HTML/PDF y comprobante local usan el mismo código. El historial muestra el código y conserva el UUID como clave interna.

`GET /api/v1/sales/by-code/:code` resuelve solo ventas visibles bajo la misma transacción tenant, RLS y predicados de rol, sucursal, actor y titular de sesión que el detalle. El rango por prefijo UUID usa el índice de PK existente; el sufijo completa los 60 bits. Se limita a dos coincidencias: ninguna responde 404, una devuelve solo el UUID para llamar al detalle autorizado y dos responden `SALE_CODE_AMBIGUOUS` sin elegir ni enumerar ventas. Un código de 60 bits puede repetirse excepcionalmente; el historial por fecha permite recuperar la venta en ese caso. No se agrega una secuencia online que rompa ventas offline.

| RF | Superficie | Verificación requerida |
| --- | --- | --- |
| RF-329, RF-331 | shared, confirmación, historial, comprobantes API/local | Código estable y coincidente online/offline/replay/sync, reimpresión histórica sin UPDATE; sin efectos comerciales nuevos. |
| RF-330 | resolver API, `SaleLookup`, `sales-api` | Código normalizado y UUID anterior, 404/400/409, negativas reales tenant/sucursal/sesión y revocación. |

Riesgo residual: la abreviación no es una identidad matemática única. Ante colisión se informa el conflicto y se usa el historial autorizado; nunca se retorna la primera coincidencia. Revertir D05 restaura la presentación de UUID completo y elimina exclusivamente el resolver, la utilidad y el contrato aditivo `saleCode`, sin migración de datos ni cambio de sobres.

## 25. D07 — Historial y tendencias de Compras

RF-336–RF-340 agregan lecturas a `purchases` sin migración ni mutaciones comerciales. `GET /api/v1/purchases` lista documentos con snapshots de proveedor y productos, estado derivado de pago/anulación, fechas locales inclusivas y cursor `(confirmed_at, id)`; `GET /api/v1/purchases/trends` agrega por hora o día hasta 31 días y excluye anuladas. Ambas consultas usan `TenantTransaction.read`, RLS y predicados de membresía/branch para OWNER y ADMIN. CASHIER y EMPLOYEE no reciben datos financieros agregados. Los importes viajan como strings decimales.

La web añade `PurchaseHistory` a Compras, con filtros y gráficos equivalentes a Ventas y selección que abre el detalle actual. TanStack Query separa claves por organización, sucursal, filtros y cursor e invalida después de confirmar, pagar o anular. Fecha/hora se presenta en la zona horaria de la organización. Tests PostgreSQL/Supertest cubren tenant, rol, sucursal, anulación, períodos y paginación; Testing Library y Playwright cubren estados, productos, selección, filtros y gráficos accesibles.


### Presentación de Productos — solicitud explícita del 2026-10-12

T236R reúne consulta y operación de stock en Productos [RF-40–RF-43, RF-57–RF-62, RF-145, RF-152–RF-154, RF-221]. El listado presenta nombre, precio y stock; seleccionar una fila revela metadatos y acciones. `CatalogProductStockActions` reutiliza `InventoryAdjustments` e `InventoryStock` en modo compacto para ajustar cantidades con motivo y configurar mínimos. CASHIER conserva consulta; EMPLOYEE conserva ajustes autorizados; OWNER/ADMIN mantienen gestión de catálogo. La ruta `/workspace/inventory` redirige a Productos y desaparece la pestaña Stock. Cambiar organización/sucursal desmonta los formularios. No cambia contratos, reglas de autorización, transacciones ni persistencia.


### T236S — Acciones de producto y ajuste vertical — solicitud explícita del 2026-10-12

Refinamiento de T236R [RF-46, RF-54–RF-63, RF-145, RF-152–RF-154, RF-160, RF-221]. El detalle ofrece Editar y Cambiar stock. `ItemEditor` expone precio, estructura, estado y eliminación únicamente dentro de su panel abierto; las operaciones conservan versiones y restricciones existentes. `CatalogProductStockActions` abre un panel mediante botón con aria-expanded; el formulario compacto de ajuste usa una sola columna en todos los tamaños. La ruta de ajustes usa `historyOnly`: conserva historial/compensaciones de RF-63 y elimina el alta duplicada; se presenta como Historial de ajustes. Sin cambios de contratos, datos, roles, transacciones o arquitectura.

### T236T — Orden del listado de Productos — solicitud explícita del 2026-10-12

Ampliación solicitada: «Stock bajo primero» prioriza el indicador `lowStock` de la API, derivado de saldo menor o igual al mínimo configurado por sucursal. Después aparecen saldos sin alerta y finalmente productos sin saldo aplicable; cada grupo usa nombre e ID como desempate. No se sustituye el mínimo configurado por una cantidad fija. Comparte búsqueda, recarga y tratamiento de sucursal/error con los órdenes existentes.

Refinamiento de presentación [RF-40–RF-43, RF-145, RF-152–RF-154, RF-221]. Gestión y consulta comparten un selector nativo de nombre A–Z/Z–A, precio y stock menor/mayor. Se aplica al resultado de la búsqueda sobre los datos cargados, con nombre A–Z por defecto. Valores monetarios y cantidades se comparan exactamente mediante enteros BigInt escalados; sin coerción a number. Valores ausentes siempre al final; empates por nombre en español e ID. Stock usa solamente saldos disponibles de productos activos que controlan inventario en la sucursal seleccionada; ante error o ausencia de sucursal no se reutilizan saldos. La recarga recalcula el orden seleccionado y el cambio de contexto conserva el desmontaje existente. No modifica API, permisos, persistencia ni operaciones comerciales. [Evidencia](t236t-product-sort-evidence.md).

### T236U — Categorías opcionales y alta encima del listado — solicitud explícita del 2026-10-12

Refinamiento posterior T236V solicitado el mismo día [RF-50–RF-51, RF-145, RF-152–RF-154, RF-221–RF-222]: la vista agrupada inicia categorías como carpetas cerradas, con fondo y borde de tokens verdes, icono, nombre, cantidad y flecha. Botones con aria-expanded/aria-controls abren y cierran cada categoría independientemente, también con teclado. Cada carpeta monta productos al abrirse; reactivar agrupación reinicia carpetas cerradas. Se mantiene búsqueda, orden y Sin categoría; sin cambios de contratos, API o datos. [Evidencia](t236v-category-folders-evidence.md).

Refinamiento de presentación [RF-50–RF-51, RF-145, RF-152–RF-154, RF-221–RF-222]. Checkbox «Agrupar por categorías» desactivado inicialmente: gestión y consulta agrupan resultados de búsqueda por categoría, con nombres en orden alfabético y «Sin categoría» al final. Cada grupo conserva el orden de productos seleccionado; categorías sin resultados no aparecen. Asociaciones con categorías no disponibles se identifican separadamente para no presentarlas como ausentes. `CatalogProductList` comparte estructura semántica de secciones, encabezados y listas. `CatalogReadService.read` expone `categoryId` nullable ya existente en el modelo, bajo la misma transacción tenant y autorización, para acreditar asociación en la consulta; sin migración, mutación, ampliación de roles ni datos financieros. El formulario de alta se inserta inmediatamente después de su botón y antes del listado. [Evidencia](t236u-product-category-groups-evidence.md).

### T236W — Biblioteca SVG de categorías — solicitud explícita del 2026-10-12

[RF-341–RF-343, RF-50–RF-51, RF-221–RF-222]. Selección de 20 iconos Lucide SVG, vendorizados en `apps/web/public/icons/categories` desde revisión fijada con licencia ISC y procedencia. Sin dependencia npm ni CDN; responsabilidad limitada a assets de presentación estáticos. Selector accesible, buscador en español y vista previa para crear/editar categorías de catálogo; gastos no cambian. Identificadores permitidos en shared/Zod y CHECK PostgreSQL, nunca contenido SVG del usuario.

Migración versionada `0111_catalog_category_icons`: columna nullable icon, CHECK de biblioteca, grants por columna INSERT/UPDATE bajo RLS vigente. Creación/edición conservan transacción tenant, locks, versión, epoch y auditoría; hash idempotente incluye icon cuando se envía, omisión en edición conserva el actual y null lo restablece. Payloads omitidos y respuestas idempotentes anteriores siguen siendo válidos. Lecturas activas y gestionadas proyectan icon; carpetas y listado muestran el elegido. Sin reescritura de documentos/snapshots ni cambios offline. [Evidencia](t236w-category-icons-evidence.md).
### T236X — Iconos sin nombres y variedad para almacenes/kioscos — solicitud explícita del 2026-10-12

[RF-341–RF-343, RF-221–RF-222]. Refinamiento del selector: cuadrícula de 52 iconos sin nombres visibles ni nombre en la vista previa, manteniendo labels ARIA, búsqueda en español, selección nativa y retorno de foco. Añade 32 assets del mismo commit Lucide/ISC fijado (bebidas, snacks, alimentos, congelados, limpieza, higiene, cigarrillos, diarios, pilas y recargas). Sin dependencias nuevas; conserva identificadores existentes y los nombres de las categorías. Migración aditiva versionada `0112_catalog_category_kiosk_icons` amplía el CHECK junto al enum shared y schema Drizzle. Sin cambios de flujos comerciales, permisos ni reglas transaccionales. [Evidencia](t236x-kiosk-icons-evidence.md).

### T236Y — Períodos y gráficos en Reportes — solicitud explícita del 2026-10-12

[RF-146–RF-150, RF-152–RF-154, RF-286–RF-287]. Refinamiento de T184C solicitado por el usuario: Hoy, semana desde lunes, mes calendario y rango personalizado inclusivo, interpretados en la zona horaria vigente del negocio. Se conserva Todo el historial. La web convierte Hasta al día siguiente para respetar el contrato existente de reportes con límite final exclusivo; consulta, CSV y PDF comparten filtros aplicados.

`ReportsWorkspace` conserva datasets y permisos; incorpora tendencias de importes no anulados para ventas/compras/gastos, cantidad de operaciones para estos y cantidad de sesiones/aperturas o movimientos para caja/inventario. Inventario actual conserva su consulta de estado presente sin fabricar historial. Se reutiliza `TrendChart` con encabezado configurable, tabla accesible y geometría exacta; dinero se suma mediante `sumMoney` y monedas históricas se grafican separadamente. Hora local para un día, día local para hasta 31 días, ceros transcurridos y corte en el presente actualizado por reloj/foreground.

Los gráficos consultan todas las páginas autorizadas del período usando el endpoint existente, separadas de la paginación visible. No muestran resultados parciales ante fallo, cursor repetido o más de 200 páginas; ofrecen reintento o acotar filtros. Cancelación de la consulta interrumpe solicitudes posteriores. No constituye un snapshot transaccional entre páginas: se conserva la consistencia de lectura vigente del reporte. Sin migraciones, dependencias, mutaciones nuevas ni modificación de autorización, auditoría, idempotencia u offline. [Evidencia](t236y-reports-ui-evidence.md).

### T236Z — Gastos por categoría en un gráfico compartido — solicitud explícita del 2026-10-12

[RF-146–RF-150, RF-152–RF-154, RF-286–RF-287]. Refinamiento de Reportes/Gastos: un gráfico por moneda histórica con todas las categorías que tienen gastos no anulados en el período. Cada categoría usa su ID como identidad, su nombre como leyenda, color y patrón de línea propios; tabla accesible con una columna por categoría. Suma exacta mediante sumMoney, escala común, hora/día local, ceros transcurridos y límite/paginación de T236Y. Se conserva el gráfico de cantidad de operaciones y los filtros existentes.

El dataset de gastos agrega `categoryName` a través de un JOIN por `(organization_id, expense_category_id)` a `expense_categories`, dentro de la misma transacción read-only, autorización y RLS. No filtra categorías inactivas ni modifica gastos históricos. Contrato aditivo de lectura, sin migración ni nuevas dependencias; columnas CSV/PDF vigentes y escrituras permanecen intactas. Respuestas antiguas sin nombre muestran «Categoría no disponible» y conservan el agrupamiento por ID. [Evidencia](t236z-expense-category-charts-evidence.md).

### T236AB — Formato uniforme de cantidades — solicitud explícita del 2026-10-12

Refinamiento de presentación de cantidades en catálogo, inventario, mínimos, ajustes, transferencias, dashboard, reportes/movimientos, ventas, compras, confirmación POS online/offline y comprobantes HTML/PDF online/offline. Regla pública compartida `formatQuantityForDisplay`: enteros sin decimales; fracciones con coma y dos decimales HALF_UP. Decimal exacto, sin conversión a number. Los PDF de reportes usan la misma regla. La precisión persistida, snapshots, cálculos, contratos, CSV para procesamiento y valores editables permanecen íntegros; redondear un campo editable silenciosamente modificaría la cantidad comercial. Sin migraciones ni dependencias nuevas, ni cambios en transacciones, autorización, auditoría, idempotencia o sincronización. RF de presentación: RF-146–RF-147, RF-152–RF-154, RF-221–RF-222; conserva las reglas constitucionales de cantidades.

Evidencia: prueba de regresión RED/GREEN y propiedad con oráculo bigint en quantity-display.test.ts; pruebas de texto real de PDF y HTML de comprobantes; report-quantity-display.test.ts RED/GREEN; comprobante offline conserva snapshots. Verificación Playwright en Inventario actual, mínimos y movimientos con reports-inventory-quantities.mjs. Impeccable detect sin hallazgos en el formateador y Reportes. Comandos de verificación: pnpm --filter @uconext/shared exec vitest run; suites web afectadas con --maxWorkers=1 --testTimeout=20000 (la ejecución concurrente excedió el timeout de 5 s); suites API receipt-renderer, generated-files y report-quantity-display; pnpm lint, pnpm typecheck y pnpm build.

Resultado T236AB: 28 pruebas shared, 48 web y 6 API PASS; lint, typecheck, build y diff --check PASS. Playwright verifica cantidad, mínimo y delta renderizados; no modifica datos reales. La primera ejecución web anterior a recompilar shared tuvo exports obsoletos; resuelto recompilando el paquete. La repetición secuencial con timeout de 20 segundos pasó sin saltar pruebas ni cambiar assertions para ocultar fallos.

### T236AC — Reparar generación PDF en Reportes — solicitud explícita del 2026-10-12

[RF-147, RF-148–RF-150, RF-286–RF-289]. Se reproduce con regresión UI RED: el frontend consultaba QUEUED/PROCESSING y el backend devuelve QUEUED/RUNNING/READY; recibir RUNNING detenía la consulta. Se sustituye PROCESSING por RUNNING y se verifica transición real temporizada hasta el enlace READY. No cambia el contrato público ni la idempotencia de solicitud.

La demo local carecía de worker y almacenamiento, documentado previamente en output/mvp-demo/README.md. Se configura un dispatcher PostgreSQL separado con rol uco_worker, sin BYPASSRLS, y un worker local que usa OutboxWorker/ReportExportService y claim_report_artifact_jobs existentes, procesando solo PDF/limpieza. No envía mensajes a terceros. MinIO fue rechazado por registros y descarga; herramienta S3rver 3.7.1 fijada, instalada con pnpm fuera del workspace, limitada a loopback, almacenamiento persistente y validación de firmas. Es solo entorno de desarrollo; producción conserva el worker y S3 aprobados. Inicio reproducible en start.mjs, secretos preservados en .env.local y artefactos excluidos de Git. No reescribe documentos comerciales ni resetea colas. El worker procesó dos solicitudes que estaban pendientes y una nueva generada desde navegador.

Evidencia: 11 pruebas web de reports-workspace/insights-api PASS, 19 pruebas reports.integration/reports-http con PostgreSQL real PASS (scope, RLS, cross-tenant, idempotencia, revocación, fallos/reintentos), pnpm lint/typecheck PASS. Playwright reports-pdf.mjs usa login demo y la UI real: genera Inventario actual, espera READY y descarga PDF HTTP 200, content-type application/pdf, firma %PDF-, 3622 bytes. node --check del worker local PASS; segundo start.mjs no duplica servicios activos. No cambios en transacciones/auditoría/reintentos backend; worker conserva handlers reales y onDeadLetter.

### T236AD — Reportes PDF profesionales y legibles — solicitud explícita del 2026-10-12

[RF-146–RF-150, RF-286–RF-289]. Reemplaza la serialización genérica de campos internos por tablas específicas para los seis reportes, con título en español, negocio, período inclusivo, generación en hora local, alcance/filtros y cantidad de registros. UUID, IDs de usuario y nombres técnicos no se imprimen. Los estados y movimientos se traducen; las sucursales usan nombres obtenidos bajo contexto tenant, restringidos al scope nuevamente autorizado. Inventario indica estado actual al generar, sin atribuirle un período histórico. La fecha final exclusiva del contrato se presenta como último día incluido.

Formato A4, colores de marca, encabezados/columnas repetidos, filas completas alternadas, cantidades con regla compartida, importes exactos con coma y dos decimales y moneda por fila. Ventas, compras y gastos agregan total neto por moneda, excluyendo anuladas mediante sumMoney. La paginación se estampa con pdf-lib tras el renderer para asegurar su posición en la hoja. Helvetica/Helvetica-Bold se documentan como variante impresa en DESIGN.md: fuentes estándar autónomas, sin dependencia ni descarga nueva en runtime. El detector señaló esas fuentes y se documentó su elección para PDF. Nombre de descarga descriptivo con tipo y fechas, sin UUID. Los archivos anteriores siguen inmutables; los nuevos PDF usan este formato.

Sin migraciones ni contratos HTTP nuevos; report-export conserva transacción, auditoría, autorización antes/después de storage, idempotencia, expiración y reintentos. Lecturas adicionales de organización/zona horaria y sucursales usan el cliente tenant y IDs del alcance autorizado. No modifica CSV ni datos comerciales.

Evidencia RED/GREEN: report-pdf-presentation.test.ts y nombre de archivo; extracción de texto real, fechas inclusivas, hora local, exclusión de campos internos, 85 filas en cinco páginas, encabezados repetidos y estados vacíos. reports.integration.test.ts comprueba nombres de sucursal en PDF y exclusión de IDs/tenant ajeno. Suites afectadas: presentación, cantidades, archivos pasivos, reports.integration y reports-http.e2e (26 pruebas). Verificación visual renderizando ejemplos de gastos, inventario multipágina y texto/importes largos; sin texto fuera de página. Playwright desde la UI real genera/descarga reporte-inventario-actual-2026-10-12.pdf (HTTP 200, application/pdf, 4451 bytes), comprueba nombre y se inspecciona el PDF descargado: negocio/sucursal/fecha/paginación y ausencia de UUID. Worker local recompilado y reiniciado. Checks: pnpm lint, pnpm typecheck y pnpm --filter @uconext/api build. Reproducción visual: node ops/development/preview-report-pdf.mjs; ejemplo local output/pdf/reporte-de-gastos.pdf.

Regeneración: al completar READY/FAILED/EXPIRED se libera la clave de la solicitud anterior, para que Generar PDF cree un archivo nuevo y no devuelva siempre el documento previo. La clave de la nueva solicitud se conserva ante pérdida de respuesta, y QUEUED/RUNNING siguen reutilizando la misma operación. Regresión RED/GREEN UI comprueba nueva clave después de READY y misma clave al reintentar. Se verifican además las suites web reports-workspace/insights-api y build raíz.

Resultado final: 26 pruebas API y 12 web PASS; lint, typecheck, build raíz y diff --check PASS. Playwright genera nuevamente un PDF sin recargar Reportes y confirma que el archivo es distinto al anterior, conservando el nombre legible. El primer build raíz encontró EPERM por archivos abiertos del servidor Next en Windows; se detuvo el servidor local, se completó el build y se volvió a iniciar la web. API/worker/almacenamiento permanecen operativos.

### T236AE — Efectos de inventario en español y con color — solicitud explícita del 2026-10-12

[RF-146, RF-152–RF-154]. La columna Efecto en Reportes/Movimientos de inventario presenta INCREASE como Ingreso y DECREASE como Egreso. TRANSFER_IN y TRANSFER_OUT se presentan como Entrada por traslado y Salida por traslado. Los aumentos usan el verde de marca y las disminuciones el token rojo de texto accesible, conservando etiquetas explícitas sin depender solo del color. No cambia enums, contratos, cantidades ni datos comerciales. Traducciones coherentes con el PDF existente.

Regresión RED/GREEN en reports-workspace.test.tsx verifica los cuatro efectos, dirección visual y ausencia de códigos técnicos. Comandos: pnpm --filter @uconext/web exec vitest run test/reports-workspace.test.tsx test/report-trends.test.ts --maxWorkers=1 --testTimeout=20000 (17 pruebas PASS), pnpm lint y pnpm typecheck. Playwright con reports-inventory-effects.mjs verifica colores computados y axe sin violaciones en 1280/390 px; se inspecciona captura móvil. reports-inventory-quantities.mjs conserva verificación de cantidades, ahora con egresos negativos en el fixture. Detector impeccable sin hallazgos en los archivos UI modificados.

### T236AA — Cantidades legibles en Inventario actual — solicitud explícita del 2026-10-12

[RF-146–RF-147, RF-152–RF-154]. La columna Cantidad de Reportes/Inventario actual presenta enteros sin decimales (`24.000` → `24`) y cantidades fraccionarias con coma y dos decimales (`0.500` → `0,50`, `1.235` → `1,24`), con redondeo decimal HALF_UP exclusivamente visual. Reutiliza formatStockQuantity para enteros y el formateador decimal exacto existente para fracciones. No altera valores de PostgreSQL, mínimos, movimientos, contratos ni exportaciones. Regresión RED/GREEN en reports-workspace.test.tsx; 14 pruebas PASS con report-trends.test.ts. Verificación Playwright mediante reports-inventory-quantities.mjs. Checks: pnpm lint y pnpm typecheck.

### T236Y — Cuestionario de edición sin navegación de acciones — solicitud explícita del 2026-10-12

Refinamiento de presentación [RF-40–RF-43, RF-145, RF-152–RF-154, RF-221–RF-222] que sustituye la botonera interna de T236S. «Editar producto» muestra a la vez datos identificatorios/categoría, precio, tipo/unidad/control de inventario y selector de estado. Cada apartado conserva su guardado explícito mediante la operación API versionada existente; el texto explica que se guarda por apartado. No se encadenan mutaciones para simular una operación atómica nueva. La eliminación queda en un disclosure dentro del editor con confirmación explícita; stock conserva su acción independiente. Sin cambios de API, DB, permisos ni reglas de historial/offline. [Evidencia](t236y-product-questionnaire-evidence.md).

### Ampliación 002 — Cuentas corrientes de clientes

Solicitud y autorización expresa del usuario: venta fiada completa/parcial, deuda compartida, límite estricto y modificación previa por OWNER/ADMIN. Modifica RF-78 para crédito online explícito y sustituye su exclusión funcional bajo [spec cerrado 002](../002-cuentas-corrientes/spec.md). El resto del MVP y la constitución siguen vigentes. Diseño, tareas atómicas y trazabilidad en [plan aprobado](../002-cuentas-corrientes/plan.md) y [tareas](../002-cuentas-corrientes/tasks.md); [evidencia](../002-cuentas-corrientes/evidence.md) y [auditoría de cobertura](../002-cuentas-corrientes/check-report.md).

### T236AF — Corrección de sincronización histórica (2026-10-13)

RF-120, RF-122, RF-128–RF-132, RF-275–RF-278 y RF-309–RF-316: migración 0114 permite persistir sobres históricamente validados de grants abiertos de épocas anteriores tras cambios de catálogo, con metadatos, actor y vigencia original exigidos. Se conserva el bloqueo de grants cerrados y futuros; emisión nueva exige época actual. No cambia alcance ni contratos. Mensajes de sincronización/renovación dejan de atribuir cualquier error al PIN. 41 pruebas PASS, PostgreSQL real, Chromium, lint/typecheck raíz, build API y aplicación de migración local. [Evidencia, archivos, comandos y límites](t236af-offline-sync-evidence.md).

### T236AG — Cambio de PIN offline aprobado (2026-10-13)

RF-344–RF-345 complementan §11.1: `OfflineKeys.changePin` valida el PIN actual por el flujo vigente, desenvuelve la DEK original temporalmente como CryptoKey extraíble solo para reenvolverla con Argon2id/AES-KW y la clave de dispositivo AES-GCM, sin exportar bytes ni reemplazar registros. Salt e IV nuevos; compare-and-swap de la envoltura en transacción IndexedDB con revalidación de identidad y generación para impedir cambios concurrentes/logout/revocación. `OfflineSetup` expone la acción y OfflineSettings muestra un formulario desplegable con validación, errores y éxito accesibles. No requiere API, migraciones ni nuevas dependencias. Pruebas unitarias de cifrado, conservación, fallos y carrera; Playwright con almacenamiento y Web Crypto reales, reload, red y ACK.

Implementación verificada: 26 pruebas afectadas PASS, Playwright Chromium con 13 escenarios, axe/foco desktop/móvil, lint/typecheck raíz y build web. [Evidencia, archivos y límite de reversión](t236ag-offline-pin-evidence.md).

### T236AH — Aviso y continuidad del POS ante pérdida de red (2026-10-13)

RF-346–RF-347, solicitados explícitamente por el usuario, complementan §11 y RF-116–RF-120: el POS abierto conserva montadas sus superficies online/local, precarga el controlador offline mientras hay conexión y bloquea el online con hidden/inert al recibir el evento offline. Aviso accesible con foco, acción local sin navegación y retorno explícito tras recuperar red. No convierte ventas automáticamente; preserva carrito y referencia idempotente online en memoria, con advertencia de no recrear una confirmación incierta. La administración conserva el boundary anterior; errores de transporte al revalidar datos ya disponibles no desmontan el contexto POS, mientras errores de autorización siguen bloqueándolo.

30 pruebas afectadas PASS, Chromium desktop/móvil con axe y foco, motor offline versiones 1/2, expiración/reload y actualización PWA; lint/typecheck raíz y build web PASS. Revisión Impeccable **ship** y documentación visual sin cambios de sistema. [Archivos, comandos, garantías y límites](t236ah-pos-connection-evidence.md).


## 26. D08 — Rediseño de interfaz, fase 1 (solicitud explícita 2026-11-16)

Origen: crítica impeccable del 2026-11-16 (`.impeccable/critique/`, 15/40 en heurísticas). El usuario eligió: dirección «Mostrador + panel guiado», estilo «verde cálido de almacén», alcance por fases y lenguaje de almacén.

Alcance: presentación únicamente. No cambia RF, contratos API, permisos, idempotencia, offline ni datos. Los RF afectados en su forma de presentación son RF-142–RF-145, RF-152–RF-154 y RF-346/347; las garantías de cada uno se conservan.

- Navegación agrupada por tarea, con iconos y una barra inferior en móvil. Los grupos son Inicio, Vender, Caja, Stock, Clientes y proveedores, Dinero y Ajustes. Los ítems se filtran por rol igual que antes. Las rutas existentes no cambian.
- El encabezado muestra la organización o la sucursal como texto cuando solo hay una opción disponible.
- Inicio agrega accesos rápidos por rol y el estado de caja. Ese estado sale de la lectura existente de cajas abiertas del POS (`GET /sales/checkout-context`), sin endpoints nuevos.
- Mostrador:
  - Refinamiento D08-T03 (opción A, 2026-12-18) para mostrador online [RF-38, RF-72–RF-83, RF-152–RF-154, RF-346–RF-347]. Carrito fijo, categorías y grilla con ilustraciones locales. F2 enfoca la búsqueda. Enter prioriza el código exacto antes del primer resultado. F10 abre el cobro y Esc vuelve a productos. Solo la confirmación explícita envía la venta. Sin cambios de contratos, persistencia ni reglas de cálculo;
  - los botones +/− aplican solo a unidades enteras;
  - total destacado y fijo en móvil, y cobro en un toque por medio habilitado;
  - el pago dividido, el cliente, el fiado y el descuento quedan como opciones secundarias;
  - el modo sin conexión queda como acción secundaria y RF-346/347 se mantienen.
- Lenguaje y formato:
  - el dinero se muestra en es-AR (`$ 1.800,00`) y las cantidades con separador de miles;
  - los roles y los medios de pago se muestran traducidos;
  - «Sesión de caja» pasa a «Turno de caja» en la navegación y los títulos de esta fase.
- Tokens: el fondo pasa a cálido neutro. El efecto vidrio sale de las superficies operativas. El verde Bosque y Plus Jakarta Sans se conservan. DESIGN.md se actualiza al cerrar la fase.

Verificación:
- pruebas de componentes por cada conducta nueva;
- gate crítico de navegador (axe, foco y desborde en 1440/1024/768/390);
- lint, typecheck y suite web.

### 26.1 D08 fase 2 — Turno de caja

- La pantalla se llama «Turno de caja».
- Arriba muestra el turno seleccionado: caja, estado, efectivo esperado, apertura e inicial.
- Siguen «Abrir turno» e «Ingresar o retirar efectivo». El filtro «Ver turnos» queda bajo el título.
- Un equipo sin dispositivo autorizado muestra la acción «Habilitar este equipo» (`/workspace/offline`) para OWNER/ADMIN, que son los roles que autoriza el backend; CASHIER recibe la indicación de pedírselo.
- El cierre se presenta en cuatro pasos sobre los mismos comandos: «Empezar el cierre», «Revisar ventas pendientes», contar y «Confirmar cierre». También está «Cancelar el cierre».
- Los importes se aceptan como `2.500,50` y se muestran como `$ 2.500,50`.

### 26.2 D08 fase 3 — Listados legibles

- **Gastos:** OWNER/ADMIN ven «Historial de gastos» desde la lectura de reportes ya autorizada, sin endpoints nuevos. Seleccionar un gasto abre el detalle existente.
- **Auditoría:**
  - un diccionario en la web traduce `entity_type.action`; los códigos desconocidos se muestran tal cual, con un rótulo genérico;
  - la persona se resuelve con `userId` de `/users/management`, un campo aditivo con la misma regla de visibilidad;
  - si no es visible, se muestra «Otra persona»;
  - los eventos `outbox.*` y `configuration.*` se ocultan por defecto con «Mostrar también eventos automáticos»;
  - no cambia el endpoint `/audit` ni sus permisos.
- **Formato:** `formatMoney` y `paymentMethodLabel` en compras, historiales, gastos y reportes.

## 27. D09 — Modo simple para el primer cliente (solicitud explícita 2026-12-18)

Alcance: presentación. No cambia RF, contratos API, permisos, migraciones, idempotencia ni operación offline.

- **Cuándo aplica:** con una sola sucursal activa. Se calcula con la lectura existente de sucursales; no hay un ajuste nuevo que guardar. Al activar una segunda sucursal vuelve el menú completo.
- **Menú:** siete entradas diarias y un grupo «Más». Usuarios, Medios de pago, Categorías de gasto, Vender sin internet, Sucursales, Cajas registradoras y Auditoría pasan a Ajustes. Ninguna ruta se elimina y la visibilidad por rol no cambia.
- **Sucursal:** con una sola, no se muestran su nombre en el encabezado, la pestaña Transferencias ni el filtro de sucursal de Reportes.
- **Caja única [RF-30, RF-91–RF-94]:** si la sucursal no tiene cajas activas, OWNER o ADMIN crea «Caja principal» al abrir el primer turno. Son dos comandos existentes: alta de caja y apertura. Si la apertura falla, la caja queda creada y el reintento la reutiliza. CASHIER recibe la indicación de pedirlo. El selector de caja aparece solo si hay varias disponibles.
- **Primeros pasos:** OWNER y ADMIN ven producto, caja y primera venta hasta que la sucursal tenga una venta.

Pendiente de decisión: habilitar el equipo sin PIN. Toca RF-116, RF-127 y RF-230, y requiere aprobación.

## 28. D10 — Inicio minimalista (solicitud explícita 2026-12-18)

Alcance: presentación. No cambia RF, contratos API, permisos ni migraciones.

- **Vista principal [RF-142, RF-143]:** ventas con gráfico de barras, cantidad de ventas, venta promedio, gastos, ventas menos gastos, más vendidos (cinco) y productos para reponer (cinco, con enlace a Productos).
- **Detalle plegado [RF-142]:** «Ver más detalles» conserva medios de pago, compras y resumen de cajas. No se retira información exigida.
- **Resultado operativo [RF-143]:** se llama «Ventas menos gastos» y aclara que no es la ganancia.
- **Gráfico:** usa `/sales/trends`, ya existente: por hora cuando el período es un día y por día hasta 31 días. En períodos más largos se muestran los números sin gráfico.
- **Comparación:** segunda lectura de `/dashboard` para el período anterior, cortada en el mismo tiempo transcurrido. Sin una base positiva no se muestra porcentaje. Si falla la comparación o el gráfico, los números siguen visibles.
- **Período inicial:** la semana para OWNER y ADMIN, el día para CASHIER.
- **Roles [RF-144, RF-145]:** CASHIER ve sus ventas y sus turnos; EMPLOYEE no consulta ventas.

## 29. D11 — Rediseño de cinco secciones (solicitud explícita 2026-12-18)

Origen: cinco capturas de referencia del usuario para Clientes, Gastos, Reportes, Ventas e Inventario. Tema claro, sin modo oscuro.

Alcance: presentación. No cambia RF, permisos, migraciones, idempotencia ni operación offline. Hay un solo campo nuevo de lectura en la API.

- **Componentes comunes:** `apps/web/src/components/section` reúne encabezado, indicadores, búsqueda, filtros, tabla que se vuelve tarjetas, píldoras, menú «•••» y dona. Las cinco secciones los comparten.
- **Campo aditivo `paymentMethods`:** lista los medios con que se cobró cada venta en `GET /sales` y `GET /reports/sales`. Usa los mismos permisos y RLS que la venta. El CSV no cambia. Una API anterior sin el campo se muestra con «—».
- **Clientes:** resumen, filtros por deuda y estado, uso del límite y «Ver fiado» en la fila.
- **Gastos:** gráfico por categoría, búsqueda y filtros. El filtro Hasta ahora incluye el día completo: antes omitía los gastos de ese último día.
- **Ventas [RF-142]:** indicadores, períodos, búsqueda por código, filtros plegados y exportación CSV con la lectura de reportes existente. Los gráficos de D06 siguen en «Ver la evolución del período».
- **Inventario [RF-38]:** productos, precios y stock en una tabla, con filtros por categoría, stock y estado. Editar está en la fila; cambiar stock, ver la ficha y activar o desactivar, en el menú. Las pestañas de la sección quedan bajo el título.
- **Reportes:** pestañas por tipo, filtros de aplicación inmediata, indicadores, un gráfico de importe o cantidad y la distribución por medio de pago (OWNER y ADMIN) o categoría. Se conservan los seis reportes, CSV y PDF. El período inicial pasa de Hoy a Este mes, como en la referencia.
- **Marca:** la interfaz muestra «UcoGestión». Los identificadores técnicos y criptográficos no cambian.

### 29.1 D11 — Extensión al resto de las pestañas, bloque 1 (solicitud explícita 2026-12-18)

Alcance: presentación de Proveedores, Compras y Turno de caja. Sin cambios en la API, la base de datos, los permisos ni la operación offline.

- **Proveedores:** resumen de activos e inactivos, búsqueda por nombre, CUIT o contacto, filtro por estado, edición en la fila y el resto en «•••».
- **Compras [RF-100–RF-109]:** el historial abre la pantalla y la carga está en «Nueva compra», que conserva lo escrito al cerrarse. Los indicadores salen de `/purchases/trends`, por lo que cubren hasta 31 días. «Pendientes de pago» es un filtro a la vista. El período inicial pasa de Hoy a Este mes. EMPLOYEE conserva solo la recepción y la consulta por ID.
- **Cantidad y costo de compra:** aceptan `2,5` y `1.500,50`. La web los convierte al decimal canónico con `parseMoneyInput`, igual que en Caja; la API recibe lo mismo que antes.
- **Turno de caja [RF-91–RF-99]:** pestañas, botones que despliegan movimiento y cierre, y tabla cuando hay varios turnos. Comandos, idempotencia, cierre en cuatro pasos, conflictos y cierre excepcional no cambian.

### 29.2 D11 — Bloque 2, pantallas de Ajustes (solicitud explícita 2026-12-19)

Alcance: presentación de Ajustes, Usuarios, Sucursales, Cajas registradoras, Categorías de gasto, Medios de pago, Auditoría y Vender sin internet. Sin cambios en la API, la base de datos, los permisos ni la operación offline.

- **Ajustes:** accesos arriba y una tarjeta por dato (comprobantes, hora y moneda), cada una con su guardado y su aviso.
- **Usuarios:** tabla con rol, sucursales y estado. «Invitar persona» abre el alta; las invitaciones pendientes aparecen aparte y solo si hay. Pausar y revocar pasan a «•••».
- **Sucursales, Cajas registradoras y Categorías de gasto:** lista con estado y alta a pedido. La revisión de bloqueos antes de desactivar una sucursal no cambia.
- **Categorías de catálogo:** comparte componente con las de gasto, por lo que adopta la misma lista y conserva íconos y edición.
- **Auditoría:** los filtros se aplican al elegirlos; desaparece «Aplicar filtros».
- **Vender sin internet:** estado, vigencia y cantidad de pendientes en una tarjeta, y las operaciones pendientes en tabla.

### 29.3 D11 — Bloque 3, existencias e Inicio (solicitud explícita 2026-12-19)

Alcance: presentación de Historial de ajustes, Transferencias e Inicio. Sin cambios en la API, la base de datos, los permisos ni los cálculos.

- **Historial de ajustes:** tabla con fecha, motivo, cantidad con signo y búsqueda; se suma el filtro de ingresos y egresos. La confirmación de «Revertir» aparece debajo de la fila.
- **Transferencias:** «Nueva transferencia» abre el formulario, que sigue abierto al cambiar el origen. La tabla agrega la fecha y pliega las transferencias de más de tres productos.
- **Inicio:** encabezado, filtros, tarjetas y resumen usan los componentes comunes. Se conservan los datos, los períodos y los accesos por rol.
- **Horas:** las listas de existencias usan formato de 24 horas («21:00»).
- **Stock por sucursal:** `/workspace/inventory` redirige a Productos; solo se usa su versión reducida, dentro del editor de productos, sin cambios.

## 30. D12 — Lectura de peso desde Cuora Max ST

RF-348 amplía RF-38 y reutiliza RF-42–RF-46 y §9.4. El carrito prioriza el código fijo exacto. Para el formato de balanza valida el EAN-13, resuelve el PLU contra el SKU numérico de los productos disponibles y carga o acumula los kilos como decimal exacto. Ante dos SKU equivalentes por ceros iniciales, pide corregir el catálogo. El carrito envía la misma pareja `itemId` y `quantity` al cálculo online u offline correspondiente. La cotización, confirmación y sincronización siguen los contratos y reglas existentes.

### Configuración de la balanza y del catálogo

1. En **Configurar equipo → Balanza → Código de barras → Venta por peso**, configurar `27PPPPPCCCCC` y activar **Imprimir en tickets**. Los 12 dígitos de datos son la cabecera fija `27`, cinco dígitos para **Código del PLU** y cinco para el peso en gramos. La balanza agrega el dígito de control. Reservar `27` para este formato en el POS. En cada corte, elegir **Usar EAN gral.** o aplicar el mismo formato en la ficha del PLU. [Manual de Systel, págs. 40–41](https://soporte.systel-global.com/downloads/Manuales-de-usuario/Manuales-Usuario-Systel/Cuora-MAX-ST-manual_ESP.pdf#page=40), [edición del PLU, pág. 34](https://soporte.systel-global.com/downloads/Manuales-de-usuario/Manuales-Usuario-Systel/Cuora-MAX-ST-manual_ESP.pdf#page=34).
2. En UcoGestión, usar el **Código del PLU** de la ficha del artículo como SKU numérico entre `1` y `99999`. Se admiten ceros a la izquierda dentro de los cinco dígitos, siempre que el código identifique un solo producto disponible. Dar de alta el corte como producto fraccionable, con stock medido en kg si se controla inventario, y cargar su precio por kg.
3. Al poner la balanza en servicio, imprimir y escanear un ticket de peso conocido para comprobar la posición y escala del campo de peso. Para código de PLU `123` y peso de `1,250 kg`, el formato esperado es `27 00123 01250 5`, que el lector debe enviar completo y seguido de Enter. A `$12.000/kg`, el resultado esperado es `$15.000`.

## 31. D13 — Reporte de ventas por producto

RF-349 y RF-350 reutilizan el alcance autorizado de Reportes, los períodos locales y el detalle de Ventas. La vista cuenta ventas distintas y agrupa ítems por su identidad, usando el nombre histórico más reciente del período y cantidades decimales exactas. Las cantidades respetan la unidad de medida configurada. El catálogo distingue Unidad y Fraccionable, por lo que el reporte muestra el valor fraccionario tal como se registró sin inferir una unidad física. Las líneas usan su importe histórico antes del descuento general y la evolución de ventas usa el total de la operación. Las anulaciones se excluyen de ventas vigentes.

Las lecturas `GET /reports/sales-by-product` y `GET /reports/sales-by-product/:itemId` se ejecutan bajo RLS para OWNER y ADMIN. Admiten período local de hasta 31 días, `to` exclusivo, sucursal opcional y paginación. Los productos se ordenan por importe vendido, de mayor a menor. En esta vista, los totales, la evolución, los medios de pago y el detalle salen de la misma selección de ventas. Se usa `occurred_at` cuando está registrado y `confirmed_at` en las demás ventas. El saldo de períodos cerrados suma el ledger de inventario registrado antes del cierre local, incluidas reversas y transferencias. Para un período en curso usa la proyección actual. Los ítems sin seguimiento de inventario no tienen un saldo. Un registro offline puede incorporarse a su fecha original de venta mientras su movimiento de stock entra en la fecha en que quedó registrado.

## 32. D14 — Detalle por comprobante y barras por producto

RF-351 y RF-352 son cambios de presentación: no agregan endpoints ni migraciones. El detalle usa `GET /sales/:id`, con su autorización vigente, y se consulta recién al abrir la fila. El descuento general es la diferencia exacta entre la suma de líneas y el total. El gráfico usa la primera página de `GET /reports/sales-by-product`, ordenada por importe, y no cambia al buscar en la lista. Reemplaza a «Evolución por producto» sin producto elegido, que repetía «Evolución de ventas». La evolución de un producto sigue apareciendo al elegirlo.
