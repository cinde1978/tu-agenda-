# Preparación de despliegue VPS — Tu Agenda Lista

Estado: preparación técnica, **no habilitado para producción**.

## Decisión de infraestructura
- Proveedor candidato: DigitalOcean Droplet.
- Tamaño inicial considerado: 2 vCPU / 2 GB RAM (USD 18/mes publicado; validar precio al contratar).
- Copia automática de Droplet: cotización estimada aparte; no sustituye una copia lógica de PostgreSQL fuera del VPS.
- Esta configuración es un punto de partida económico, no alta disponibilidad. Una caída del Droplet interrumpe la API hasta recuperarlo.
- Antes de contratar: verificar precio final, impuestos, región disponible, política de backups, soporte y límites.

## Imagen de API
El Dockerfile instala dependencias de producción y ejecuta la API como usuario no privilegiado. El contenedor escucha en 0.0.0.0:8080 para que el proxy del host pueda conectarse. No publicar el puerto 8080 directamente a Internet: debe quedar detrás de un proxy HTTPS (por ejemplo, Caddy o Nginx) y firewall.

## Variables secretas requeridas
Configurar en el servidor, nunca en Git:
- DATABASE_URL
- FIREBASE_PROJECT_ID
- FIREBASE_SERVICE_ACCOUNT_JSON (o credenciales de servicio administradas de forma segura)
- BUSINESS_ID
- SOHAM_ALLOWED_EMAILS
- PGSSL (según TLS exigido por PostgreSQL)
- PORT=8080
- HOST=0.0.0.0

No guardar archivos .env, claves privadas, tokens ni contraseñas en el repositorio o en el chat.

## Requisitos antes de aceptar producción
1. PostgreSQL con acceso privado, usuario de aplicación con privilegios mínimos y conexiones TLS.
2. Proxy HTTPS, firewall restrictivo y reinicio automático del servicio.
3. Copias lógicas cifradas fuera del Droplet, con retención definida.
4. Prueba real de restauración en una base separada y comparación de recuentos.
5. Monitor externo de /api/v1/health y alertas.
6. Pruebas de integración de todos los flujos, dos sucursales, dos sesiones concurrentes y permisos de profesionales.
7. Revisión de límites de memoria/CPU y prueba de carga básica.
8. Procedimiento de reversión: conservar Firebase y el dominio actuales hasta aprobar todo lo anterior.

## Bloqueo funcional
La rama aún no completó la integración de AppContext: siguen existiendo lecturas y escrituras directas a Firestore. No conectar esta API a la agenda real ni cambiar producción hasta eliminar ese uso de forma completa y aprobar las pruebas. El respaldo JSON original de Soham debe permanecer intacto y la importación debe comenzar en modo simulación.
