# Estado real y corte seguro de migración — 4 de diciembre de 2026

## Estado de producción
- La aplicación publicada sigue en Netlify y continúa usando Firebase/Firestore.
- No se cambió el dominio, la rama de producción, Firebase ni las reglas actuales.
- No se contrató ni se configuró un VPS.
- La API PostgreSQL todavía no tiene URL pública ni credenciales de producción.
- El respaldo JSON completo de Soham debe conservarse sin modificar; todavía no fue importado a PostgreSQL.

## Avances comprobados en la rama migracion-vps-backend
- API Node/Express y esquema PostgreSQL preparados.
- Carga inicial consistente con cursor de auditoría y sincronización incremental.
- Importador de respaldo con modo de simulación por defecto.
- Autenticación Firebase Admin y permisos separados para administración y profesionales.
- Cuenta profesional sin acceso a caja, tarjetas, servicios ni registros administrativos; solo proyecciones permitidas y fichas de tratamiento.
- Adaptador de datos de la agenda y bucle de sincronización inicial/incremental preparados.
- Constructores de lotes atómicos para completar turnos, eliminar clientes e historial, vender gift cards, crear/cancelar series y actualizar perfil.
- Pruebas automatizadas de sincronización, aislamiento profesional, lotes atómicos y límite de 400 operaciones.
- Última ejecución consultada: run 43, commit 916fb84256b69025ebc96e5b233001f396bd0eb2, conclusión success.

## Bloqueo principal: AppContext sigue íntegramente conectado a Firestore
Inventario de la rama al 4/12/2026:
- 11 listeners onSnapshot.
- 24 setDoc.
- 3 updateDoc.
- 7 deleteDoc.
- 8 getDocs.
- 2 getDocFromServer.
- 11 writeBatch.
- 33 callbacks/acciones de contexto, incluidas altas, modificaciones y bajas de turnos, series, clientes, fichas de tratamiento, servicios, profesionales, caja, gift cards, recursos, configuración, importación y restablecimiento.

Por lo tanto, no se debe activar la API ni reemplazar solo las lecturas: eso dividiría el estado entre Firestore y PostgreSQL y podría perder cambios o mostrar información distinta entre dispositivos.

## Secuencia obligatoria antes de habilitar
1. Refactorizar AppContext completo para que la carga y sincronización vengan del servidor, y cada acción persistente use la API.
2. Migrar todas las operaciones relacionadas a transacciones atómicas; conservar generación de IDs e idempotencia de altas.
3. Resolver el rol de profesionales para cada acción y colección, manteniendo las proyecciones sanitizadas.
4. Agregar pruebas de integración con PostgreSQL real, autenticación, dos sesiones/dispositivos, reintentos y concurrencia.
5. Verificar el formato exacto del respaldo real de Soham y ejecutar primero importación en simulación.
6. Contratar/configurar el servidor solo con aprobación explícita del costo; configurar TLS, proxy, reinicio automático, firewall, backups externos y prueba de restauración.
7. Importar datos, verificar recuentos por colección y comparar muestras antes de habilitar tráfico.
8. Desplegar primero una versión de prueba privada; probar todos los flujos de ambas sucursales con cuentas de administración y profesional.
9. Cambiar producción solo con prueba de aceptación y plan de reversión documentado.

## No hacer
- No desplegar esta rama en producción.
- No cambiar Firebase ni borrar datos.
- No habilitar VITE_AGENDA_API_ENABLED ni introducir un corte parcial.
- No importar el respaldo con --apply hasta revisar la simulación y la base vacía.
- No prometer a la secretaria que el servidor nuevo ya está operativo.
