# CodeHive API

CodeHive API es la pieza que ejecuta el trabajo operativo del sistema: gestiona workspaces, crea jobs, lanza runners y coordina la ejecucion de tareas en el servidor.

No funciona sola. Esta API esta pensada para trabajar junto a **CodeHive App** (repositorio complementario: `code-hive-app`), que aporta la interfaz web, el acceso autenticado y la integracion con Telegram.

## Como encaja en el sistema

- `codehive-app`: interfaz y orquestacion
- `codehive-api`: ejecucion de tareas y control del servidor
- `opencode`: motor de ejecucion de tareas
- `traefik`: exposicion publica si se publica la API

Si vas a publicar este proyecto, publica tambien la app y explica la relacion entre ambas.

## Que hace

- expone endpoints internos para workspaces y jobs
- aplica autenticacion por clave
- restringe acceso por IP permitida
- lanza runners de trabajo y planificacion
- registra auditoria y estado de sesiones
- sirve como capa de ejecucion para la app y el bot

## Stack

- Node.js
- Express
- runners propios para jobs y planificacion
- Docker Compose para despliegue

## Variables de entorno

Copia `.env.production.example` a `.env.production` y completa los valores reales.

Variables importantes:

- `CODEHIVE_API_KEY`
- `ALLOWED_IPS`
- `JOB_TIMEOUT_MS`
- `PLANNER_TIMEOUT_MS`
- `HOST_CODEHIVE_ROOT`
- `HOST_OPENCODE_CONFIG`
- `HOST_OPENCODE_STATE`

No subas nunca `.env.production` al repositorio.

## Arranque

```bash
cp .env.production.example .env.production
docker compose -f docker-compose.production.yml up -d --build
```

## Relacion con CodeHive App

La API no esta pensada como producto independiente.

- la app llama a la API para operar el sistema
- la API ejecuta el trabajo real
- el bot depende de la app, y la app depende de la API

Si la API cae, los despliegues, jobs y automatizaciones dejan de funcionar aunque la app siga visible.

## Publicacion en GitHub

Antes de subir esta carpeta a GitHub hay que revisar:

- `.env.production`
- claves internas
- listas de IPs privadas
- rutas del host que no deban publicarse tal cual
- documentacion operativa con detalles sensibles del servidor

## Documentacion adicional

- `DEPLOYMENT.md`: guia de despliegue y operacion
- `spec.md`: alcance tecnico y funcional de la API

## Licencia

Pendiente de definir.
