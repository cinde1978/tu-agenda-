# Migración de Tu Agenda Lista / Estética Soham

## Objetivo
Sustituir Firestore como almacenamiento operativo por una API propia y PostgreSQL en un VPS, manteniendo la interfaz y las funciones actuales. Esta rama no modifica `main` ni el sitio publicado.

## Arquitectura objetivo
- Frontend: React/Vite existente, servido por HTTPS.
- Backend: Node.js + Express, API REST versionada (`/api/v1`).
- Datos: PostgreSQL; registros JSONB con claves de negocio/colección/ID y auditoría de cambios.
- Identidad: conservar el inicio de sesión actual de Firebase Authentication; el backend valida el ID token con Firebase Admin y aplica una lista explícita de correos autorizados.
- HTTPS: proxy inverso Caddy o Nginx con renovación automática de certificados.
- Operación: servicio supervisado, logs rotativos y health check.
- Respaldo: backup automático diario de PostgreSQL, copia fuera del VPS y prueba periódica de restauración. No depender únicamente de snapshots del proveedor.

## Datos y funciones que deben conservarse
- Negocio y configuración de dos sucursales.
- Clientes y fichas digitales.
- Servicios.
- Profesionales y permisos/alcance por sucursal.
- Turnos, observaciones, estados, duración, recurrencias y series.
- Historial de tratamientos.
- Movimientos de caja y pagos.
- Tarjetas de regalo.
- Recursos.
- Proyecciones profesionales actualmente usadas por la aplicación.

## Reglas de migración
1. No editar ni desplegar desde esta rama a producción.
2. No borrar ni modificar Firebase ni el respaldo original.
3. Importación idempotente: volver a ejecutar no duplica registros.
4. Mantener IDs existentes y registrar conteos por colección.
5. Validar relaciones antes de activar.
6. No cambiar el acceso de la secretaria hasta completar pruebas de escritura, edición, lectura simultánea y restauración.
7. No incluir datos reales de clientes ni secretos en Git.
8. Toda escritura debe quedar auditada; los conflictos entre equipos deben detectarse, no sobrescribirse silenciosamente.

## Implementación realizada en esta rama
- API Express inicial con autenticación Firebase Admin y allowlist por correo.
- Endpoints iniciales para listar, guardar y eliminar registros de colecciones autorizadas.
- Esquema PostgreSQL con claves compuestas, JSONB, revisión de registros y auditoría.
- Comando `npm run db:migrate` para inicializar el esquema.
- Variables de entorno de ejemplo sin credenciales reales.
- Se retiraron de esta rama dos archivos de respaldo que estaban dentro de `public` y se agregaron reglas a `.gitignore`.

## Pendiente antes de considerarlo utilizable
- Adaptar todo el frontend: hoy sigue leyendo y escribiendo directamente en Firestore.
- Completar sincronización entre dispositivos, eliminaciones auditables, concurrencia y reglas de permisos para profesionales.
- Inspeccionar el formato real del respaldo completo antes de escribir el importador. No asumir que el archivo local tiene el formato de ejemplo.
- Crear importador con vista previa, conteos por colección, preservación de IDs y modo de prueba.
- Ejecutar pruebas automatizadas y funcionales de todos los módulos.
- Desplegar en un entorno de prueba, restaurar backup y probar dos equipos.

## Pruebas obligatorias antes del cambio
- Login con las cuentas autorizadas de Soham en dos equipos.
- Crear/editar/eliminar cliente de prueba.
- Crear/editar/cancelar turno y validar disponibilidad.
- Turnos consecutivos y grilla de 15 minutos.
- Fichas e historial de tratamientos.
- Caja/pagos, tarjetas y recursos.
- Dos sucursales y permisos de profesionales.
- Recurrencias y observaciones.
- Recarga del navegador y reinicio del servidor sin pérdida.
- Restaurar un backup en una base vacía y comparar conteos.

## Condiciones del VPS antes de contratar
- Precio mensual final en ARS, impuestos incluidos y precio de renovación.
- Sin pago anticipado obligatorio ni permanencia.
- Confirmar Node.js, PostgreSQL, HTTPS y backups externos.
- Confirmar quién administra actualizaciones, firewall, monitoreo y recuperación.
- Confirmar límites de tráfico, CPU, RAM, almacenamiento y política ante excedentes.
- Obtener procedimiento y costo de restauración por escrito.

## Advertencia de seguridad pendiente
En la rama de trabajo se retiraron los archivos de respaldo detectados en `public`. La rama `main` y el sitio publicado no se modificaron; por lo tanto, esta limpieza no protege todavía la versión actualmente publicada. Hace falta una decisión separada para retirar esos archivos de producción y comprobar que no sigan accesibles por URL.

## Estado
- Rama aislada: `migracion-vps-backend`.
- Backend inicial y esquema creados, todavía no validados en un servidor real.
- Frontend, importador, pruebas y despliegue pendientes.
- No hay servidor contratado ni datos migrados.


## Importación controlada del respaldo

Se agregó `server/import-backup.mjs`. Lee un JSON local con secciones en forma de listas: `clients`, `services`, `staff`, `appointments`, `appointmentSeries`, `treatmentRecords`, `cashMovements`, `giftCards` y `resources`, más el objeto `business`. Conserva los IDs originales y nunca sobrescribe filas existentes.

- La ejecución normal es solo simulación y muestra cantidades.
- La escritura requiere agregar explícitamente `--apply`.
- La importación usa una transacción: si falla, revierte todo.
- El archivo de respaldo se lee desde una ruta local y no se incorpora al repositorio.
- Antes de ejecutar contra datos reales, validar el formato exacto y los recuentos del respaldo de Soham.

Comando: `npm run db:import-backup -- /ruta/al/respaldo.json`; para importar luego de revisar: `npm run db:import-backup -- /ruta/al/respaldo.json --apply`.

Estado: importador agregado; aún no ejecutado porque no hay PostgreSQL contratado/configurado y el archivo real no está en el entorno del servidor.


## Cliente de datos del frontend

Se agregó `src/services/agendaApi.ts` con:
- autenticación Bearer usando el token de Firebase Auth ya iniciado;
- lectura de colecciones autorizadas;
- carga paralela de una instantánea completa para preparar el estado React;
- guardado con revisión opcional para detectar modificaciones concurrentes;
- eliminación mediante API.

Este módulo todavía no reemplaza los listeners ni las escrituras de `AppContext`. No debe activarse en producción hasta completar la adaptación de todas las operaciones, las reglas de acceso por rol y la sincronización entre dispositivos.
