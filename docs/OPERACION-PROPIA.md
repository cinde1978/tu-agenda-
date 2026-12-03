# Operación propia de Tu Agenda Lista

La infraestructura debe quedar bajo control de Iris/Estética Soham. El proveedor solo aporta una máquina virtual; no debe administrar la agenda ni ser intermediario obligatorio para restaurar datos.

## Servicios

- Node.js ejecuta `server/index.mjs`.
- PostgreSQL guarda todos los registros de la agenda en `agenda_records` y el historial de cambios en `agenda_audit`.
- Nginx (o un proxy equivalente administrado por la titular) termina HTTPS y reenvía `/api/v1` a `127.0.0.1:8080`.
- Firebase Authentication se conserva inicialmente solo para verificar el inicio de sesión. La base de datos de la agenda pasa a PostgreSQL cuando se complete y valide la integración de todas las pantallas.

## Variables privadas

Configurar en el servidor, nunca en Git:

- `DATABASE_URL`: conexión PostgreSQL.
- `FIREBASE_PROJECT_ID`: proyecto que verifica las sesiones.
- `FIREBASE_SERVICE_ACCOUNT_JSON` o credenciales de servicio administradas en el propio servidor.
- `BUSINESS_ID`: identificador fijo del negocio Soham.
- `SOHAM_ALLOWED_EMAILS`: lista de correos autorizados separados por coma.
- `PORT=8080`.
- `PGSSL`: dejar habilitado salvo que PostgreSQL sea local y se configure explícitamente `disable`.

## Preparar y verificar PostgreSQL

1. Crear una base de datos y un usuario exclusivo para la aplicación.
2. Ejecutar `npm run db:migrate`.
3. Iniciar la API con `npm run start:api` bajo un servicio supervisado (systemd).
4. Verificar `GET /api/v1/health` desde el propio servidor y desde HTTPS a través del proxy.

## Copias y restauración

- La ruta autenticada `GET /api/v1/backup` entrega JSON completo, sin caché, con configuración, clientes, servicios, profesionales, turnos, series, fichas, caja, gift cards, recursos y proyecciones profesionales.
- El respaldo debe descargarse periódicamente a un equipo/cuenta controlado por Soham. No depender exclusivamente de la copia del proveedor.
- `npm run db:import-backup -- /ruta/tu-agenda-lista-respaldo.json` hace una simulación y muestra cantidades sin escribir.
- Solo después de revisar el resultado se ejecuta con `--apply`. La importación no sobrescribe registros existentes.
- Mantener copias cifradas fuera del VPS y probar restauraciones en una base separada.

## Regla de puesta en producción

No cambiar la URL que usa la secretaria ni desactivar Firestore hasta completar la integración de lecturas, escrituras, eliminaciones, sincronización entre dispositivos, reglas de permisos y pruebas con una copia real. La rama `migracion-vps-backend` no publica cambios en la agenda actual.
