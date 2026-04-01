# Despliegue de CodeHive API

## Objetivo

Este servicio se despliega como una API interna para operar CodeHive desde la app web y desde el bot.

Su responsabilidad principal es ejecutar trabajo real sobre el servidor, no ofrecer una interfaz de usuario.

## Requisitos generales

- un contenedor para la API
- volumenes persistentes para estado y configuracion
- acceso a la configuracion de OpenCode
- acceso a la carpeta de trabajo de CodeHive
- proxy inverso si se quiere exponer publicamente

## Variables de entorno

1. Copia `.env.production.example` a `.env.production`.
2. Ajusta como minimo:
   - `CODEHIVE_API_KEY`
   - `ALLOWED_IPS`
   - `JOB_TIMEOUT_MS`
   - `PLANNER_TIMEOUT_MS`

Los valores reales del servidor no deben publicarse en el repositorio.

## Arranque

```bash
cp .env.production.example .env.production
docker compose -f docker-compose.production.yml up -d --build
```

## Recomendaciones de despliegue

- publicar el servicio detras de un proxy inverso
- no exponer la API directamente a internet sin control de acceso
- restringir acceso por IP cuando sea posible
- mantener fuera del repo los secretos, rutas internas y ficheros de estado

## Persistencia

La API necesita acceso a:

- el arbol de trabajo de CodeHive
- la configuracion de OpenCode
- el estado persistente de OpenCode

Las rutas exactas dependen de cada servidor y deben ir por variables de entorno o volumenes del despliegue, no en documentacion publica demasiado detallada.

## Comprobaciones utiles

```bash
docker compose -f docker-compose.production.yml ps
docker compose -f docker-compose.production.yml logs -f codehive-api
```

## Nota

Esta API forma parte del ecosistema CodeHive y debe documentarse junto con `codehive-app`.
