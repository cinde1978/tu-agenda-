# Plan de integración completa de Tu Agenda Lista con la API propia

Rama de trabajo: `migracion-vps-backend`.

Este documento es la guía obligatoria para terminar la migración sin dividir los datos entre Firestore y PostgreSQL. **No activar la API ni cambiar la URL de producción hasta completar todos los pasos y pruebas.**

## Estado actual verificado

- La API PostgreSQL existe en `server/index.mjs` con snapshot, backup, cambios incrementales, escrituras individuales, borrados y lotes transaccionales.
- `src/services/agendaApi.ts` implementa el cliente HTTP autenticado con Firebase ID token.
- `src/services/agendaSync.ts` implementa la conversión del snapshot y la aplicación de cambios incrementales.
- `src/context/AppContext.tsx` continúa leyendo y escribiendo Firestore directamente. La migración funcional de la aplicación **no está hecha**.
- El servidor y PostgreSQL todavía no están desplegados/configurados.
- El respaldo de Soham debe validarse contra el formato real antes de importar. No ejecutar importación real sin revisar el dry-run y comparar cantidades.

## Inventario completo de datos que debe conservarse

| Datos | Colección API | Uso que debe seguir funcionando |
|---|---|---|
| Configuración privada del negocio | `businesses` | Sucursales, horarios, cobros, apariencia, permisos y configuración |
| Perfil público sanitizado | `publicInfo` | Perfil sin secretos para profesionales |
| Clientes | `clients` | Alta, edición, eliminación y estadísticas |
| Tratamientos/servicios | `services` | Alta, edición, baja y selección en turnos |
| Profesionales | `staff` | Horarios, disponibilidad, sucursal y proyección profesional |
| Turnos | `appointments` | Agenda, estados, notas, cobros y cancelaciones |
| Repeticiones | `appointmentSeries` | Creación, extensión y cancelación de series semanales |
| Historial de tratamientos | `treatmentRecords` | Alta y lectura de fichas profesionales |
| Caja | `cashMovements` | Ingresos, gastos, señas y saldos |
| Gift cards | `giftCards` | Emisión, canje, vencimiento y baja |
| Cabinas/equipos | `resources` | Disponibilidad y conflictos de recursos |
| Proyecciones profesionales | `professionalClients`, `professionalStaff`, `professionalAppointments` | Acceso profesional limitado y sanitizado |

## Orden de implementación obligatorio

1. **Crear una única capa de repositorio** para snapshot, cambios, escrituras, borrados y lotes. Mantener Firebase Authentication solo para identificar a la persona y obtener el token.
2. **Reemplazar la carga de datos** en `AppContext.tsx` por `loadAgendaSnapshot()`. Guardar el cursor devuelto y luego consultar `getAgendaChanges(cursor)` periódicamente. No mezclar listeners Firestore con el snapshot PostgreSQL.
3. **Migrar todas las escrituras** a la API. Ningún método debe actualizar la interfaz ni confirmar éxito antes de que la API confirme la transacción.
4. **Mantener operaciones relacionadas atómicas**:
   - Completar turno + movimiento de caja + estadísticas del cliente.
   - Crear repetición + serie + todas sus ocurrencias.
   - Cancelar serie + ocurrencias futuras.
   - Eliminar cliente + historial de tratamientos seleccionado.
   - Emitir gift card + movimiento de caja cuando corresponda.
   - Canjear gift card sin permitir doble canje concurrente.
   - Importar configuración + servicios + profesionales.
5. **Trasladar proyecciones profesionales** al mismo repositorio y generar los documentos sanitizados sin escribir en Firestore.
6. **Corregir idempotencia y concurrencia**: conservar IDs de reintento, controlar revisiones cuando corresponda y resolver conflictos de edición entre dispositivos.
7. **Asegurar estados de error y carga**: mostrar claramente si no hay conexión, impedir falsos mensajes de guardado exitoso y no borrar el estado visible ante un fallo.
8. **Eliminar dependencias de datos Firestore** del flujo de agenda solo después de probar que no queda ninguna lectura/escritura activa. Firebase Auth puede permanecer.

## Hallazgos concretos del código actual que no se deben trasladar tal cual

- `markAppointmentCompleted` persiste turno, caja y estadísticas del cliente en operaciones separadas. Debe convertirse en un único `runAgendaBatch`.
- `createGiftCard` guarda primero la tarjeta y luego crea el movimiento de caja. Debe ser una transacción única.
- `redeemGiftCard` actualiza la interfaz antes de confirmar el guardado y no protege contra dos canjes simultáneos. Debe validar y guardar de forma atómica.
- `createStaff`, `updateStaff`, `deleteStaff`, `deleteCashMovement`, y varios métodos de recursos/tarjetas actualizan el estado local antes de confirmar o capturan el error sin volver a lanzarlo. No se debe conservar ese comportamiento.
- La sincronización de proyecciones profesionales actualmente consulta y escribe Firestore mediante `getDocs`, `writeBatch` y `setDoc`; también debe migrarse.
- La recuperación local y la inicialización de negocio actuales escriben Firestore. Deben quedar desactivadas en el modo PostgreSQL y reemplazarse por una importación controlada, nunca automática.
- La expansión diaria de series semanales consulta y modifica Firestore. Debe ejecutarse contra el repositorio nuevo, preservando validaciones de disponibilidad.

## Pruebas de aceptación antes de habilitar a la secretaria

- Carga inicial completa en dos dispositivos con la misma cuenta autorizada.
- Crear, editar y borrar cliente; verificar sincronización en el segundo dispositivo.
- Crear turno, moverlo, cambiar estado, cancelar y mostrar observaciones.
- Crear serie semanal, extenderla y cancelar desde una fecha.
- Completar turno con saldo: comprobar una sola vez turno, caja y estadísticas.
- Crear, canjear y vencer gift card; comprobar que no se canjee dos veces.
- Crear/editar/borrar profesional, servicio, cabina y movimiento de caja.
- Crear y leer ficha de tratamiento desde la cuenta profesional sin exponer información privada.
- Simular pérdida de conexión y confirmar que no se informe un guardado que no ocurrió.
- Exportar respaldo desde la API, restaurarlo en una base de prueba y comparar cantidades e IDs.
- Verificar sucursal 1 (Soham Montevideo) y sucursal 2 (Soham Rioja).
- Confirmar que los respaldos automáticos y externos funcionan y ensayar restauración.

## Regla de puesta en marcha

La producción actual permanece intacta mientras se desarrolla. El cambio de origen de datos se hace en una sola activación coordinada, con respaldo previo, importación validada, pruebas completas y plan de vuelta atrás. No habilitar la agenda nueva a la secretaria hasta superar todas las pruebas.


## Hallazgos adicionales de la revisión de AppContext (04-12-2026)

- **Conflictos simultáneos de agenda:** la disponibilidad de profesionales y recursos se comprueba en el cliente con el estado descargado. Dos dispositivos podrían validar el mismo horario antes de que cualquiera guarde. La API debe volver a comprobar dentro de la transacción los cruces de horario del profesional y de la cabina/recurso, excluyendo el propio turno cuando se edita. La validación exclusivamente visual no alcanza.
- **Cancelación de series:** el flujo actual obtiene todos los turnos desde Firestore y divide la cancelación en varios lotes de hasta 400. En PostgreSQL debe obtener los turnos de la serie y cancelar serie + ocurrencias futuras en una sola transacción, sin depender de una lista desactualizada del navegador.
- **Idempotencia:** conservar los IDs de operaciones reintentables no basta si el servidor acepta repetir una venta/cobro con un ID nuevo. Los flujos de cobro y emisión deben llevar una clave idempotente estable y el servidor debe impedir que un reintento registre dos movimientos.
- **Gift cards:** el canje debe validar en la transacción que el estado siga siendo activa y que la sucursal coincida; la revisión evita que dos dispositivos confirmen dos cambios concurrentes, pero el servidor también debe validar el código y la regla de uso.
- **Límites de lote:** los constructores cliente limitan series y eliminaciones a 399 registros más la operación principal. El servidor debe rechazar lotes excesivos antes de comenzar y no dividir silenciosamente una operación que se prometió atómica.
- **Carga y recuperación:** no activar el nuevo origen mientras sigan funcionando `recoverLocalRecords`, `syncProfessionalProjection` o `syncRecurringAppointments` sobre Firestore. La inicialización y restauración deben ser procesos explícitos, auditables y separados del inicio normal de sesión.

Estos puntos se agregan a los criterios obligatorios de integración y aceptación; no habilitan por sí solos el cambio de servidor.
