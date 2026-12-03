# Evaluación técnica de migración — Tu Agenda Lista / Soham

Estado: diseño y evaluación. No contiene credenciales ni datos de clientes.
Rama: migracion-cloudflare-evaluacion.
Producción: sin cambios. No migrar ni escribir en Firebase durante esta fase.

## Objetivo y condiciones de aceptación

Sustituir Firestore como almacenamiento operativo por Cloudflare D1 + Worker API, conservando el inicio de sesión Google/Firebase Auth mientras se valida una transición segura. Deben mantenerse:
- Los dos accesos administrativos autorizados y el acceso profesional de solo lectura/escritura limitada.
- Las dos sucursales y sus filtros.
- Clientes, servicios, profesionales, turnos, historial de tratamientos, caja, gift cards, recursos, configuración y series recurrentes.
- IDs existentes, relaciones y datos históricos.
- Sincronización entre dos equipos y actualización visible de cambios ajenos.
- Exportación/restauración completa y probada antes de cambiar el acceso de producción.

No se autoriza cambiar la URL publicada, Firebase, Netlify ni los datos reales durante esta etapa.

## Hallazgos del código actual

1. La autenticación cliente usa Firebase Auth con Google Popup. La aplicación deriva un businessId compartido para las cuentas administrativas y profesionales.
2. Firestore no es solo una capa de almacenamiento: AppContext.tsx usa listeners onSnapshot para negocio y subcolecciones, y usa setDoc, updateDoc, deleteDoc, writeBatch y getDocs en las acciones.
3. Colecciones administrativas detectadas: clients, services, staff, appointments, cashMovements, giftCards, resources, treatmentRecords y appointmentSeries.
4. Proyecciones profesionales: publicInfo/profile, professionalClients, professionalStaff y professionalAppointments. El perfil público elimina datos de pago; no debe exponerse el documento privado del negocio.
5. La generación de turnos semanales lee appointmentSeries, appointments y staff, genera turnos futuros y actualiza generatedThrough.
6. La sincronización de proyecciones actual hace lecturas completas de colecciones fuente y destino desde varios snapshots. Es un candidato claro a optimización, pero no debe alterarse a ciegas antes de pruebas de equivalencia.
7. El exportador visible actual exporta turnos a CSV y configuración; no constituye un respaldo completo de todas las colecciones.

## Arquitectura candidata a validar

- Frontend: conservar React/Vite y el hosting actual hasta que la nueva versión esté probada.
- Identidad: mantener temporalmente Firebase Auth/Google para evitar pedir a las usuarias crear cuentas nuevas. El frontend enviaría un Firebase ID token por HTTPS al Worker.
- API: el Worker valida criptográficamente el ID token (RS256, kid, firma, aud, iss, sub, exp, iat, auth_time), verifica el UID/email contra una lista de identidades permitidas y aplica autorización por rol en el servidor. Nunca confiar en un role enviado por el navegador.
- Datos: D1 con una tabla de documentos por negocio/colección/ID y columnas auxiliares indexadas para consultas frecuentes. Conservar el JSON de cada documento y su ID original para minimizar transformaciones. Evaluar límites de tamaño por fila y validar documentos reales antes de decidir el esquema definitivo.
- Actualizaciones simultáneas: evaluar Durable Objects/WebSocket para notificar cambios; D1 guarda el dato y la notificación solo invalida/actualiza la vista. Si el costo o la complejidad no cierran, comparar polling condicional de baja frecuencia con medición real.
- Operaciones: endpoints explícitos para lectura, escritura, borrado y operaciones atómicas; validar el negocio, colección, ID, rol y payload en cada endpoint. No exponer D1 al cliente.
- Seguridad: secretos solo en variables/secretos del Worker; nunca en Vite, archivos públicos, GitHub o JSON descargable público.

## Costos y control de riesgo

La tarifa publicada de Workers Paid parte de USD 5/mes. D1 incluye cuotas mensuales en el plan pago y cobra excedentes por filas leídas/escritas y almacenamiento. Esto no permite prometer un total fijo sin medir el patrón real de la agenda.
Cloudflare documenta un control de gasto de Workers que puede rechazar nuevas invocaciones al alcanzar el umbral configurado, pero ese control cuenta cargos de solicitudes y CPU después de las cuotas incluidas, excluye la suscripción y no cubre cargos separados de Durable Objects ni de otros productos. D1 tiene sus propias cuotas y cargos por excedentes. Por lo tanto, ese control NO es un tope total garantizado para toda la arquitectura.
Antes de contratar o habilitar facturación, se debe confirmar en el panel qué controles de gasto existen para cada producto y qué cargos quedan fuera. Un bloqueo puede interrumpir guardados; no debe confundirse con una garantía de continuidad ni de costo máximo.
No habilitar servicios pagos ni registrar medio de pago sin revisar el umbral y la pantalla final de facturación. Si no existe un límite total verificable que proteja a Iris de cargos inesperados, esta alternativa no pasa el criterio económico y no se migra.

## Plan por fases — no saltar etapas

### Fase A — inventario y respaldo
- Enumerar todas las colecciones y documentos existentes, incluidas appointmentSeries y las proyecciones profesionales.
- Preparar exportación privada, autenticada y paginada; validar conteos, IDs y tamaño.
- Incluir metadatos de exportación y checksum. Excluir o enmascarar credenciales de Mercado Pago; documentar cómo reingresarlas de forma segura.
- Verificar el archivo respaldo-completo-soham de la usuaria por estructura, fecha, colecciones y conteos antes de tratarlo como respaldo completo.
- No borrar ni modificar datos fuente.

### Fase B — prototipo aislado
- Crear Worker y D1 de prueba, sin datos personales reales.
- Implementar autenticación/roles y operaciones CRUD necesarias.
- Probar simultaneidad, reintentos idempotentes, conflictos, borrados, series semanales y proyecciones.
- Añadir tests automáticos de autorización: cuenta administrativa, profesional y cuenta no autorizada.
- Medir lecturas/escrituras D1, invocaciones Worker, notificaciones y almacenamiento.

### Fase C — validación de restauración
- Importar únicamente datos ficticios de prueba.
- Exportar de nuevo y comparar conteos, IDs y JSON normalizado.
- Probar restauración completa en una base vacía.
- Probar que un profesional nunca pueda leer caja, tokens de pago, configuración privada ni colecciones administrativas.

### Fase D — decisión económica y piloto
- Calcular costo estimado con mediciones y márgenes, en USD y ARS con tipo de cambio/tarjeta indicado en ese momento.
- Confirmar que el gasto configurado puede bloquear consumo adicional y entender qué funciones dejarían de operar al alcanzar el límite.
- Si el costo no entra en el presupuesto acordado, no migrar.

### Fase E — migración controlada (requiere aprobación explícita)
- Congelar escrituras durante la ventana acordada.
- Generar y verificar un respaldo final de Firebase.
- Importar a D1, comparar conteos y muestras, ejecutar pruebas de aceptación.
- Mantener Firebase intacto y disponible como reversión durante el período de observación.
- Cambiar la URL solo después de aceptación de Iris y la secretaria. Nunca borrar Firebase como parte del primer cambio.

## Criterios de no-go

No migrar si falta una colección, no se puede verificar el respaldo, no se preservan los IDs, falla la autorización profesional, no se puede restaurar, no hay sincronización simultánea fiable, o no se puede establecer un control de gasto entendible.