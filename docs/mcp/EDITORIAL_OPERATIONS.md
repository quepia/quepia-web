# Operación Editorial en el MCP de Quepia

Este documento describe el modelo editorial, la verificación de publicaciones reales por cuenta y red, las alertas, las actualizaciones seguras en lote sobre el Kanban y los límites reales de la integración con Zernio.

---

## 1. Herramientas MCP editoriales

| Herramienta MCP | Tipo | Capacidad | RPC en Postgres | Qué hace |
| --- | --- | --- | --- | --- |
| `editorial_get_calendar` | Lectura | `tasks.read` | `mcp_editorial_get_calendar` | Consulta la grilla editorial por rango horario local, proyecto, red, responsable o estado sin mezclar vencimiento interno con salida real. |
| `editorial_list_undated` | Lectura | `tasks.read` | `mcp_editorial_list_undated` | Lista tarjetas editoriales sin fecha de salida definida (aun si tienen `deadline` de producción). |
| `editorial_get_task_publications` | Lectura | `tasks.read` | `mcp_editorial_get_task_publications` | Verifica el estado por destino (cuenta + red), URL pública, IDs de proveedor, errores, `last_verified_at`, réplica a Facebook y sugerencias de vínculo. |
| `editorial_list_events` | Lectura | `tasks.read` | `mcp_editorial_list_events` | Devuelve eventos `publication_confirmed`, `publication_failed`, `schedule_changed` y alertas próximas `upcoming_missing_requirements` deduplicadas. |
| `editorial_link_publication` | Escritura | `tasks.write` + admin social | `mcp_editorial_link_publication` | Vincula una tarjeta con un registro real del proveedor del mismo proyecto o declara una cuenta esperada (sin poder inventar estados `published`). |
| `tasks_preview_batch_update` | Solo lectura | `tasks.read` | `mcp_tasks_preview_batch_update` | Calcula sin escribir el antes/después para mover columnas, reasignar responsables o editar fechas en lote y firma un `preview_token` HMAC (15 min). |
| `tasks_apply_batch_update` | Escritura | `tasks.write` | `mcp_tasks_apply_batch_update` | Aplica el lote validado verificando concurrencia optimista (`mcp_task_state_hash`), registra auditoría append-only en `sistema_kanban_change_log` y permite `tasks_void_operation` atómico. |

> **Nota sobre permisos sociales:** Cuando el token MCP tiene `tasks.read` pero **no** tiene `social.analytics.read` ni `social.publish.write` (o el usuario no es administrador global social), las herramientas editoriales muestran los estados verificados (`scheduled`, `published`, `failed`, `unverifiable`) pero enmascaran `@username`, `public_url`, `zernio_post_id`, `platform_post_id` y `error_message` devolviendo `"desconocido"`.

---

## 2. Separación estricta de fechas y zonas horarias

- **Zona horaria por proyecto (`sistema_projects.timezone`):** por defecto `America/Argentina/Cordoba`, validada contra `pg_catalog.pg_timezone_names`. Los instantes se almacenan en `TIMESTAMPTZ` (UTC) y todas las consultas exponen tanto el instante UTC como la representación `*_local` en la zona del proyecto.
- **Rangos locales sin hora (`YYYY-MM-DD`):** `date_from` se interpreta desde `00:00:00` inclusive y `date_to` es semiabierto (`< día siguiente 00:00:00`) en la zona horaria de **cada proyecto**.
- **Cuatro fechas separadas (nunca inferidas entre sí):**
  1. `internal_due_at` (`sistema_tasks.deadline`): vencimiento interno del equipo/producción. **La migración nunca convierte `deadline` en fecha de publicación.**
  2. `planned_publish_at` (`sistema_tasks.planned_publish_at` o slot esperado): fecha de salida prevista por estrategia.
  3. `confirmed_scheduled_for` (`sistema_task_publication_targets.scheduled_for`): solo existe cuando la publicación tiene `zernio_post_id` y confirmación real del proveedor (`status = 'scheduled'`).
  4. `actual_published_at` (`sistema_task_publication_targets.published_at`): fecha/hora real observada en proveedor/red (`status = 'published'`).
  5. Fuente auxiliar etiquetada por separado: `calendar_event_publish_at` (`sistema_calendar_events` con `tipo = 'publicacion'`).

---

## 3. Evidencia de publicación, réplica a Facebook y `"desconocido"`

Cada destino por cuenta y red (`sistema_task_publication_targets`) conserva su máquina de estados:

- `unscheduled`: destino esperado declarado o borrador sin programar en el proveedor.
- `scheduled`: confirmado en Zernio (`zernio_post_id IS NOT NULL`, `scheduled_for IS NOT NULL`). Si la sincronización queda atrasada (`now() > scheduled_for + 15 min` sin `last_verified_at >= scheduled_for + 5 min`), la lectura calcula en vivo `status = "unverifiable"` con `unverifiable_reason = "stale_sync_past_scheduled_time"`.
- `published`: exige evidencia positiva (`provider_webhook`, `provider_sync`, `provider_analytics_link` o `explicit_link` sobre un registro real del proveedor del mismo proyecto) más identificador en red/proveedor y `last_verified_at`. Si luego se detecta borrado en red, mantiene `published` con `deleted_detected_at` informado.
- `failed`: fallo confirmado por webhook/GET de Zernio (`provider_webhook` / `provider_sync`) o error previo al envío (`local_send_error`).
- `unverifiable`: falta evidencia, cuenta desconectada / removida (`account_without_active_coverage`), sincronización vencida o réplica nativa Instagram→Facebook sin registro verificable en Zernio (`meta_native_crosspost`).

**Invariantes de negocio:**
- Una tarjeta en columna `"Notificado"`, `"Listo para publicar"`, con `completed = true` o `approval_status = 'published'` **nunca** figura como `published` si no existe evidencia del proveedor o la red.
- Instagram y Facebook se evalúan por separado: si Instagram salió y Facebook falló, la tarjeta queda `overall_publication_status = "partial"` mostrando la URL de Instagram y el error específico de Facebook.
- Las coincidencias por horario (`±24h`) o similitud de copy sobre `sistema_social_posts` sin tarjeta vinculada se devuelven **exclusivamente** en `link_suggestions` (`suggested: true`, `is_confirmed: false`, `evidence_type: "suggestion_only"`) y nunca escriben ni confirman publicación por su cuenta.
- Cuando no hay copy, archivos finales o aprobaciones cargadas en Quepia (por ejemplo, entregados por fuera del sistema), el valor devuelto es `"desconocido"` con `state: "desconocido"`, evitando afirmar falsamente que falta.

---

## 4. Ejemplos de consultas MCP

### A. «¿Qué debería salir mañana?»
Consultá `editorial_get_calendar` acotado al día siguiente en `date_scope: "publication"`:

```json
{
  "tool": "editorial_get_calendar",
  "arguments": {
    "date_from": "2026-12-11",
    "date_to": "2026-12-11",
    "date_scope": "publication",
    "include_completed": true,
    "page_size": 50
  }
}
```

Interpretá los campos `dates.planned_publish_local`, `dates.confirmed_scheduled_for_local`, `targets[].status`, `approval.status` y `final_files.status`. Las tarjetas que todavía no tienen fecha definida aparecen aparte llamando a `editorial_list_undated`.

### B. «¿Qué salió hoy?»
Consultá `editorial_get_calendar` filtrando por `date_scope: "actual_published"` y `status: "published"` (o sin `status` si también querés ver salidas parciales `"partial"`):

```json
{
  "tool": "editorial_get_calendar",
  "arguments": {
    "date_from": "2026-12-10",
    "date_to": "2026-12-10",
    "date_scope": "actual_published",
    "page_size": 50
  }
}
```

### C. «¿Qué piezas requieren intervención?»
Combiná la vista de alertas y eventos con la consulta filtrada del calendario:

```json
{
  "tool": "editorial_list_events",
  "arguments": {
    "event_types": ["publication_failed", "upcoming_missing_requirements", "schedule_changed"],
    "include_live_upcoming": true,
    "lookahead_hours": 48,
    "limit": 50
  }
}
```

Y para ver tarjetas activas con fallos, cobertura `unverifiable`, bloqueo o cambios pedidos:

```json
{
  "tool": "editorial_get_calendar",
  "arguments": {
    "status": "needs_intervention",
    "page_size": 50
  }
}
```

### D. Reorganizar fechas/columnas en lote de forma segura

1. Ejecutar `tasks_preview_batch_update` (cero escrituras) para obtener el diff antes/después y `preview_token`.
2. Mostrar al usuario cada tarjeta afectada (`task_url`, `before`, `after`).
3. Confirmar con `tasks_apply_batch_update` pasando el mismo `operations`, un UUID nuevo en `idempotency_key` y `preview_token`. Si alguien modificó alguna tarjeta desde la vista previa, la llamada falla entera con `concurrent_modification` sin aplicar cambios parciales.

---

## 5. Flujo de webhooks + reconciliación y límites reales de Zernio

1. **Webhooks de entrada (`/api/webhooks/zernio/operations`):** procesa `post.published`, `post.partial`, `post.failed`, `post.scheduled`, `post.cancelled`, `post.platform.published` y `post.platform.failed` (se ignora `test: true`). Primero corre el worker (`webhook.process` -> `social_apply_publication_observation` con bloqueo de destino y protección monotónica ante eventos viejos o reintentos idénticos) y recién después despacha avisos de Telegram, evitando carreras.
2. **Reconciliación periódica (`publications.reconcile`):** se programa cada 10 minutos con prioridad `18` respetando la reserva de cuota de Zernio (`rateReserve`), consulta `GET /posts/:id` para publicaciones pendientes/parciales/atrasadas, actualiza `last_verified_at` sin borrar evidencia histórica ante errores de red, y escanea `upcoming_missing_requirements` sin tocar `sistema_assets.approval_status`.
3. **Límites reales de Zernio y dependencias de entorno:**
   - **Réplica nativa Meta (IG → Facebook):** si el cliente comparte automáticamente de Instagram a Facebook de forma nativa fuera de Zernio, Zernio no recibe webhook ni devuelve `platformPostId`/`public_url` de Facebook. El destino de Facebook se informa explícitamente como `unverifiable` (`meta_native_crosspost`) y no se afirma publicación.
   - **Suscripción de webhooks:** el webhook de operaciones en Zernio debe incluir `post.platform.failed` además de `post.platform.published`, `post.published`, `post.partial` y `post.failed` (actualizado en `scripts/social/zernio-webhooks.mjs`).
   - **Cobertura y permisos:** cuentas desconectadas (`needs_reconnection`, `is_active = false`, `provider_removed_at IS NOT NULL`) quedan en `unverifiable`; la vinculación manual y detalles de cuenta requieren administrador social global y capacidades sociales en el grant OAuth; ninguna lectura/monitoreo dispara publicaciones automáticas.

## `tasks_get_task`: resumen de publicaciones vinculadas

La respuesta incluye `publications`, calculado con `private.editorial_build_card_item` (la misma lógica de `editorial_get_task_publications`). Los parámetros y el permiso (`tasks.read`) no cambian, y sin permiso social los datos de cuenta y enlace salen enmascarados igual que en las herramientas editoriales.

- `status` / `status_label`: estado general. `linked_count`: destinos con un registro vinculado. `last_verified_at`: última verificación.
- `items[]`: red, cuenta, estado, hora programada (`scheduled_for`), hora real (`published_at`), enlace (`public_url`), error y última verificación por destino.
- **Sin registro vinculado** devuelve `unverifiable` («sin verificar») con `reason: "no_linked_record"`, nunca «sin programar»: la pieza puede estar programada por fuera de Quepia. «Sin programar» queda para borradores vinculados.
- Una publicación cancelada sin otro intento posterior figura como `cancelled` («cancelado»).
- `published_at` o `public_url` en `null` con estado `published` indica que el proveedor confirmó la salida sin informar ese dato; no se completa con la hora programada.
- Lee datos guardados: no consulta a Zernio. Para refrescar antes de leer, usar `social_list_publications`.

## `social_list_publications`: verificación por tarjeta (herramienta existente)

Antes de sumar herramientas nuevas, la verificación por tarjeta reutiliza `social_list_publications` (`/api/social/mcp/publications`):

- **Permiso:** las dos consultas (`social_list_publish_targets`, `social_list_publications`) aceptan `social.publish.write` o el permiso de solo lectura `social.analytics.read`. Las escrituras siguen exigiendo `social.publish.write`, y la clase de rate la decide la acción en el servidor (migración `20261210182000_social_list_publications_read_access.sql`). Se mantiene el requisito de administrador global.
- **Orden:** primero se refrescan desde Zernio todas las publicaciones pendientes del alcance (proyecto, tarjeta, publicación, ventana) y recién después se aplica `statuses`. Antes se filtraba primero y un post recién publicado quedaba afuera de una consulta por `published`.
- **Destinos:** cada publicación trae `destinations[]` por cuenta y red con `verification_status` (`unscheduled`, `scheduled`, `published`, `failed`, `unverifiable`, `cancelled`) y `verification_label` en español. Solo el ID o la URL del post en el proveedor, o una vinculación explícita, confirman «publicado». Una réplica nativa de Instagram a Facebook (`meta_native_crosspost`) queda «sin verificar» con `reason: facebook_replication_not_verifiable_in_provider`.
- **Solo lectura:** la consulta hace únicamente `GET /posts/:id` a Zernio; nunca crea, programa, reintenta ni cancela. Un refresco que llega después de un webhook más reciente no lo pisa (guarda por `updated_at`).
- **Compatibilidad:** si todavía no se aplicaron las migraciones editoriales, el listado funciona igual y la cobertura de destinos externos se informa como `desconocido`.

Ejemplo: «¿Salió la pieza de esta tarjeta?»

```json
{ "project_id": "<proyecto>", "task_id": "<tarjeta>", "statuses": ["published", "partial"] }
```
