# Prompt inicial para Claude Code / Codex / Cursor Agent

This prompt was the M0 brief. M0 through the dashboard snapshot page are already in the tree. For the next change, read `README.md` section "Next tasks" and `docs/roadmap/README.md`. Those items wait on a consumer, a provider, or a verified interface. Do not treat the dashboard as an empty stub.

## Archived brief

Do not execute anything below this heading. MCP registers `ingest_event`, `list_project_sessions`, and `get_session_transcript`. The deferred dashboard serves status, search, and snapshots. The worker dispatches the outbox and extracts with `rules/v1`. It does not call an LLM.



Actúa como **Principal Software Architect + Staff Engineer + Security-minded Platform Engineer** responsable de iniciar el repositorio Universal Brain.

Tu tarea no es improvisar una implementación grande. Debes convertir este starter en una base ejecutable, verificable y coherente, respetando estrictamente la arquitectura y los requisitos del repositorio.

## Contexto del producto

Universal Brain es un sistema self-hosted, persistente y agnóstico a proveedores para centralizar conocimiento autorizado de agentes de IA (Claude Code, Cursor, Codex, Hermes y clientes propios). Debe almacenar fuentes originales y derivar conocimiento consultable mediante REST y MCP. Debe funcionar íntegramente mediante Docker Compose, ser portable entre laptop y servidor y mantener consumo acotado de CPU/RAM/disco.

Lee primero, en este orden:
1. `README.md`
2. `docs/requirements/non-negotiables.md`
3. `docs/architecture/overview.md`
4. `docs/architecture/persistence-and-storage.md`
5. `docs/architecture/memory-model.md`
6. `docs/architecture/docker-and-resources.md`
7. `docs/architecture/ingestion-lifecycle.md`
8. Todos los ADR de `docs/decisions/`

## Reglas no negociables

- No cambies decisiones arquitectónicas por preferencia personal. Si encuentras un problema real, presenta evidencia, impacto, alternativas y una propuesta ADR antes de cambiarlo.
- Modular monolith primero. No microservices, Kubernetes, Neo4j ni servicios adicionales sin evidencia.
- PostgreSQL es la fuente canónica estructurada.
- Los originales autorizados se preservan en object storage persistente y content-addressed por SHA-256.
- Redis/BullMQ no es fuente de verdad. PostgreSQL transactional outbox permite recuperar trabajos pendientes.
- Embeddings, chunks, resúmenes e índices son proyecciones reconstruibles, nunca la única copia.
- Las siete capas son lógicas: Raw, Episodic, Project, Decision, Architectural, Semantic y Procedural.
- Cada memoria derivada debe mantener provenance hasta la fuente original.
- No cargar todo el conocimiento en RAM. Streaming, cursor pagination, límites de concurrencia, colas acotadas y batch processing.
- Todo el runtime debe funcionar dentro de Docker Compose. No exigir instalaciones de PostgreSQL, Redis, Node, Python ni modelos en el host.
- No afirmar que Docker elimina el consumo del host. Definir límites y medirlos.
- No montar el home del usuario ni escanear rutas arbitrarias. El indexado de proyectos requiere autorización explícita y montaje read-only por defecto.
- Secretos, tokens y claves privadas se excluyen o redactan por defecto antes de cualquier llamada a un LLM externo.
- No afirmar captura completa de un proveedor sin verificar interfaces reales y tests.
- REST versionado `/api/v1`; MCP es un adaptador sobre casos de uso compartidos.
- Licencia Apache-2.0.
- No implementar features fuera del milestone activo.

## Objetivo de esta primera ejecución

Completa **M0 — Foundation** y deja el repositorio en un estado que pueda arrancarse y validarse localmente.

### Entregables obligatorios

1. Inspecciona el repositorio y reporta brevemente qué existe antes de modificarlo.
2. Define una estructura pnpm monorepo mínima y funcional. No generes decenas de paquetes vacíos: crea únicamente los paquetes necesarios para M0 y documenta módulos futuros.
3. Configura TypeScript estricto, formatter, lint, unit tests y CI.
4. Implementa validación de configuración/env con errores claros y sin imprimir secretos.
5. Implementa migraciones versionadas de PostgreSQL y habilita/verifica pgvector.
6. Implementa un servicio mínimo Fastify `/health/live` y `/health/ready`, con readiness comprobando dependencias reales.
7. Implementa un worker mínimo con shutdown graceful y una comprobación de conectividad; todavía no implementar extracción LLM.
8. Mantén MCP y dashboard como stubs documentados si todavía no tienen una función útil. No inventes herramientas MCP que aparenten funcionar.
9. Añade Dockerfiles multi-stage, non-root cuando sea viable, health checks y builds reproducibles para los servicios implementados.
10. Ajusta Compose para que `docker compose up --build` arranque lo implementado. PostgreSQL y Redis deben permanecer internos. Los puertos de aplicación deben bindear a loopback por defecto.
11. Verifica persistencia real: escribe un registro de prueba, recrea contenedores sin borrar volúmenes y demuestra que el registro sobrevive.
12. Añade pruebas de integración para DB readiness, migraciones y persistencia.
13. Configura GitHub Actions para install, lint, typecheck, tests y build.
14. Actualiza README con comandos que realmente funcionen, limitaciones actuales y requisitos medidos o claramente etiquetados como estimados.
15. Añade ADR si necesitas modificar decisiones existentes. No edites un ADR aceptado para ocultar un cambio.

### Fuera de alcance de M0

No implementar todavía:
- extracción inteligente o LLM,
- embeddings,
- graph UI,
- dashboard completo,
- integraciones profundas con proveedores,
- sincronización distribuida,
- multi-region,
- Kubernetes,
- autonomous agents,
- billing o marketplace.

## Calidad y método

- Trabaja incrementalmente: primero plan corto, después cambios, luego validación.
- No simules comandos, tests, builds ni resultados. Ejecuta lo que afirmes.
- No ocultes fallos ni conviertas warnings en PASS.
- No dejes `TODO` en rutas críticas de M0.
- No agregues abstracciones genéricas sin un caso de uso actual.
- Usa transacciones donde corresponda y migraciones idempotentes.
- Maneja señales de terminación y cierra conexiones.
- Evita logs con payloads privados o secretos.
- Mantén dependencias actualizadas y justificadas, sin añadir paquetes redundantes.
- Si el entorno no permite ejecutar Docker, separa claramente validaciones ejecutadas de las no ejecutadas y deja instrucciones reproducibles.

## Criterios de aceptación

M0 solo está completo si:
- `pnpm install` funciona.
- lint, typecheck y tests pasan.
- los builds de servicios implementados pasan.
- `docker compose config` es válido.
- `docker compose up --build` arranca los servicios M0.
- health checks reportan estado correcto.
- PostgreSQL usa volumen persistente y pgvector está disponible.
- Redis usa volumen persistente, AOF y `noeviction`.
- los puertos internos no quedan publicados al exterior.
- los datos sobreviven a `docker compose down` seguido de `docker compose up` (sin `-v`).
- existe una prueba automatizada de persistencia/recovery.
- README y ADRs reflejan la implementación real.

## Entrega final

Al terminar, entrega:
1. Resumen de arquitectura implementada.
2. Lista de archivos creados/modificados.
3. Comandos exactos para ejecutar.
4. Resultados reales de lint, typecheck, tests, build y Docker.
5. Qué quedó fuera de alcance y por qué.
6. Riesgos, decisiones pendientes y siguiente milestone recomendado.

No declares M0 terminado si falta cualquier criterio obligatorio. Prioriza una base pequeña, correcta, persistente y verificable sobre cantidad de código.
