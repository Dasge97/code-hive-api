# CodeHive API

## 1. Proposito

CodeHive API es la capa de control que permite a sistemas externos, como
`n8n`, gestionar proyectos de desarrollo asistido por IA en este servidor.

El flujo principal del sistema es:

`Telegram -> n8n -> CodeHive API -> OpenCode -> filesystem`

Objetivo del MVP:

- exponer una API HTTP simple y determinista;
- permitir crear workspaces aislados;
- almacenar y actualizar especificaciones de proyecto;
- lanzar ejecuciones de OpenCode sobre un workspace;
- consultar el estado y el resultado resumido de cada ejecucion.

La API no es la interfaz final para la persona usuaria. Telegram es la
interfaz conversacional, `n8n` es el orquestador y CodeHive API es la puerta
de entrada segura al servidor.

## 2. Arquitectura conceptual

### 2.1 Telegram

Telegram actua como interfaz de conversacion con la persona usuaria.

Responsabilidades:

- recibir instrucciones y preguntas;
- mostrar el estado de los trabajos;
- presentar resultados de forma resumida.

### 2.2 n8n

`n8n` orquesta los flujos.

Responsabilidades:

- interpretar los mensajes recibidos por Telegram;
- decidir que endpoint llamar;
- pedir aclaraciones cuando haga falta;
- realizar polling sobre los jobs;
- devolver a Telegram el estado y el resultado.

`n8n` no debe contener logica critica de ejecucion del sistema. La validacion,
la seguridad y las reglas del dominio deben vivir en la API.

### 2.3 CodeHive API

La API es la capa de control del sistema.

Responsabilidades:

- autenticar peticiones;
- aplicar reglas de concurrencia;
- gestionar workspaces y especificaciones;
- crear y persistir jobs;
- lanzar OpenCode mediante un runner;
- exponer estado, metadatos y resultados resumidos.

### 2.4 OpenCode

OpenCode se ejecuta localmente en el servidor y trabaja directamente sobre el
filesystem del workspace.

Responsabilidades:

- interpretar la especificacion o la instruccion recibida;
- modificar el repositorio del workspace;
- actualizar el conocimiento interno del proyecto cuando corresponda.

## 3. Conceptos principales

### 3.1 Workspace

Un workspace representa un proyecto aislado.

Cada workspace tiene:

- un directorio propio;
- un repositorio local propio;
- su propia especificacion;
- sus sesiones de planificacion;
- su propio historial de jobs;
- sus propios logs.

No se contempla que varios workspaces compartan el mismo repositorio en el MVP.

Ruta base:

`/home/codehive/codehive/workspaces/projects/<workspace>`

Estructura esperada:

```text
projects/
  <workspace>/
    spec.md
    memory.md
    repo/
    tasks/
    logs/
    jobs/
    planning/
    meta.json
```

### 3.2 Job

Un job representa una ejecucion concreta asociada a un workspace.

Los jobs existen para desacoplar el estado del workspace de cada ejecucion.

Tipos de job del MVP:

- `add_task`
- `run_builder`

Estados de job:

- `queued`
- `running`
- `completed`
- `failed`
- `cancelled`

Aunque `cancelled` forma parte del modelo, el MVP no incluye un endpoint para
cancelar jobs.

### 3.3 Especificacion

La especificacion funcional del proyecto vive en `spec.md` dentro del
workspace.

Actualizar `spec.md` no lanza ejecuciones automaticamente.

La actualizacion de la especificacion y la ejecucion del builder son acciones
separadas.

### 3.4 Memoria

`memory.md` es un archivo interno orientado al agente.

No forma parte principal de la experiencia de usuario ni necesita una API
publica en el MVP.

### 3.5 Sesion de planificacion

Una sesion de planificacion representa una conversacion persistente entre la
persona usuaria y OpenCode actuando como `planner`.

Objetivo:

- descubrir requisitos;
- refinar decisiones del producto;
- mantener un borrador de `spec.md`;
- guardar el spec final solo cuando la planificacion se cierra.

Cada workspace solo puede tener una sesion de planificacion activa a la vez.

Estructura sugerida:

```text
planning/
  <session_id>.json
  <session_id>.draft.md
  <session_id>.log
```

## 4. Principios del sistema

- el filesystem es la fuente de verdad;
- la API debe ser simple, segura y extensible;
- solo puede haber una ejecucion activa por workspace;
- solo puede haber una sesion de planificacion activa por workspace;
- las operaciones que lanzan OpenCode son asincronas;
- `n8n` consulta el estado mediante polling;
- los resultados expuestos por API deben ser utiles para mostrarlos en
  Telegram sin necesidad de parsear logs completos.

## 5. Seguridad

Todas las peticiones, salvo que se decida lo contrario para `GET /health`,
deben requerir autenticacion.

Cabecera requerida:

`Authorization: Bearer <CODEHIVE_API_KEY>`

Requisitos de seguridad del MVP:

- API key obligatoria;
- allowlist de IPs autorizadas;
- rechazo con `401 Unauthorized` si la clave falta o es invalida;
- rechazo con `403 Forbidden` si la IP no esta autorizada;
- registro basico de auditoria para operaciones sensibles.

La API key se carga por variable de entorno.

## 6. Variables de entorno

Variables esperadas:

```text
PORT=3000
CODEHIVE_API_KEY=secretkey
CODEHIVE_ROOT=/home/codehive/codehive
WORKSPACES_DIR=/home/codehive/codehive/workspaces/projects
LOGS_DIR=/home/codehive/codehive/logs
ALLOWED_IPS=127.0.0.1,::1
JOB_TIMEOUT_MS=1800000
PLANNER_TIMEOUT_MS=900000
```

Notas:

- `JOB_TIMEOUT_MS` define un timeout fijo global para todos los jobs;
- `PLANNER_TIMEOUT_MS` define el timeout maximo de cada turno de planificacion;
- `ALLOWED_IPS` contiene una lista separada por comas.

## 7. Reglas de concurrencia

Solo puede existir un job activo por workspace.

Si un workspace ya esta ejecutando un job y se intenta lanzar otro, la API
debe responder:

`409 Conflict`

Respuesta sugerida:

```json
{
  "error": "workspace_busy",
  "message": "Ya hay un job en ejecucion para este workspace.",
  "job_id": "job_123"
}
```

No hay cola de ejecucion en el MVP.

## 8. Idempotencia

Los endpoints asincronos deben aceptar la cabecera `Idempotency-Key`.

Si llega una peticion repetida con la misma clave y el mismo payload logico,
la API debe devolver el mismo job ya creado en lugar de generar uno nuevo.

Aplica al menos a:

- `POST /workspace/:name/add`
- `POST /workspace/:name/run`

## 9. Logging y resultados

Cada job debe generar un log propio en disco.

Informacion minima a registrar:

- timestamp;
- workspace;
- tipo de job;
- stdout;
- stderr;
- estado;
- exit code;
- timeout si aplica.

Ruta sugerida del log:

`workspace/logs/<job_id>.log`

La API no necesita exponer el log completo en el MVP. Debe devolver un
resultado resumido apto para Telegram.

## 10. Modelo de datos

### 10.1 Workspace

Campos minimos:

```json
{
  "name": "mi-proyecto",
  "path": "/home/codehive/codehive/workspaces/projects/mi-proyecto",
  "created_at": "2026-03-14T10:00:00.000Z",
  "status": "idle",
  "current_job_id": null
}
```

Estados de workspace en el MVP:

- `idle`
- `running`

### 10.2 Job

Campos minimos:

```json
{
  "id": "job_123",
  "workspace": "mi-proyecto",
  "type": "add_task",
  "status": "queued",
  "instruction": "anade autenticacion por email",
  "created_at": "2026-03-14T10:05:00.000Z",
  "started_at": null,
  "finished_at": null,
  "exit_code": null,
  "result_summary": null,
  "log_path": "/home/codehive/codehive/workspaces/projects/mi-proyecto/logs/job_123.log",
  "idempotency_key": "abc-123"
}
```

### 10.3 Plan session

Campos minimos:

```json
{
  "id": "plan_job_123",
  "workspace": "mi-proyecto",
  "status": "active",
  "created_at": "2026-03-14T10:00:00.000Z",
  "updated_at": "2026-03-14T10:01:00.000Z",
  "draft_spec_path": "/home/codehive/codehive/workspaces/projects/mi-proyecto/planning/plan_job_123.draft.md",
  "log_path": "/home/codehive/codehive/workspaces/projects/mi-proyecto/planning/plan_job_123.log",
  "committed_spec_path": null,
  "committed_at": null,
  "last_response": null,
  "ready_to_finalize": false,
  "messages": []
}
```

## 11. Runner

Toda ejecucion de OpenCode debe pasar por un runner.

Responsabilidades del runner:

- lanzar el proceso de OpenCode;
- transmitir stdout y stderr al log del job;
- aplicar timeout global;
- actualizar el estado del job;
- actualizar el estado del workspace;
- impedir ejecuciones paralelas en el mismo workspace.

Ejemplos conceptuales:

- `opencode run spec.md`
- `opencode run <instruccion>`

La forma exacta del comando puede adaptarse a la CLI real disponible en el
servidor, pero la API debe aislar ese detalle en el runner.

## 12. Endpoints del MVP

### 12.1 Health

#### GET /health

Devuelve el estado basico del servicio.

Respuesta:

```json
{ "status": "ok" }
```

### 12.2 Listar workspaces

#### GET /workspaces

Devuelve todos los workspaces conocidos.

Respuesta sugerida:

```json
{
  "workspaces": [
    {
      "name": "proyecto-a",
      "status": "idle",
      "current_job_id": null
    }
  ]
}
```

### 12.3 Crear workspace

#### POST /workspace/create

Crea un workspace vacio con su estructura base y un repositorio local.

Request:

```json
{
  "name": "mi-proyecto"
}
```

Proceso:

1. crear directorio del workspace;
2. crear `spec.md` vacio o plantilla minima;
3. crear `memory.md` vacio o plantilla minima;
4. crear `repo/`, `tasks/`, `logs/` y `jobs/`;
5. inicializar repositorio git local dentro de `repo/`;
6. guardar metadatos del workspace.

Respuesta:

```json
{
  "status": "created",
  "workspace": "mi-proyecto"
}
```

### 12.4 Informacion de workspace

#### GET /workspace/:name

Devuelve los metadatos del workspace.

Respuesta:

```json
{
  "name": "mi-proyecto",
  "created_at": "2026-03-14T10:00:00.000Z",
  "status": "idle",
  "current_job_id": null
}
```

### 12.5 Obtener spec

#### GET /workspace/:name/spec

Devuelve el contenido actual de `spec.md`.

Respuesta:

```json
{
  "workspace": "mi-proyecto",
  "spec": "# Especificacion del proyecto"
}
```

### 12.6 Actualizar spec

#### POST /workspace/:name/spec

Actualiza `spec.md` de forma sincrona.

Request:

```json
{
  "spec": "# Nueva especificacion"
}
```

Respuesta:

```json
{
  "status": "updated",
  "workspace": "mi-proyecto"
}
```

### 12.7 Anadir tarea

#### POST /workspace/:name/add

Crea un job asincrono de tipo `add_task`.

Cabeceras:

- `Idempotency-Key: <valor>`

Request:

```json
{
  "instruction": "anade autenticacion por email"
}
```

Proceso:

1. validar que el workspace existe;
2. comprobar que no hay una sesion de planificacion activa;
3. comprobar que no hay otro job activo;
4. persistir el job;
5. guardar la instruccion en `tasks/`;
6. lanzar el runner;
7. devolver `job_id`.

Respuesta:

```json
{
  "status": "accepted",
  "job_id": "job_123",
  "workspace": "mi-proyecto",
  "job_type": "add_task"
}
```

### 12.8 Ejecutar builder

#### POST /workspace/:name/run

Crea un job asincrono de tipo `run_builder` usando `spec.md` como contexto
principal.

Si existe una sesion de planificacion activa, la API debe rechazar la peticion
con `409` hasta que la sesion se cierre o se cancele.

Cabeceras:

- `Idempotency-Key: <valor>`

Request:

```json
{}
```

Respuesta:

```json
{
  "status": "accepted",
  "job_id": "job_124",
  "workspace": "mi-proyecto",
  "job_type": "run_builder"
}
```

### 12.9 Listar jobs de un workspace

#### GET /workspace/:name/jobs

Devuelve el historial de jobs del workspace.

Respuesta sugerida:

```json
{
  "workspace": "mi-proyecto",
  "jobs": [
    {
      "id": "job_124",
      "type": "run_builder",
      "status": "completed",
      "created_at": "2026-03-14T10:10:00.000Z"
    }
  ]
}
```

### 12.10 Iniciar planificacion

#### POST /workspace/:name/plan/start

Inicia una sesion de planificacion conversacional con OpenCode actuando como
`planner`.

Si ya existe una sesion activa, puede devolverse la misma.

Respuesta:

```json
{
  "status": "active",
  "workspace": "mi-proyecto",
  "session_id": "plan_job_123",
  "draft_spec": "",
  "last_response": null,
  "ready_to_finalize": false
}
```

### 12.11 Obtener sesion activa de planificacion

#### GET /workspace/:name/plan/active

Devuelve la sesion de planificacion activa, si existe.

### 12.12 Enviar mensaje al planner

#### POST /workspace/:name/plan/message

Request:

```json
{
  "message": "Quiero una app web simple para notas personales"
}
```

Respuesta:

```json
{
  "session_id": "plan_job_123",
  "workspace": "mi-proyecto",
  "status": "active",
  "reply": "Perfecto. Para cerrar el spec me faltan tres decisiones...",
  "reply_mode": "choices",
  "choices": [
    { "id": "A", "label": "Cercano y familiar" },
    { "id": "B", "label": "Premium y moderno" },
    { "id": "C", "label": "Clinico y minimalista" }
  ],
  "expecting": "choice",
  "can_finish": false,
  "hint": "Responde con A, B o C.",
  "ready_to_finalize": false,
  "draft_spec": "# Especificacion..."
}
```

Reglas de UX recomendadas para `reply`:

- texto breve y preciso;
- pensado para lectura en movil;
- maximo 4 lineas cortas;
- idealmente menos de 350 caracteres;
- si faltan datos, preguntar solo lo imprescindible en ese turno;
- priorizar una sola pregunta por turno;
- preferir opciones cerradas `A)`, `B)`, `C)` antes que preguntas abiertas.

Campos estructurados recomendados para `n8n`:

- `reply_mode`: `text` o `choices`;
- `choices`: opciones listas para pintar en Telegram;
- `expecting`: `message`, `choice` o `command`;
- `can_finish`: indica si ya se puede cerrar con `/done`;
- `hint`: ayuda breve para guiar la siguiente respuesta.

### 12.13 Cerrar planificacion y guardar spec

#### POST /workspace/:name/plan/finish

Cierra la sesion de planificacion activa, genera el spec final y lo guarda en
`spec.md`.

Respuesta:

```json
{
  "session_id": "plan_job_123",
  "workspace": "mi-proyecto",
  "status": "completed",
  "reply": "He cerrado la planificacion y he guardado el spec final en spec.md.",
  "spec": "# Especificacion final...",
  "committed_at": "2026-03-14T10:05:00.000Z"
}
```

### 12.14 Cancelar planificacion

#### POST /workspace/:name/plan/cancel

Cancela la sesion de planificacion activa sin sobrescribir `spec.md`.

### 12.15 Consultar job

#### GET /jobs/:id

Devuelve el estado y los metadatos principales del job.

Respuesta:

```json
{
  "id": "job_124",
  "workspace": "mi-proyecto",
  "type": "run_builder",
  "status": "running",
  "created_at": "2026-03-14T10:10:00.000Z",
  "started_at": "2026-03-14T10:10:02.000Z",
  "finished_at": null
}
```

### 12.16 Resultado de job

#### GET /jobs/:id/result

Devuelve informacion util para que `n8n` la convierta en mensajes de Telegram.

Respuesta:

```json
{
  "id": "job_124",
  "workspace": "mi-proyecto",
  "type": "run_builder",
  "status": "completed",
  "created_at": "2026-03-14T10:10:00.000Z",
  "started_at": "2026-03-14T10:10:02.000Z",
  "finished_at": "2026-03-14T10:12:30.000Z",
  "exit_code": 0,
  "result_summary": "Se ha revisado la especificacion y se ha preparado la base del proyecto."
}
```

## 13. Errores esperados

Casos principales:

- `400 Bad Request` para payloads invalidos;
- `401 Unauthorized` para API key ausente o invalida;
- `403 Forbidden` para IP no autorizada;
- `404 Not Found` para workspace o job inexistente;
- `409 Conflict` para workspace ocupado o duplicados incompatibles;
- `500 Internal Server Error` para errores no controlados.

Formato sugerido:

```json
{
  "error": "workspace_not_found",
  "message": "El workspace solicitado no existe."
}
```

## 14. Flujo operativo esperado

### 14.1 Creacion de proyecto

1. la persona usuaria escribe por Telegram;
2. `n8n` pregunta si quiere pasar una especificacion ya hecha o crearla en modo plan;
3. `n8n` llama a `POST /workspace/create`;
4. si procede, `n8n` llama a `POST /workspace/:name/spec`.

### 14.2 Ejecucion de trabajo

1. `n8n` llama a `POST /workspace/:name/add` o `POST /workspace/:name/run`;
2. la API devuelve `accepted` y `job_id`;
3. `n8n` realiza polling con `GET /jobs/:id` o `GET /jobs/:id/result`;
4. Telegram muestra el avance o el resultado final.

## 15. Estructura interna sugerida del servidor

```text
server/
  src/
    app.js
    config/
      env.js
    middleware/
      auth.js
      ipAllowlist.js
      errorHandler.js
    routes/
      health.js
      workspaces.js
      jobs.js
    services/
      workspaceService.js
      specService.js
      jobService.js
      auditService.js
    runners/
      opencodeRunner.js
    utils/
      fs.js
      ids.js
  package.json
  server.js
```

## 16. Limites del MVP

Queda fuera del MVP:

- cancelacion de jobs;
- colas de ejecucion por workspace;
- WebSockets o streaming en tiempo real;
- workers distribuidos;
- dashboard web;
- integraciones Git remotas;
- exposicion publica de `memory.md`.

## 17. Futuras ampliaciones

Mejoras previstas:

- builders especializados segun el tipo de spec;
- streaming de eventos o razonamiento del agente;
- cola de jobs por workspace;
- reintentos controlados;
- panel de administracion;
- memoria de proyecto mas rica;
- integracion con proveedores Git externos si algun dia hace falta.
