# Migración de Tu Agenda Lista / Estética Soham

## Objetivo
Sustituir Firestore como almacenamiento operativo por una API propia y PostgreSQL en un VPS administrado, manteniendo la interfaz y las funciones actuales. Esta rama no modifica `main` ni el sitio publicado.

## Arquitectura objetivo
- Frontend: React/Vite existente, compilado y servido desde el mismo VPS.
- Backend: Node.js + Express, API REST versionada (`/api/v1`).
- Datos: PostgreSQL con migraciones versionadas.
- Autenticación: Google OAuth 2.0 (cuentas autorizadas de Soham); el servidor valida sesiones/tokens y aplica permisos por usuario y negocio.
- HTTPS: proxy inverso Caddy o Nginx con renovación automática de certificados.
- Operación: servicio supervisado (systemd o Docker Compose), logs rotativos, health check.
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
- Proyecciones/permisos profesionales actualmente usados por la aplicación.

## Reglas de migración
1. No editar ni desplegar desde esta rama a producción.
2. No borrar ni modificar Firebase ni el respaldo original.
3. Importación idempotente: volver a ejecutar no duplica registros.
4. Mantener IDs existentes cuando sea posible y registrar conteos por colección.
5. Validar relaciones (cliente, profesional, servicio, sucursal) antes de activar.
6. No cambiar el acceso de la secretaria hasta completar pruebas de escritura, edición, lectura simultánea y restauración.
7. No incluir datos reales de clientes ni secretos en Git.

## Pruebas obligatorias antes del cambio
- Login con la cuenta Google de Soham en dos equipos.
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
- Precio mensual final en ARS, IVA/impuestos incluidos y precio de renovación.
- Sin pago anticipado obligatorio ni permanencia.
- Confirmar que el proveedor permite Node.js, PostgreSQL, HTTPS y backups externos.
- Confirmar quién administra actualizaciones, firewall, monitoreo y recuperación.
- Confirmar límites de tráfico, CPU, RAM, almacenamiento y política ante excedentes.
- Obtener procedimiento y costo de restauración de backups por escrito.

## Estado
- Rama aislada creada desde `main`: `migracion-vps-backend`.
- Arquitectura y controles definidos.
- Implementación del backend, adaptación del frontend, importador y pruebas pendientes.
- No hay servidor contratado ni migración de datos ejecutada.
