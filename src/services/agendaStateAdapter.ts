import type {
  Business,
  Client,
  Service,
  StaffMember,
  Appointment,
  CashMovement,
  GiftCard,
  Resource,
  TreatmentRecord,
} from '../types';
import { normalizeStaffMember } from '../utils/staffSchedule';
import type { AgendaSyncState } from './agendaSync';

export type AgendaAppData = {
  business: Business;
  clients: Client[];
  services: Service[];
  staff: StaffMember[];
  appointments: Appointment[];
  cashMovements: CashMovement[];
  giftCards: GiftCard[];
  resources: Resource[];
  treatmentRecords: TreatmentRecord[];
};

/**
 * Converts the validated PostgreSQL sync state into the application's domain
 * types. Professional accounts receive only the pre-sanitized projection lists.
 * This function is intentionally pure so it can be tested before AppContext
 * switches its source of truth.
 */
export function agendaAppDataFromSyncState(
  state: AgendaSyncState,
  isProfessional: boolean,
): AgendaAppData {
  if (!state.business || typeof state.business.id !== 'string') {
    throw new Error('No se recibió la configuración del negocio desde el servidor.');
  }

  const asRecords = <T>(items: Record<string, unknown>[], collection: string): T[] =>
    items.map((item, index) => {
      if (!item || typeof item.id !== 'string' || !item.id) {
        throw new Error(`Registro sin identificador en ${collection} (posición ${index + 1}).`);
      }
      return item as T;
    });

  const staffSource = isProfessional ? state.professionalStaff : state.staff;
  const clients = asRecords<Client>(
    isProfessional ? state.professionalClients : state.clients,
    isProfessional ? 'professionalClients' : 'clients',
  );
  const staff = asRecords<StaffMember>(staffSource, isProfessional ? 'professionalStaff' : 'staff')
    .map(normalizeStaffMember);
  const appointments = asRecords<Appointment>(
    isProfessional ? state.professionalAppointments : state.appointments,
    isProfessional ? 'professionalAppointments' : 'appointments',
  );

  return {
    business: state.business as unknown as Business,
    clients,
    staff,
    appointments,
    services: isProfessional ? [] : asRecords<Service>(state.services, 'services'),
    cashMovements: isProfessional ? [] : asRecords<CashMovement>(state.cashMovements, 'cashMovements'),
    giftCards: isProfessional ? [] : asRecords<GiftCard>(state.giftCards, 'giftCards'),
    resources: isProfessional ? [] : asRecords<Resource>(state.resources, 'resources'),
    treatmentRecords: isProfessional ? [] : asRecords<TreatmentRecord>(state.treatmentRecords, 'treatmentRecords'),
  };
}
