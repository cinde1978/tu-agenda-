import React, { createContext, useContext, useEffect, useState, useMemo, useCallback } from 'react';
import { User, onAuthStateChanged } from 'firebase/auth';
import {
  collection,
  query,
  where,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  onSnapshot,
  getDocs,
  getDocsFromServer,
  getDocFromServer,
  writeBatch
} from 'firebase/firestore';
import {
  auth,
  db,
  signInWithGoogle,
  logOut,
  testConnection,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import {
  Business,
  Client,
  Service,
  StaffMember,
  Appointment,
  AppointmentSeries,
  CashMovement,
  BusinessConfigExport,
  BranchId,
  StaffBranchScope,
  Branch,
  BRANCHES,
  Resource,
  GiftCard,
  TreatmentRecord,
} from '../types';
import {
  getDefaultBusiness,
  getDefaultBranchSettings,
  getTodayDateString,
} from '../utils/initialData';
import {
  normalizeStaffMember,
  checkStaffAvailability,
  timeToMinutes,
} from '../utils/staffSchedule';

const LOCAL_STORAGE_KEY = 'tu_agenda_lista_data_v4_clean';
const LEGACY_LOCAL_STORAGE_KEYS = ['tu_agenda_lista_data_v3', 'tu_agenda_lista_data_v2'];
const LOCAL_BACKUP_KEY = 'tu_agenda_backup_pre_clean_v1';
const CLEAN_START_VERSION = '2026-10-31';
const ADMIN_EMAILS = ['lineadesconocida317@gmail.com', 'rosariosoham@gmail.com'];
const PROFESSIONAL_EMAIL = 'soham.profesionales@gmail.com';
function requireCloudSession(user: User | null, businessId: string | null | undefined): asserts user is User {
  if (!user || !businessId) {
    throw new Error('La sesión de la agenda no está conectada. Iniciá sesión nuevamente antes de guardar cambios. No se guardó ningún dato.');
  }
}

function withCloudWriteTimeout<T>(operation: Promise<T>, label: string, timeoutMs = 15000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`La conexión con Firebase tardó demasiado al guardar ${label}. No cierres la ficha: el dato puede seguir procesándose. Volvé a intentar; se conservará el mismo registro.`));
    }, timeoutMs);
    operation.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); }
    );
  });
}

function addDaysToDateString(dateString: string, days: number): string {
  const [year, month, day] = dateString.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

function createRecordId(prefix: string): string {
  const unique = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '')
    : `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  return `${prefix}_${unique}`;
}


function toPublicBusinessInfo(business: Business): Business {
  const safeBranchSettings: Business['branchSettings'] = {};
  (['sucursal_1', 'sucursal_2'] as BranchId[]).forEach((branchId) => {
    const config = business.branchSettings?.[branchId];
    if (!config) return;
    safeBranchSettings[branchId] = {
      name: config.name,
      address: config.address,
      phone: config.phone,
      whatsapp: config.whatsapp,
      cbuAlias: '',
      mercadoPagoAlias: '',
      mercadoPagoCvu: '',
      mercadoPagoAccessToken: '',
      enabledPaymentMethods: [],
    };
  });

  const removeUndefined = (value: any): any => {
    if (Array.isArray(value)) return value.map(removeUndefined);
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value)
          .filter(([, item]) => item !== undefined)
          .map(([key, item]) => [key, removeUndefined(item)])
      );
    }
    return value;
  };

  const publicInfo = {
    id: business.id,
    ownerId: business.ownerId,
    name: business.name || 'Tu Agenda Lista',
    category: business.category,
    phone: business.phone,
    address: business.address,
    currency: business.currency,
    phoneCountryPrefix: business.phoneCountryPrefix,
    branchSettings: safeBranchSettings,
    defaultSlotMinutes: business.defaultSlotMinutes,
    openingHour: business.openingHour,
    closingHour: business.closingHour,
    themeColor: business.themeColor,
    themeName: business.themeName,
    developerName: business.developerName,
    tagline: business.tagline,
    createdAt: business.createdAt,
    updatedAt: business.updatedAt,
    professionalProjectionReady: true,
  };

  return removeUndefined(publicInfo) as Business;
}

const projectionSyncQueues = new Map<string, Promise<void>>();

function projectProfessionalClient(id: string, businessId: string, raw: Record<string, any>) {
  return {
    id, businessId,
    name: String(raw.name || ''),
    notes: String(raw.notes || ''),
    totalVisits: Number(raw.totalVisits || 0),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
  };
}

function projectProfessionalAppointment(id: string, businessId: string, raw: Record<string, any>) {
  return {
    id, businessId,
    clientId: String(raw.clientId || ''),
    clientName: String(raw.clientName || ''),
    staffId: String(raw.staffId || ''),
    staffName: String(raw.staffName || ''),
    serviceId: String(raw.serviceId || ''),
    serviceName: String(raw.serviceName || ''),
    branchId: raw.branchId === 'sucursal_2' ? 'sucursal_2' : 'sucursal_1',
    date: String(raw.date || ''),
    time: String(raw.time || ''),
    durationMinutes: Number(raw.durationMinutes || 30),
    color: String(raw.color || ''),
    status: raw.status || 'pendiente',
    notes: String(raw.notes || ''),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
    ...(raw.recurrenceSeriesId ? { recurrenceSeriesId: String(raw.recurrenceSeriesId) } : {}),
    ...(raw.recurrenceType === 'weekly' ? { recurrenceType: 'weekly' as const } : {}),
  };
}

function projectProfessionalStaff(id: string, businessId: string, raw: Record<string, any>) {
  return {
    id, businessId,
    name: String(raw.name || ''),
    role: String(raw.role || ''),
    color: String(raw.color || ''),
    branchId: raw.branchId || 'ambas',
    workingDays: Array.isArray(raw.workingDays) ? raw.workingDays : [],
    workingHoursStart: String(raw.workingHoursStart || ''),
    workingHoursEnd: String(raw.workingHoursEnd || ''),
    ...(Array.isArray(raw.daySchedules) ? { daySchedules: raw.daySchedules } : {}),
    blockedDates: Array.isArray(raw.blockedDates) ? raw.blockedDates : [],
    active: raw.active !== false,
    createdAt: String(raw.createdAt || ''),
  };
}

async function syncProfessionalProjection(
  businessId: string,
  sourceName: 'clients' | 'staff' | 'appointments',
  targetName: 'professionalClients' | 'professionalStaff' | 'professionalAppointments',
  projector: (id: string, businessId: string, raw: Record<string, any>) => Record<string, any>,
) {
  const key = `${businessId}/${targetName}`;
  const previous = projectionSyncQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    const source = await getDocs(collection(db, `businesses/${businessId}/${sourceName}`));
    const target = await getDocs(collection(db, `businesses/${businessId}/${targetName}`));
    const sourceIds = new Set(source.docs.map((item) => item.id));
    const targetById = new Map(target.docs.map((item) => [item.id, item.data()]));
    const operations: Array<{ id: string; data?: Record<string, any> }> = [];
    source.docs.forEach((item) => {
      const projected = projector(item.id, businessId, item.data());
      const existing = targetById.get(item.id);
      if (!existing || JSON.stringify(existing) !== JSON.stringify(projected)) {
        operations.push({ id: item.id, data: projected });
      }
    });
    target.docs.forEach((item) => {
      if (!sourceIds.has(item.id)) operations.push({ id: item.id });
    });
    for (let offset = 0; offset < operations.length; offset += 400) {
      const batch = writeBatch(db);
      operations.slice(offset, offset + 400).forEach((operation) => {
        const targetRef = doc(db, `businesses/${businessId}/${targetName}`, operation.id);
        if (operation.data) batch.set(targetRef, operation.data);
        else batch.delete(targetRef);
      });
      await batch.commit();
    }
  });
  projectionSyncQueues.set(key, next);
  try {
    await next;
  } finally {
    if (projectionSyncQueues.get(key) === next) projectionSyncQueues.delete(key);
  }
}


type ProfessionalProjectionChange = {
  type: 'added' | 'modified' | 'removed';
  doc: { id: string; data: () => Record<string, any> };
};

async function syncProfessionalProjectionChanges(
  businessId: string,
  targetName: 'professionalClients' | 'professionalStaff' | 'professionalAppointments',
  changes: ProfessionalProjectionChange[],
  projector: (id: string, businessId: string, raw: Record<string, any>) => Record<string, any>,
) {
  const key = `${businessId}/${targetName}`;
  const previous = projectionSyncQueues.get(key) || Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    for (let offset = 0; offset < changes.length; offset += 400) {
      const batch = writeBatch(db);
      changes.slice(offset, offset + 400).forEach((change) => {
        const targetRef = doc(db, `businesses/${businessId}/${targetName}`, change.doc.id);
        if (change.type === 'removed') batch.delete(targetRef);
        else batch.set(targetRef, projector(change.doc.id, businessId, change.doc.data()));
      });
      await batch.commit();
    }
  });
  projectionSyncQueues.set(key, next);
  try {
    await next;
  } finally {
    if (projectionSyncQueues.get(key) === next) projectionSyncQueues.delete(key);
  }
}

function sanitizeBusinessConfig(biz: Business): Business {
  const sanitized: Business = { ...biz };
  if (!sanitized.developerName || sanitized.developerName === '[Tu Nombre]') {
    sanitized.developerName = 'Iris Quiroz';
  }
  if (
    !sanitized.name ||
    sanitized.name === 'TU AGENDA LISTA' ||
    sanitized.name === 'Tu Agenda Lista Pro' ||
    sanitized.name === '[Tu Nombre o Marca]'
  ) {
    sanitized.name = 'Tu Agenda Lista';
  }
  if (
    !sanitized.tagline ||
    sanitized.tagline === 'Gestión Profesional de Turnos' ||
    sanitized.tagline === 'Desarrollado por [Tu Nombre]'
  ) {
    sanitized.tagline = 'Desarrollado por Iris Quiroz';
  }
  function isFictitiousOrSample(val?: string | null): boolean {
    if (!val) return false;
    const v = val.toLowerCase().trim();
    return (
      v === 'agenda.turnos.mp' ||
      v === '0000003100085492109482' ||
      v === 'app_usr-78219401284-102914-tuagenda-prod' ||
      v.includes('ejemplo') ||
      v.includes('ficticio') ||
      v.includes('sample') ||
      v === '+54 9 11 4567-8901' ||
      v === '1145678901' ||
      v === '1234567890' ||
      v === 'test'
    );
  }

  if (isFictitiousOrSample(sanitized.phone)) sanitized.phone = '';
  if (isFictitiousOrSample(sanitized.cbuAlias)) sanitized.cbuAlias = '';
  if (isFictitiousOrSample(sanitized.mercadoPagoAlias)) sanitized.mercadoPagoAlias = '';
  if (isFictitiousOrSample(sanitized.mercadoPagoCvu)) sanitized.mercadoPagoCvu = '';
  if (isFictitiousOrSample(sanitized.mercadoPagoAccessToken)) sanitized.mercadoPagoAccessToken = '';

  const defaultBranches = getDefaultBranchSettings();
  const sanitizeBranchEntry = (branchId: BranchId) => {
    const base = defaultBranches[branchId];
    const raw = sanitized.branchSettings?.[branchId];
    if (!raw) {
      if (branchId === 'sucursal_1' && !sanitized.branchSettings) {
        return {
          ...base,
          phone: isFictitiousOrSample(sanitized.phone) ? '' : (sanitized.phone || ''),
          whatsapp: isFictitiousOrSample(sanitized.phone) ? '' : (sanitized.phone || ''),
          cbuAlias: isFictitiousOrSample(sanitized.cbuAlias) ? '' : (sanitized.cbuAlias || ''),
          mercadoPagoAlias: isFictitiousOrSample(sanitized.mercadoPagoAlias) ? '' : (sanitized.mercadoPagoAlias || ''),
          mercadoPagoCvu: isFictitiousOrSample(sanitized.mercadoPagoCvu) ? '' : (sanitized.mercadoPagoCvu || ''),
          mercadoPagoAccessToken: isFictitiousOrSample(sanitized.mercadoPagoAccessToken) ? '' : (sanitized.mercadoPagoAccessToken || ''),
        };
      }
      return base;
    }
    return {
      ...base,
      ...raw,
      name: raw.name || base.name,
      address: raw.address || base.address,
      phone: isFictitiousOrSample(raw.phone) ? '' : (raw.phone ?? ''),
      whatsapp: isFictitiousOrSample(raw.whatsapp) ? '' : (raw.whatsapp ?? ''),
      cbuAlias: isFictitiousOrSample(raw.cbuAlias) ? '' : (raw.cbuAlias ?? ''),
      mercadoPagoAlias: isFictitiousOrSample(raw.mercadoPagoAlias) ? '' : (raw.mercadoPagoAlias ?? ''),
      mercadoPagoCvu: isFictitiousOrSample(raw.mercadoPagoCvu) ? '' : (raw.mercadoPagoCvu ?? ''),
      mercadoPagoAccessToken: isFictitiousOrSample(raw.mercadoPagoAccessToken)
        ? ''
        : (raw.mercadoPagoAccessToken ?? ''),
      enabledPaymentMethods:
        Array.isArray(raw.enabledPaymentMethods) && raw.enabledPaymentMethods.length > 0
          ? raw.enabledPaymentMethods
          : base.enabledPaymentMethods,
    };
  };

  sanitized.branchSettings = {
    sucursal_1: sanitizeBranchEntry('sucursal_1'),
    sucursal_2: sanitizeBranchEntry('sucursal_2'),
  };

  return sanitized;
}

interface LocalStoredState {
  business: Business;
  services: Service[];
  staff: StaffMember[];
  clients: Client[];
  appointments: Appointment[];
  cashMovements: CashMovement[];
  giftCards?: GiftCard[];
  resources?: Resource[];
}

interface AppContextType {
  user: User | null;
  isProfessional: boolean;
  isAdmin: boolean;
  authLoading: boolean;
  isDemoMode: boolean;
  business: Business | null;
  clients: Client[];
  services: Service[];
  staff: StaffMember[];
  appointments: Appointment[];
  allAppointments: Appointment[];
  cashMovements: CashMovement[];
  allCashMovements: CashMovement[];
  giftCards: GiftCard[];
  allGiftCards: GiftCard[];
  resources: Resource[];
  selectedBranch: StaffBranchScope;
  activeSingleBranch: BranchId;
  setSelectedBranch: (branch: StaffBranchScope) => void;
  branches: Branch[];
  isLoadingData: boolean;
  hasFirestoreError: string | null;
  recurringSeriesWarning: string | null;
  unreadRemindersCount: number;
  upcomingTodayAppointments: Appointment[];  // Actions
  loginWithGoogle: () => Promise<void>;
  logoutUser: () => Promise<void>;
  enableDemoMode: () => void;
  updateBusiness: (updated: Partial<Business>) => Promise<void>;
  updateWhatsAppReminderTemplate: (template: string) => Promise<void>;
  createAppointment: (apt: Omit<Appointment, 'id' | 'businessId' | 'createdAt' | 'updatedAt' | 'recurrenceSeriesId'> & { idempotencyKey?: string }) => Promise<string>;
  cancelAppointmentSeries: (seriesId: string, fromDate: string) => Promise<void>;
  updateAppointment: (apt: Appointment) => Promise<void>;
  deleteAppointment: (id: string) => Promise<void>;
  markAppointmentCompleted: (apt: Appointment, collectedRemaining: number, paymentMethod: Appointment['paymentMethod']) => Promise<void>;
  createClient: (cli: Omit<Client, 'id' | 'businessId' | 'createdAt' | 'updatedAt' | 'totalVisits' | 'totalSpent'> & { idempotencyKey?: string }) => Promise<string>;
  treatmentRecords: TreatmentRecord[];
  createTreatmentRecord: (record: Omit<TreatmentRecord, 'id' | 'businessId' | 'createdAt'> & { idempotencyKey?: string }) => Promise<string>;
  updateClient: (cli: Client) => Promise<void>;
  deleteClient: (id: string, deleteTreatmentHistory?: boolean) => Promise<void>;
  createService: (srv: Omit<Service, 'id' | 'businessId' | 'createdAt'>) => Promise<string>;
  updateService: (srv: Service) => Promise<void>;
  deleteService: (id: string) => Promise<void>;
  createStaff: (stf: Omit<StaffMember, 'id' | 'businessId' | 'createdAt'>) => Promise<string>;
  updateStaff: (stf: StaffMember) => Promise<void>;
  deleteStaff: (id: string) => Promise<void>;
  createCashMovement: (mov: Omit<CashMovement, 'id' | 'businessId' | 'createdAt'> & { idempotencyKey?: string }) => Promise<string>;
  deleteCashMovement: (id: string) => Promise<void>;
  createGiftCard: (gc: Omit<GiftCard, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>, registerCashMovement?: boolean) => Promise<string>;
  redeemGiftCard: (code: string, redemptionData: { staffId?: string; staffName?: string; branchId: BranchId; notes?: string }) => Promise<{ success: boolean; giftCard: GiftCard }>;
  deleteGiftCard: (id: string) => Promise<void>;
  createResource: (res: Omit<Resource, 'id' | 'businessId' | 'createdAt'>) => Promise<string>;
  updateResource: (res: Resource) => Promise<void>;
  deleteResource: (id: string) => Promise<void>;
  resetToSampleData: () => Promise<void>;
  exportAppointmentsToCSV: (dateFilter?: string, branchFilter?: StaffBranchScope) => void;
  exportCompleteBackup: () => Promise<Record<string, unknown>>;
  exportBusinessConfiguration: () => BusinessConfigExport;
  importBusinessConfiguration: (imported: BusinessConfigExport) => Promise<{ servicesCount: number; staffCount: number }>;
}

const AppContext = createContext<AppContextType | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [business, setBusiness] = useState<Business | null>(null);
  const [clients, setClients] = useState<Client[]>([]);
  const [treatmentRecords, setTreatmentRecords] = useState<TreatmentRecord[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [rawAppointments, setRawAppointments] = useState<Appointment[]>([]);
  const [rawCashMovements, setRawCashMovements] = useState<CashMovement[]>([]);
  const [rawGiftCards, setRawGiftCards] = useState<GiftCard[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const setAppointments = setRawAppointments;
  const setCashMovements = setRawCashMovements;

  const [selectedBranch, setSelectedBranchState] = useState<StaffBranchScope>(() => {
    try {
      const saved = localStorage.getItem('tu_agenda_selected_branch');
      if (saved === 'sucursal_1' || saved === 'sucursal_2' || saved === 'ambas') return saved;
    } catch {}
    return 'sucursal_1';
  });

  const activeSingleBranch: BranchId = selectedBranch === 'sucursal_2' ? 'sucursal_2' : 'sucursal_1';

  const setSelectedBranch = useCallback((branch: StaffBranchScope) => {
    setSelectedBranchState(branch);
    try {
      localStorage.setItem('tu_agenda_selected_branch', branch);
    } catch {}
  }, []);

  const sortedStaff = useMemo(() => {
    return [...staff].sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', 'es', { sensitivity: 'base' })
    );
  }, [staff]);

  // Filter automatically by selected branch (or show combined when 'ambas')
  const appointments = useMemo(() => {
    if (selectedBranch === 'ambas') return rawAppointments;
    return rawAppointments.filter((apt) => (apt.branchId || 'sucursal_1') === selectedBranch);
  }, [rawAppointments, selectedBranch]);

  const cashMovements = useMemo(() => {
    if (selectedBranch === 'ambas') return rawCashMovements;
    return rawCashMovements.filter((mov) => (mov.branchId || 'sucursal_1') === selectedBranch);
  }, [rawCashMovements, selectedBranch]);

  const giftCards = useMemo(() => {
    if (selectedBranch === 'ambas') return rawGiftCards;
    return rawGiftCards.filter((gc) => !gc.branchId || gc.branchId === 'ambas' || gc.branchId === selectedBranch);
  }, [rawGiftCards, selectedBranch]);

  const [isLoadingData, setIsLoadingData] = useState(false);
  const [hasFirestoreError, setHasFirestoreError] = useState<string | null>(null);
  const [recurringSeriesWarning, setRecurringSeriesWarning] = useState<string | null>(null);

  // Test Firestore connection on boot
  useEffect(() => {
    testConnection();
  }, []);

  // Listen for Auth changes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
      setAuthLoading(false);
      if (currentUser) {
        setIsDemoMode(false);
      }
    });
    return () => unsubscribe();
  }, []);

  // Compute businessId: if signed in, derived from user.uid; if demo, "biz_local_active"
    // Shared business: Iris owns the account and Soham operates the same agenda.
  const IRIS_OWNER_UID = '7s53P27wzQWuTYCbDxvCSlIM58n2';
  const SHARED_BUSINESS_ID = 'biz_7s53P27wzQWuTYCbDxvC';

  const isProfessional = user?.email?.toLowerCase() === PROFESSIONAL_EMAIL;
  const isAdmin = Boolean(user?.email && ADMIN_EMAILS.includes(user.email.toLowerCase()));

  const currentBusinessId = useMemo(() => {
    if (!user) return 'biz_local_active';
    const email = user.email?.toLowerCase() || '';
    if (email === PROFESSIONAL_EMAIL || ADMIN_EMAILS.includes(email)) return SHARED_BUSINESS_ID;
    return `biz_${user.uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 20)}`;
  }, [user]);

  useEffect(() => {
    if (isProfessional) setSelectedBranch('ambas');
  }, [isProfessional, setSelectedBranch]);

  // Load from LocalStorage if not signed in
  useEffect(() => {
    if (authLoading) return;
    if (user) return; // Will sync from Firestore
    setTreatmentRecords([]);

    try {
      // Back up and purge any legacy demo/test keys once
      const legacySnapshots: Record<string, unknown> = {};
      let foundLegacy = false;
      for (const legacyKey of LEGACY_LOCAL_STORAGE_KEYS) {
        const rawLegacy = localStorage.getItem(legacyKey);
        if (rawLegacy) {
          foundLegacy = true;
          try {
            legacySnapshots[legacyKey] = JSON.parse(rawLegacy);
          } catch {
            legacySnapshots[legacyKey] = rawLegacy;
          }
          localStorage.removeItem(legacyKey);
        }
      }
      if (foundLegacy && !localStorage.getItem(LOCAL_BACKUP_KEY)) {
        localStorage.setItem(
          LOCAL_BACKUP_KEY,
          JSON.stringify({
            backedUpAt: new Date().toISOString(),
            legacyData: legacySnapshots,
          })
        );
      }

      const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (stored) {
        const parsed: LocalStoredState = JSON.parse(stored);
        const loadedStaff = (Array.isArray(parsed.staff) ? parsed.staff : []).map((member) =>
          normalizeStaffMember(member)
        );

        const baseBiz = parsed.business
          ? sanitizeBusinessConfig(parsed.business)
          : getDefaultBusiness('local_owner', 'Tu Agenda Lista');
        if (!baseBiz.id) {
          baseBiz.id = 'biz_local_active';
        }

        setBusiness(baseBiz);
        setServices(Array.isArray(parsed.services) ? parsed.services : []);
        setStaff(loadedStaff);
        setClients(Array.isArray(parsed.clients) ? parsed.clients : []);
        setAppointments(Array.isArray(parsed.appointments) ? parsed.appointments : []);
        setCashMovements(Array.isArray(parsed.cashMovements) ? parsed.cashMovements : []);
        setRawGiftCards(Array.isArray(parsed.giftCards) ? parsed.giftCards : []);
        setResources(Array.isArray(parsed.resources) ? parsed.resources : []);
        setIsDemoMode(false);
        setIsLoadingData(false);
        return;
      }
    } catch (e) {
      console.warn('Could not read from local storage', e);
    }

    // Clean initial state if nothing stored (zero sample records)
    const defaultBiz = getDefaultBusiness('local_owner', 'Tu Agenda Lista');
    defaultBiz.id = 'biz_local_active';
    setBusiness(defaultBiz);
    setServices([]);
    setStaff([]);
    setClients([]);
    setAppointments([]);
    setCashMovements([]);
    setRawGiftCards([]);
    setResources([]);
    setIsDemoMode(false);
    setIsLoadingData(false);
  }, [user, authLoading]);

  // Save local data only while signed out. When authenticated, Firestore is the source
  // of truth; never overwrite a possible local recovery copy with an empty cloud snapshot.
  useEffect(() => {
    if (user || !business) return;
    try {
      const stateToStore: LocalStoredState = {
        business,
        services,
        staff,
        clients,
        appointments: rawAppointments,
        cashMovements: rawCashMovements,
        giftCards: rawGiftCards,
        resources,
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(stateToStore));
    } catch (e) {
      console.warn('Error saving to localStorage', e);
    }
  }, [user, business, services, staff, clients, rawAppointments, rawCashMovements, rawGiftCards, resources]);

  // Sync with Firestore when User is signed in
  useEffect(() => {
    if (!user || !currentBusinessId) return;

    setIsLoadingData(true);
    setHasFirestoreError(null);
    setTreatmentRecords([]);
    if (isProfessional) {
      setBusiness(null);
      setClients([]);
      setServices([]);
      setStaff([]);
      setAppointments([]);
      setCashMovements([]);
      setRawGiftCards([]);
      setResources([]);
    }

    // Professionals read only the sanitized public profile; admins use the private business document.
    const bizDocRef = isProfessional
      ? doc(db, `businesses/${currentBusinessId}/publicInfo/profile`)
      : doc(db, 'businesses', currentBusinessId);
    const subcollectionUnsubs: (() => void)[] = [];
    let subcollectionsAttached = false;
    let isCancelled = false;
    let recoveryAttempted = false;
    let recurringSyncAttempted = false;
    let projectionPreparationAttempted = false;
    let recurringSyncInterval: ReturnType<typeof setInterval> | null = null;

    // Recover browser-local records only for the two authorized Soham accounts.
    // Each cloud collection is checked first and is imported only when completely empty.
    const recoverLocalRecords = async () => {
      if (recoveryAttempted || isCancelled || isProfessional) return;
      recoveryAttempted = true;
      if (!user.email || !ADMIN_EMAILS.includes(user.email.toLowerCase())) return;

      // Local recovery is a one-time migration per browser and business. Rechecking every
      // collection on every login would reread the complete cloud dataset unnecessarily.
      const recoveryMarkerKey = `tu_agenda_cloud_recovery_v1_${currentBusinessId}`;
      try {
        if (localStorage.getItem(recoveryMarkerKey) === 'done') return;
      } catch {
        // If browser storage is unavailable, preserve the original safe recovery behavior.
      }

      try {
        const candidates: Partial<LocalStoredState>[] = [];
        const parseCandidate = (raw: string | null) => {
          if (!raw) return;
          try {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
              if (parsed.legacyData && typeof parsed.legacyData === 'object') {
                Object.values(parsed.legacyData).forEach((value) => {
                  if (typeof value === 'string') {
                    try { candidates.push(JSON.parse(value)); } catch {}
                  } else if (value && typeof value === 'object') {
                    candidates.push(value as Partial<LocalStoredState>);
                  }
                });
              }
              candidates.push(parsed as Partial<LocalStoredState>);
            }
          } catch {}
        };

        parseCandidate(localStorage.getItem(LOCAL_STORAGE_KEY));
        LEGACY_LOCAL_STORAGE_KEYS.forEach((key) => parseCandidate(localStorage.getItem(key)));
        parseCandidate(localStorage.getItem(LOCAL_BACKUP_KEY));

        const arrays: Array<{ name: string; values: unknown[] }> = [
          { name: 'clients', values: [] },
          { name: 'services', values: [] },
          { name: 'staff', values: [] },
          { name: 'appointments', values: [] },
          { name: 'cashMovements', values: [] },
          { name: 'giftCards', values: [] },
          { name: 'resources', values: [] },
        ];
        // Restore the business profile from the local backup when present.
        const localBusiness = candidates.find((candidate) => candidate.business && typeof candidate.business === 'object')?.business;
        if (localBusiness && !isCancelled) {
          const restoredBusiness = JSON.parse(JSON.stringify({
            ...sanitizeBusinessConfig(localBusiness as Business),
            id: currentBusinessId,
            ownerId: user.uid,
          }));
          await setDoc(doc(db, 'businesses', currentBusinessId), restoredBusiness, { merge: true });
          setBusiness(restoredBusiness as Business);
        }

        // Combine every available local snapshot, keeping the first version of each ID.
        // Never replace an existing cloud document: collections are imported only when IDs are missing.
        for (const entry of arrays) {
          const seen = new Set<string>();
          for (const candidate of candidates) {
            const values = (candidate as Record<string, unknown>)[entry.name];
            if (!Array.isArray(values)) continue;
            for (const value of values) {
              const item = value as { id?: unknown };
              if (item && typeof item.id === 'string' && item.id && !seen.has(item.id)) {
                seen.add(item.id);
                entry.values.push(value);
              }
            }
          }
        }

        for (const entry of arrays) {
          if (isCancelled || entry.values.length === 0) continue;
          const target = collection(db, `businesses/${currentBusinessId}/${entry.name}`);
          const existing = await getDocs(target);
          const existingIds = new Set(existing.docs.map((record) => record.id));
          const missing = entry.values.filter((value) => {
            const item = value as { id?: unknown };
            return typeof item.id === 'string' && !existingIds.has(item.id);
          });

          for (let offset = 0; offset < missing.length; offset += 400) {
            if (isCancelled) return;
            const batch = writeBatch(db);
            const chunk = missing.slice(offset, offset + 400);
            chunk.forEach((value) => {
              const item = value as { id: string };
              batch.set(
                doc(db, `businesses/${currentBusinessId}/${entry.name}`, item.id),
                JSON.parse(JSON.stringify({ ...(value as object), businessId: currentBusinessId }))
              );
            });
            await batch.commit();
          }
        }
        // Mark completion only after every collection has been checked/imported successfully.
        try {
          localStorage.setItem(recoveryMarkerKey, 'done');
        } catch {
          // Storage restrictions may cause a future retry; this does not affect cloud data.
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        setHasFirestoreError(`No se pudo completar la recuperación local. No cierres esta sesión ni borres los datos del navegador. Detalle: ${detail}`);
        console.error('Local recovery could not be completed', error);
      }
    };

    const syncRecurringAppointments = async () => {
      if (recurringSyncAttempted || isCancelled || isProfessional) return;
      recurringSyncAttempted = true;
      const seriesSnapshot = await getDocs(collection(db, `businesses/${currentBusinessId}/appointmentSeries`));
      if (seriesSnapshot.empty) return;
      const horizon = addDaysToDateString(getTodayDateString(), 365);
      const pendingSeriesDocs = seriesSnapshot.docs.filter((record) => {
        const series = record.data() as AppointmentSeries;
        return series.active && Boolean(series.generatedThrough) && series.generatedThrough < horizon;
      });
      if (pendingSeriesDocs.length === 0) return;
      // Only future appointments can conflict with occurrences being generated.
      // Excluding historical appointments avoids rereading the entire appointment history.
      const today = getTodayDateString();
      const [appointmentsSnapshot, staffSnapshot] = await Promise.all([
        getDocs(query(
          collection(db, `businesses/${currentBusinessId}/appointments`),
          where('date', '>=', today),
          where('date', '<=', horizon)
        )),
        getDocs(collection(db, `businesses/${currentBusinessId}/staff`)),
      ]);
      const existingAppointments = appointmentsSnapshot.docs.map((record) => record.data() as Appointment);
      const existingIds = new Set(appointmentsSnapshot.docs.map((record) => record.id));
      const availableStaff = staffSnapshot.docs.map((record) => normalizeStaffMember(record.data() as StaffMember));
      const seriesWarnings: string[] = [];

      for (const seriesDoc of pendingSeriesDocs) {
        if (isCancelled) return;
        const series = seriesDoc.data() as AppointmentSeries;
        const template = series.appointment;
        const chosenStaff = availableStaff.find((member) => member.id === template.staffId);
        let cursor = series.generatedThrough;
        let generatedThrough = cursor;
        const missingOccurrences: Appointment[] = [];
        const skippedDates: string[] = [];
        const checkedAppointments = [...existingAppointments];
        while (true) {
          const nextDate = addDaysToDateString(cursor, 7);
          if (nextDate > horizon) break;
          cursor = nextDate;
          generatedThrough = nextDate;
          const occurrenceId = `apt_${series.id}_${nextDate.replace(/-/g, '')}`;
          if (existingIds.has(occurrenceId)) continue;
          if (!chosenStaff) {
            console.warn('Weekly appointment series skipped because its professional no longer exists:', series.id, nextDate);
            skippedDates.push(nextDate);
            continue;
          }
          const availability = checkStaffAvailability(
            chosenStaff,
            nextDate,
            template.time,
            template.durationMinutes,
            template.branchId || 'sucursal_1',
            checkedAppointments
          );
          if (!availability.available) {
            console.warn('Weekly appointment occurrence skipped because the professional is unavailable:', series.id, nextDate, availability.message);
            skippedDates.push(nextDate);
            continue;
          }
          if (template.resourceId) {
            const slotStart = timeToMinutes(template.time);
            const slotEnd = slotStart + template.durationMinutes;
            const resourceConflict = checkedAppointments.find((appointment) => {
              if (appointment.status === 'cancelado' || appointment.date !== nextDate || appointment.resourceId !== template.resourceId) return false;
              const start = timeToMinutes(appointment.time);
              const end = start + (appointment.durationMinutes || 30);
              return Math.max(slotStart, start) < Math.min(slotEnd, end);
            });
            if (resourceConflict) {
              console.warn('Weekly appointment occurrence skipped because its resource is occupied:', series.id, nextDate);
              skippedDates.push(nextDate);
              continue;
            }
          }
          const occurrence: Appointment = {
            ...template,
            id: occurrenceId,
            businessId: currentBusinessId,
            date: nextDate,
            recurrenceSeriesId: series.id,
            recurrenceType: 'weekly',
            depositAmount: 0,
            remainingBalance: Number(template.price || 0),
            paymentMethod: 'pendiente',
            createdAt: today,
            updatedAt: today,
          };
          missingOccurrences.push(occurrence);
          checkedAppointments.push(occurrence);
          existingIds.add(occurrenceId);
        }

        if (generatedThrough !== series.generatedThrough) {
          for (let offset = 0; offset < missingOccurrences.length; offset += 400) {
            const batch = writeBatch(db);
            missingOccurrences.slice(offset, offset + 400).forEach((occurrence) => {
              batch.set(doc(db, `businesses/${currentBusinessId}/appointments`, occurrence.id), occurrence);
            });
            await batch.commit();
          }
          await updateDoc(doc(db, `businesses/${currentBusinessId}/appointmentSeries`, series.id), {
            generatedThrough,
            updatedAt: today,
          });
          existingAppointments.push(...missingOccurrences);
          if (skippedDates.length > 0) {
            seriesWarnings.push(`${template.clientName}: ${skippedDates.length} fecha(s) omitida(s) (${skippedDates.slice(0, 3).join(', ')}).`);
          }
        }
      }
      if (seriesWarnings.length > 0) {
        setRecurringSeriesWarning(`Algunas fechas de turnos semanales no se generaron por falta de disponibilidad: ${seriesWarnings.slice(0, 5).join(' ')}`);
      }
    };

    const attachSubcollections = () => {
      if (subcollectionsAttached || isCancelled) return;
      subcollectionsAttached = true;

      const reportListenerError = (err: unknown, op: OperationType, path: string) => {
        const msg = err instanceof Error ? err.message : String(err);
        setHasFirestoreError(msg);
        setIsLoadingData(false);
        try {
          handleFirestoreError(err, op, path);
        } catch {
          // Logged by handleFirestoreError; prevent uncaught async crash from blanking UI
        }
      };

      let clientsProjectionInitialSnapshot = true;
      let staffProjectionInitialSnapshot = true;
      let appointmentsProjectionInitialSnapshot = true;
      const clientsCollectionName = isProfessional ? 'professionalClients' : 'clients';
      const clientsRef = collection(db, `businesses/${currentBusinessId}/${clientsCollectionName}`);
      subcollectionUnsubs.push(
        onSnapshot(
          clientsRef,
          (snapshot) => {
            const list: Client[] = [];
            snapshot.forEach((d) => list.push(d.data() as Client));
            setClients(list);
            if (!isProfessional) {
              if (clientsProjectionInitialSnapshot) clientsProjectionInitialSnapshot = false;
              else {
                const changes = snapshot.docChanges();
                if (changes.length > 0) {
                  void syncProfessionalProjectionChanges(
                    currentBusinessId, 'professionalClients', changes, projectProfessionalClient
                  ).catch((error) => console.error('Could not update professional client projection', error));
                }
              }
            }
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/${clientsCollectionName}`);
          }
        )
      );

      if (!isProfessional) {
      const servicesRef = collection(db, `businesses/${currentBusinessId}/services`);
      subcollectionUnsubs.push(
        onSnapshot(
          servicesRef,
          (snapshot) => {
            const list: Service[] = [];
            snapshot.forEach((d) => list.push(d.data() as Service));
            setServices(list);
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/services`);
          }
        )
      );

      }

      const staffCollectionName = isProfessional ? 'professionalStaff' : 'staff';
      const staffRef = collection(db, `businesses/${currentBusinessId}/${staffCollectionName}`);
      subcollectionUnsubs.push(
        onSnapshot(
          staffRef,
          (snapshot) => {
            const list: StaffMember[] = [];
            snapshot.forEach((d) => {
              const raw = d.data() as StaffMember;
              list.push(normalizeStaffMember(raw));
            });
            setStaff(list);
            if (!isProfessional) {
              if (staffProjectionInitialSnapshot) staffProjectionInitialSnapshot = false;
              else {
                const changes = snapshot.docChanges();
                if (changes.length > 0) {
                  void syncProfessionalProjectionChanges(
                    currentBusinessId, 'professionalStaff', changes, projectProfessionalStaff
                  ).catch((error) => console.error('Could not update professional staff projection', error));
                }
              }
            }
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/${staffCollectionName}`);
          }
        )
      );

      const treatmentRecordsRef = collection(db, `businesses/${currentBusinessId}/treatmentRecords`);
      subcollectionUnsubs.push(
        onSnapshot(
          treatmentRecordsRef,
          (snapshot) => {
            const list: TreatmentRecord[] = [];
            snapshot.forEach((d) => list.push(d.data() as TreatmentRecord));
            setTreatmentRecords(list);
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/treatmentRecords`);
          }
        )
      );

      const appointmentsCollectionName = isProfessional ? 'professionalAppointments' : 'appointments';
      const appointmentsRef = collection(db, `businesses/${currentBusinessId}/${appointmentsCollectionName}`);
      subcollectionUnsubs.push(
        onSnapshot(
          appointmentsRef,
          (snapshot) => {
            const list: Appointment[] = [];
            snapshot.forEach((d) => list.push(d.data() as Appointment));
            setAppointments(list);
            setIsLoadingData(false);
            if (!isProfessional) {
              if (appointmentsProjectionInitialSnapshot) appointmentsProjectionInitialSnapshot = false;
              else {
                const changes = snapshot.docChanges();
                if (changes.length > 0) {
                  void syncProfessionalProjectionChanges(
                    currentBusinessId, 'professionalAppointments', changes, projectProfessionalAppointment
                  ).catch((error) => console.error('Could not update professional appointment projection', error));
                }
              }
            }
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/${appointmentsCollectionName}`);
          }
        )
      );

      if (!isProfessional) {
      const cashRef = collection(db, `businesses/${currentBusinessId}/cashMovements`);
      subcollectionUnsubs.push(
        onSnapshot(
          cashRef,
          (snapshot) => {
            const list: CashMovement[] = [];
            snapshot.forEach((d) => list.push(d.data() as CashMovement));
            setCashMovements(list);
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/cashMovements`);
          }
        )
      );

      const giftCardsRef = collection(db, `businesses/${currentBusinessId}/giftCards`);
      subcollectionUnsubs.push(
        onSnapshot(
          giftCardsRef,
          (snapshot) => {
            const list: GiftCard[] = [];
            snapshot.forEach((d) => list.push(d.data() as GiftCard));
            setRawGiftCards(list);
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/giftCards`);
          }
        )
      );

      const resourcesRef = collection(db, `businesses/${currentBusinessId}/resources`);
      subcollectionUnsubs.push(
        onSnapshot(
          resourcesRef,
          (snapshot) => {
            const list: Resource[] = [];
            snapshot.forEach((d) => list.push(d.data() as Resource));
            setResources(list);
          },
          (error) => {
            reportListenerError(error, OperationType.LIST, `businesses/${currentBusinessId}/resources`);
          }
        )
      );
      }
    };

    if (isProfessional) {
      const publicInfoRef = doc(db, `businesses/${currentBusinessId}/publicInfo/profile`);
      const unsubPublicInfo = onSnapshot(
        publicInfoRef,
        (snap) => {
          if (!snap.exists() || snap.data()?.professionalProjectionReady !== true) {
            setHasFirestoreError('La vista segura para profesionales todavía no está preparada. Esperá a que Iris o la secretaria abra la agenda administrativa y complete la sincronización.');
            setIsLoadingData(false);
            return;
          }
          setHasFirestoreError(null);
          setBusiness(sanitizeBusinessConfig(snap.data() as Business));
          attachSubcollections();
        },
        (error) => {
          const detail = error instanceof Error ? error.message : String(error);
          setHasFirestoreError(detail);
          setIsLoadingData(false);
          console.error('Professional public profile could not be loaded', error);
        }
      );
      return () => {
        isCancelled = true;
        unsubPublicInfo();
        subcollectionUnsubs.forEach((unsub) => unsub());
      };
    }

    const unsubBiz = onSnapshot(
      bizDocRef,
      async (snap) => {
        if (snap.exists()) {
          const remoteBiz = { ...snap.data(), id: currentBusinessId } as Business;
          setBusiness(sanitizeBusinessConfig(remoteBiz));
          // Attach the admin listeners immediately. Projection preparation is secondary
          // and must never delay loading the original appointments collection.
          attachSubcollections();
          // The professional account must never prepare or write projections. It only reads
          // the sanitized profile and the already-prepared professional collections.
          if (isProfessional) {
            return;
          }
          if (!projectionPreparationAttempted) {
          projectionPreparationAttempted = true;
          try {
            const publicInfoRef = doc(db, `businesses/${currentBusinessId}/publicInfo/profile`);
            const publicInfoSnapshot = await getDocFromServer(publicInfoRef);
            if (publicInfoSnapshot.data()?.professionalProjectionReady !== true) {
              await setDoc(publicInfoRef, { professionalProjectionReady: false }, { merge: true });
              await Promise.all([
                syncProfessionalProjection(currentBusinessId, 'clients', 'professionalClients', projectProfessionalClient),
                syncProfessionalProjection(currentBusinessId, 'staff', 'professionalStaff', projectProfessionalStaff),
                syncProfessionalProjection(currentBusinessId, 'appointments', 'professionalAppointments', projectProfessionalAppointment),
              ]);
            }
            if (isCancelled) return;
            await setDoc(publicInfoRef, toPublicBusinessInfo(remoteBiz), { merge: true });
          } catch (error) {
            console.error('Could not prepare safe professional projections', error);
            const detail = error instanceof Error ? error.message : String(error);
            setHasFirestoreError(`No se pudo preparar la vista segura para profesionales. La agenda administrativa sigue disponible; no habilites todavía la cuenta profesional. Detalle técnico: ${detail}`);
          }
          }
          await recoverLocalRecords();
          if (isCancelled) return;
          try {
            await syncRecurringAppointments();
          } catch (error) {
            recurringSyncAttempted = false;
            console.warn('Could not extend weekly appointment series', error);
          }
          if (isCancelled) return;
          if (!recurringSyncInterval) {
            recurringSyncInterval = setInterval(() => {
              recurringSyncAttempted = false;
              void syncRecurringAppointments().catch((error) => {
                recurringSyncAttempted = false;
                console.warn('Could not extend weekly appointment series', error);
              });
            }, 24 * 60 * 60 * 1000);
          }
        } else if (isProfessional) {
          setHasFirestoreError('Todavía no está preparada la vista profesional. Entrá primero con la cuenta de administración para sincronizarla.');
          setIsLoadingData(false);
        } else {
          // Initialize clean business in Firestore without sample data
          const baseBiz = business
            ? sanitizeBusinessConfig(business)
            : getDefaultBusiness(user.uid, 'Tu Agenda Lista');
          const initialBiz: Business = JSON.parse(
            JSON.stringify({
              ...baseBiz,
              id: currentBusinessId,
              ownerId: user.uid,
              name: (baseBiz.name || 'Tu Agenda Lista').slice(0, 100),
              cleanStartVersion: CLEAN_START_VERSION,
            })
          );
          try {
            await setDoc(bizDocRef, initialBiz);
            if (isCancelled) return;
            setBusiness(initialBiz);

            const batch = writeBatch(db);
            let opCount = 0;

            services.forEach((srv) => {
              batch.set(
                doc(db, `businesses/${currentBusinessId}/services`, srv.id),
                JSON.parse(JSON.stringify({ ...srv, businessId: currentBusinessId }))
              );
              opCount++;
            });

            staff.forEach((s) => {
              batch.set(
                doc(db, `businesses/${currentBusinessId}/staff`, s.id),
                JSON.parse(JSON.stringify({ ...s, businessId: currentBusinessId }))
              );
              opCount++;
            });

            clients.forEach((c) => {
              batch.set(
                doc(db, `businesses/${currentBusinessId}/clients`, c.id),
                JSON.parse(JSON.stringify({ ...c, businessId: currentBusinessId }))
              );
              opCount++;
            });

            rawAppointments.forEach((a) => {
              batch.set(
                doc(db, `businesses/${currentBusinessId}/appointments`, a.id),
                JSON.parse(JSON.stringify({ ...a, businessId: currentBusinessId }))              );
              opCount++;
            });

            rawCashMovements.forEach((m) => {
              batch.set(
                doc(db, `businesses/${currentBusinessId}/cashMovements`, m.id),
                JSON.parse(JSON.stringify({ ...m, businessId: currentBusinessId }))
              );
              opCount++;
            });

            rawGiftCards.forEach((gc) => {
              batch.set(
                doc(db, `businesses/${currentBusinessId}/giftCards`, gc.id),
                JSON.parse(JSON.stringify({ ...gc, businessId: currentBusinessId }))
              );
              opCount++;
            });

            resources.forEach((r) => {
              batch.set(
                doc(db, `businesses/${currentBusinessId}/resources`, r.id),
                JSON.parse(JSON.stringify({ ...r, businessId: currentBusinessId }))
              );
              opCount++;
            });

            if (opCount > 0) {
              await batch.commit();
            }
            attachSubcollections();
            await recoverLocalRecords();
            if (isCancelled) return;
            setIsLoadingData(false);
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `businesses/${currentBusinessId}`);
          }
        }
      },
      (error) => {
        const msg = error instanceof Error ? error.message : String(error);
        setHasFirestoreError(msg);
        setIsLoadingData(false);
        try {
          handleFirestoreError(error, OperationType.GET, `businesses/${currentBusinessId}`);
        } catch {
          // Handled safely
        }
      }
    );

    return () => {
      isCancelled = true;
      if (recurringSyncInterval) clearInterval(recurringSyncInterval);
      unsubBiz();
      subcollectionUnsubs.forEach((unsub) => unsub());
    };
  }, [user, currentBusinessId]);

  // Compute upcoming appointments for today and reminders
  const todayStr = getTodayDateString();
  const upcomingTodayAppointments = useMemo(() => {
    return appointments
      .filter((a) => a.date === todayStr && a.status !== 'cancelado')
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
  }, [appointments, todayStr]);

  const unreadRemindersCount = useMemo(() => {
    return upcomingTodayAppointments.filter((a) => a.status === 'pendiente' || a.status === 'confirmado').length;
  }, [upcomingTodayAppointments]);

  // Auth methods
  const loginWithGoogle = useCallback(async () => {
    try {
      setHasFirestoreError(null);
      await signInWithGoogle();
      setIsDemoMode(false);
    } catch (err: unknown) {
      console.error('Login error:', err);
      throw err;
    }
  }, []);

  const logoutUser = useCallback(async () => {
    try {
      await logOut();
    } catch (err) {
      console.error('Logout error:', err);
    }
  }, []);

  const enableDemoMode = useCallback(() => {
    setIsDemoMode(true);
  }, []);

  // Update business profile
  const updateBusiness = useCallback(
    async (updated: Partial<Business>) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      if (!business) throw new Error('No se pudo cargar la configuración del negocio. No se guardaron los cambios.');
      const merged: Business = {
        ...business,
        ...updated,
        developerName: 'Iris Quiroz', // Protected master SaaS license - immutable
        tagline: 'Desarrollado por Iris Quiroz',
        updatedAt: getTodayDateString(),
      };

      try {
        await setDoc(doc(db, 'businesses', currentBusinessId), merged, { merge: true });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}`);
      }
      setBusiness(merged);
    },
    [business, currentBusinessId, user]
  );

  const updateWhatsAppReminderTemplate = useCallback(
    async (template: string) => {
      requireCloudSession(user, currentBusinessId);
      if (user.uid !== '7s53P27wzQWuTYCbDxvCSlIM58n2' && user.uid !== 'mPGgPnM9mgf4T1TjWKVhII6bONZ2') {
        throw new Error('Solo la administración puede guardar la plantilla de recordatorio.');
      }
      const safeTemplate = template.trim().slice(0, 2000);
      const updatedAt = getTodayDateString();
      await updateDoc(doc(db, 'businesses', currentBusinessId), {
        whatsappReminderTemplate: safeTemplate,
        updatedAt,
      });
      setBusiness((previous) => previous ? { ...previous, whatsappReminderTemplate: safeTemplate, updatedAt } : previous);
    },
    [currentBusinessId, user]
  );

  // Appointments actions
  const createAppointment = useCallback(
    async (aptData: Omit<Appointment, 'id' | 'businessId' | 'createdAt' | 'updatedAt' | 'recurrenceSeriesId'> & { idempotencyKey?: string }): Promise<string> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const id = aptData.idempotencyKey || createRecordId('apt');
      // If a previous attempt already reached Firestore, treat this retry as the same booking.
      // This must happen before availability checks, which would otherwise see the saved slot as a conflict.
      if (aptData.idempotencyKey) {
        // First use the live snapshot for a fast path, then ask the server directly.
        // The listener may still be behind when a previous write succeeded.
        if (rawAppointments.some((appointment) => appointment.id === id)) {
          return id;
        }
        const existingAppointment = await getDocFromServer(
          doc(db, `businesses/${currentBusinessId}/appointments`, id)
        );
        if (existingAppointment.exists()) {
          return id;
        }
      }
      const today = getTodayDateString();
      const targetBranch: BranchId = aptData.branchId || activeSingleBranch;
      const duration = Math.max(5, Number(aptData.durationMinutes || 30));
      const targetStatus = aptData.status || 'confirmado';
      const chosenStaff = staff.find((s) => s.id === aptData.staffId);

      if (targetStatus !== 'cancelado') {
        if (!chosenStaff) {
          throw new Error('Debes seleccionar un profesional válido y disponible.');
        }

        const avail = checkStaffAvailability(
          chosenStaff,
          aptData.date,
          aptData.time,
          duration,
          targetBranch,
          rawAppointments
        );

        if (!avail.available) {
          throw new Error(avail.message || 'El profesional no está disponible en ese día u horario.');
        }

        if (aptData.resourceId) {
          const slotStart = timeToMinutes(aptData.time);
          const slotEnd = slotStart + duration;
          const conflictingResourceApt = rawAppointments.find((a) => {
            if (a.status === 'cancelado') return false;
            if (a.date !== aptData.date || a.resourceId !== aptData.resourceId) return false;
            const aStart = timeToMinutes(a.time);
            const aEnd = aStart + (a.durationMinutes || 30);
            return Math.max(slotStart, aStart) < Math.min(slotEnd, aEnd);
          });
          if (conflictingResourceApt) {
            const resObj = resources.find((r) => r.id === aptData.resourceId);
            throw new Error(
              `Conflicto de cabina/equipo: "${resObj?.name || 'El recurso'}" ya está reservado a las ${conflictingResourceApt.time} hs con ${conflictingResourceApt.clientName}.`
            );
          }
        }
      }

      const rawApt: Appointment = {
        id,
        businessId: currentBusinessId,
        clientId: aptData.clientId || '',
        clientName: aptData.clientName || 'Cliente',
        clientPhone: aptData.clientPhone || '',
        serviceId: aptData.serviceId || '',
        serviceName: aptData.serviceName || 'Servicio',
        staffId: aptData.staffId || '',
        staffName: aptData.staffName || 'Personal',
        branchId: targetBranch,
        ...(aptData.resourceId ? { resourceId: aptData.resourceId } : {}),
        ...(aptData.resourceName ? { resourceName: aptData.resourceName } : {}),
        ...(aptData.giftCardCode ? { giftCardCode: aptData.giftCardCode } : {}),
        ...(aptData.recurrenceType === 'weekly' ? { recurrenceType: 'weekly' as const } : {}),
        date: aptData.date,
        time: aptData.time,
        durationMinutes: duration,
        price: Number(aptData.price || 0),
        depositAmount: Number(aptData.depositAmount || 0),
        remainingBalance: Math.max(0, Number(aptData.price || 0) - Number(aptData.depositAmount || 0)),
        color: aptData.color || '#2563eb',
        status: targetStatus,
        paymentMethod: aptData.paymentMethod || 'pendiente',
        notes: aptData.notes || '',
        createdAt: today,
        updatedAt: today,
      };
      const newApt: Appointment = JSON.parse(JSON.stringify(rawApt));

      if (aptData.recurrenceType === 'weekly' && targetStatus !== 'cancelado') {
        if (!chosenStaff) throw new Error('Seleccioná un profesional para crear una repetición semanal.');
        const seriesId = `series_${id}`;
        const occurrences: Appointment[] = [];
        const skippedSeriesDates: string[] = [];

        for (let week = 0; week <= 52; week++) {
          const occurrenceDate = addDaysToDateString(aptData.date, week * 7);
          if (week > 0) {
            const availability = checkStaffAvailability(
              chosenStaff,
              occurrenceDate,
              aptData.time,
              duration,
              targetBranch,
              [...rawAppointments, ...occurrences]
            );
            if (!availability.available) {
              skippedSeriesDates.push(occurrenceDate);
              continue;
            }
            if (aptData.resourceId) {
              const slotStart = timeToMinutes(aptData.time);
              const slotEnd = slotStart + duration;
              const resourceConflict = [...rawAppointments, ...occurrences].find((a) => {
                if (a.status === 'cancelado' || a.date !== occurrenceDate || a.resourceId !== aptData.resourceId) return false;
                const aStart = timeToMinutes(a.time);
                const aEnd = aStart + (a.durationMinutes || 30);
                return Math.max(slotStart, aStart) < Math.min(slotEnd, aEnd);
              });
              if (resourceConflict) {
                skippedSeriesDates.push(occurrenceDate);
                continue;
              }
            }
          }

          const occurrenceBase: Appointment = { ...newApt };
          if (week > 0) delete occurrenceBase.giftCardCode;
          const occurrence: Appointment = {
            ...occurrenceBase,
            id: week === 0 ? id : `apt_${seriesId}_${occurrenceDate.replace(/-/g, '')}`,
            date: occurrenceDate,
            recurrenceSeriesId: seriesId,
            recurrenceType: 'weekly',
            ...(week > 0 ? {
              depositAmount: 0,
              remainingBalance: Number(newApt.price || 0),
              paymentMethod: 'pendiente' as const,
            } : {}),
          };
          occurrences.push(occurrence);
        }

        const seriesTemplate: AppointmentSeries['appointment'] = {
          clientId: newApt.clientId,
          clientName: newApt.clientName,
          clientPhone: newApt.clientPhone,
          staffId: newApt.staffId,
          staffName: newApt.staffName,
          serviceId: newApt.serviceId,
          serviceName: newApt.serviceName,
          branchId: newApt.branchId,
          ...(newApt.resourceId ? { resourceId: newApt.resourceId } : {}),
          ...(newApt.resourceName ? { resourceName: newApt.resourceName } : {}),
          recurrenceType: 'weekly',
          date: newApt.date,
          time: newApt.time,
          durationMinutes: newApt.durationMinutes,
          price: newApt.price,
          depositAmount: 0,
          remainingBalance: newApt.price,
          color: newApt.color,
          status: newApt.status,
          paymentMethod: 'pendiente',
          notes: newApt.notes,
        };
        const seriesRecord: AppointmentSeries = {
          id: seriesId,
          businessId: currentBusinessId,
          appointment: seriesTemplate,
          startDate: aptData.date,
          generatedThrough: occurrences[occurrences.length - 1].date,
          active: true,
          createdAt: today,
          updatedAt: today,
        };

        if (user && currentBusinessId) {
          try {
            const batch = writeBatch(db);
            batch.set(doc(db, `businesses/${currentBusinessId}/appointmentSeries`, seriesId), seriesRecord);
            occurrences.forEach((occurrence) => {
              batch.set(doc(db, `businesses/${currentBusinessId}/appointments`, occurrence.id), occurrence);
            });
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/appointmentSeries/${seriesId}`);
            throw err;
          }
        }

        setAppointments((prev) => {
          const existing = new Set(prev.map((appointment) => appointment.id));
          return [...occurrences.filter((appointment) => !existing.has(appointment.id)), ...prev];
        });
        if (skippedSeriesDates.length > 0) {
          setRecurringSeriesWarning(`La repetición semanal se creó, pero se omitieron ${skippedSeriesDates.length} fecha(s) por falta de disponibilidad de la profesional o de la cabina. Revisá esos días: ${skippedSeriesDates.slice(0, 4).join(', ')}.`);
        }
      } else {
        if (user && currentBusinessId) {
          try {
            await setDoc(doc(db, `businesses/${currentBusinessId}/appointments`, id), newApt);
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/appointments/${id}`);
            throw err;
          }
        }

        setAppointments((prev) => {
          if (prev.some((a) => a.id === id)) return prev;
          return [newApt, ...prev];
        });
      }

      if (selectedBranch !== 'ambas' && targetBranch !== selectedBranch) {
        setSelectedBranch(targetBranch);
      }

      return id;
    },
    [currentBusinessId, user, selectedBranch, activeSingleBranch, setSelectedBranch, staff, rawAppointments, resources, isProfessional]
  );

    const updateAppointment = useCallback(
    async (apt: Appointment) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const existing = rawAppointments.find((a) => a.id === apt.id);
      const scheduleFieldsChanged =
        !existing ||
        existing.date !== apt.date ||
        existing.time !== apt.time ||
        existing.staffId !== apt.staffId ||
        (existing.branchId || 'sucursal_1') !== (apt.branchId || 'sucursal_1') ||
        Number(existing.durationMinutes || 30) !== Number(apt.durationMinutes || 30) ||
        (existing.status === 'cancelado' && apt.status !== 'cancelado');

      if (apt.status !== 'cancelado' && scheduleFieldsChanged) {
        const chosenStaff = staff.find((s) => s.id === apt.staffId);
        if (!chosenStaff) {
          throw new Error('Debes seleccionar un profesional válido y disponible.');
        }

        const duration = Math.max(5, Number(apt.durationMinutes || 30));
        const targetBranch: BranchId = apt.branchId || activeSingleBranch;
        const avail = checkStaffAvailability(
          chosenStaff,
          apt.date,
          apt.time,
          duration,
          targetBranch,
          rawAppointments,
          apt.id
        );

        if (!avail.available) {
          throw new Error(avail.message || 'El profesional no está disponible en ese día u horario.');
        }
        if (apt.resourceId) {
          const slotStart = timeToMinutes(apt.time);
          const slotEnd = slotStart + duration;
          const conflictingResourceApt = rawAppointments.find((a) => {
            if (a.id === apt.id || a.status === 'cancelado') return false;
            if (a.date !== apt.date || a.resourceId !== apt.resourceId) return false;
            const aStart = timeToMinutes(a.time);
            const aEnd = aStart + (a.durationMinutes || 30);
            return Math.max(slotStart, aStart) < Math.min(slotEnd, aEnd);
          });
          if (conflictingResourceApt) {
            const resObj = resources.find((r) => r.id === apt.resourceId);
            throw new Error(
              `Conflicto de cabina/equipo: "${resObj?.name || 'El recurso'}" ya está reservado a las ${conflictingResourceApt.time} hs con ${conflictingResourceApt.clientName}.`
            );
          }
        }
      }

      const updated: Appointment = JSON.parse(
        JSON.stringify({
          ...apt,
          updatedAt: getTodayDateString(),
        })
      );
      if (user && currentBusinessId) {
        try {
          await setDoc(doc(db, `businesses/${currentBusinessId}/appointments`, apt.id), updated);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}/appointments/${apt.id}`);
          throw err;
        }
      }

      // Update the visible agenda only after Firestore confirms the change.
      setAppointments((prev) => prev.map((a) => (a.id === apt.id ? updated : a)));
    },
    [currentBusinessId, user, rawAppointments, staff, activeSingleBranch, resources]
  );

  const deleteAppointment = useCallback(
    async (id: string) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      if (user && currentBusinessId) {
        try {
          await deleteDoc(doc(db, `businesses/${currentBusinessId}/appointments`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `businesses/${currentBusinessId}/appointments/${id}`);
          throw err;
        }
      }
      // Remove the appointment locally only after Firestore confirms deletion.
      setAppointments((prev) => prev.filter((a) => a.id !== id));
    },
    [currentBusinessId, user]
  );

  const cancelAppointmentSeries = useCallback(
    async (seriesId: string, fromDate: string) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      if (!seriesId || !fromDate || fromDate.length !== 10) {
        throw new Error('No se pudo identificar la serie semanal que querés cancelar.');
      }
      const today = getTodayDateString();
      const effectiveFromDate = fromDate < today ? today : fromDate;
      const appointmentsSnapshot = await getDocs(query(
        collection(db, `businesses/${currentBusinessId}/appointments`),
        where('recurrenceSeriesId', '==', seriesId)
      ));
      const futureOccurrences = appointmentsSnapshot.docs.map((record) => record.data() as Appointment).filter(
        (appointment) =>
          appointment.date >= effectiveFromDate
          && appointment.status !== 'cancelado'
          && appointment.status !== 'completado'
      );
      try {
        const firstBatch = writeBatch(db);
        firstBatch.update(doc(db, `businesses/${currentBusinessId}/appointmentSeries`, seriesId), {
          active: false,
          updatedAt: today,
        });
        futureOccurrences.slice(0, 400).forEach((appointment) => {
          firstBatch.update(doc(db, `businesses/${currentBusinessId}/appointments`, appointment.id), {
            status: 'cancelado',
            updatedAt: today,
          });
        });
        await firstBatch.commit();
        for (let offset = 400; offset < futureOccurrences.length; offset += 400) {
          const batch = writeBatch(db);
          futureOccurrences.slice(offset, offset + 400).forEach((appointment) => {
            batch.update(doc(db, `businesses/${currentBusinessId}/appointments`, appointment.id), {
              status: 'cancelado',
              updatedAt: today,
            });
          });
          await batch.commit();
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `businesses/${currentBusinessId}/appointmentSeries/${seriesId}`);
        throw error;
      }
      setAppointments((previous) => previous.map((appointment) =>
        appointment.recurrenceSeriesId === seriesId
          && appointment.date >= effectiveFromDate
          && appointment.status !== 'completado'
          ? { ...appointment, status: 'cancelado', updatedAt: today }
          : appointment
      ));
    },
    [currentBusinessId, user, isProfessional]
  );

  const markAppointmentCompleted = useCallback(
    async (apt: Appointment, collectedRemaining: number, paymentMethod: Appointment['paymentMethod']) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const updatedApt: Appointment = {
        ...apt,
        status: 'completado',
        remainingBalance: Math.max(0, apt.remainingBalance - collectedRemaining),
        paymentMethod: paymentMethod,
        updatedAt: getTodayDateString(),
      };

      await updateAppointment(updatedApt);

      if (collectedRemaining > 0) {
        const cashId = createRecordId('csh');
        const mov: CashMovement = {
          id: cashId,
          businessId: currentBusinessId,
          branchId: apt.branchId || activeSingleBranch,
          date: apt.date,
          type: 'ingreso',
          category: 'saldo',
          amount: collectedRemaining,
          paymentMethod: paymentMethod,
          description: `Cobro turno ${apt.clientName} (${apt.serviceName})`,
          appointmentId: apt.id,
          createdAt: getTodayDateString(),
        };

        setCashMovements((prev) => [mov, ...prev]);

        if (user && currentBusinessId) {
          try {
            await setDoc(doc(db, `businesses/${currentBusinessId}/cashMovements`, cashId), mov);
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/cashMovements/${cashId}`);
          }
        }
      }

      // Update client visit statistics
      if (apt.clientId) {
        const client = clients.find((c) => c.id === apt.clientId);
        if (client) {
          const updatedClient: Client = {
            ...client,
            totalVisits: (client.totalVisits || 0) + 1,
            totalSpent: (client.totalSpent || 0) + apt.price,
            updatedAt: getTodayDateString(),
          };
          setClients((prev) => prev.map((c) => (c.id === client.id ? updatedClient : c)));
          if (user && currentBusinessId) {
            try {
              await setDoc(doc(db, `businesses/${currentBusinessId}/clients`, client.id), updatedClient);
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}/clients/${client.id}`);
            }
          }
        }
      }
    },
    [currentBusinessId, updateAppointment, user, clients, activeSingleBranch]
  );

  // Client actions
  const createClient = useCallback(
    async (cliData: Omit<Client, 'id' | 'businessId' | 'createdAt' | 'updatedAt' | 'totalVisits' | 'totalSpent'> & { idempotencyKey?: string }): Promise<string> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const cleanName = (cliData.name || '').trim();
      const cleanPhone = (cliData.phone || '').trim();
      const cleanDigits = cleanPhone.replace(/\D/g, '');

      // Check if client already exists (case-insensitive name or exact digits match)
      const existing = clients.find((c) => {
        const cName = (c.name || '').trim().toLowerCase();
        if (cleanName && cName === cleanName.toLowerCase()) return true;
        if (cleanDigits && cleanDigits.length >= 6) {
          const cDigits = (c.phone || '').replace(/\D/g, '');
          const cWaDigits = ((c as any).whatsapp || '').replace(/\D/g, '');
          if (cDigits && cDigits === cleanDigits) return true;
          if (cWaDigits && cWaDigits === cleanDigits) return true;
        }
        return false;
      });

      if (existing) {
        // Return existing client ID to avoid duplicates
        return existing.id;
      }

      const id = cliData.idempotencyKey || createRecordId('cli');
      const { idempotencyKey: _idempotencyKey, ...clientData } = cliData;
      const today = getTodayDateString();
      const newClient: Client = {
        ...clientData,
        id,
        businessId: currentBusinessId,
        totalVisits: 0,
        totalSpent: 0,
        createdAt: today,
        updatedAt: today,
      };

      const cleanClient: Client = JSON.parse(JSON.stringify(newClient));

      if (user && currentBusinessId) {
        try {
          // A retry from the same appointment form reuses this client document ID.
          // Await the cloud write before reporting success or updating local state.
          await withCloudWriteTimeout(setDoc(doc(db, `businesses/${currentBusinessId}/clients`, id), cleanClient), 'el cliente');
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/clients/${id}`);
          throw err;
        }
      }

      setClients((prev) => {
        if (prev.some((c) => c.id === id)) return prev;
        const nextClients = [cleanClient, ...prev];
        try {
          const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.clients = nextClients;
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(parsed));
          }
        } catch (e) {
          console.warn('Sync client create to localStorage failed', e);
        }
        return nextClients;
      });
      return id;
    },
    [currentBusinessId, user, clients]
  );

  const createTreatmentRecord = useCallback(
    async (record: Omit<TreatmentRecord, 'id' | 'businessId' | 'createdAt'> & { idempotencyKey?: string }): Promise<string> => {
      requireCloudSession(user, currentBusinessId);
      if (!record.clientId || !record.professionalId || !record.professionalName.trim() || !record.treatmentName.trim()) {
        throw new Error('Completá la profesional y el tratamiento antes de guardar.');
      }
      const id = record.idempotencyKey || createRecordId('treat');
      const { idempotencyKey: _idempotencyKey, ...recordData } = record;
      // setDoc con el mismo ID es idempotente: evita una lectura previa que podía
      // dejar el formulario esperando y permite reintentar sin duplicar sesiones.
      const newRecord: TreatmentRecord = {
        ...recordData,
        id,
        businessId: currentBusinessId,
        date: record.date || getTodayDateString(),
        professionalName: record.professionalName.trim(),
        treatmentName: record.treatmentName.trim(),
        zones: (record.zones || '').trim(),
        observations: (record.observations || '').trim(),
        createdAt: new Date().toISOString(),
      };
      const cleanRecord = JSON.parse(JSON.stringify(newRecord)) as TreatmentRecord;
      try {
        await withCloudWriteTimeout(setDoc(doc(db, `businesses/${currentBusinessId}/treatmentRecords`, id), cleanRecord), 'la sesión de tratamiento');
        return id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/treatmentRecords/${id}`);
        throw err;
      }
    },
    [currentBusinessId, user]
  );

  const updateClient = useCallback(
    async (cli: Client) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const updated: Client = {
        ...cli,
        updatedAt: getTodayDateString(),
      };
      const cleanClient: Client = JSON.parse(JSON.stringify(updated));

      if (user && currentBusinessId) {
        try {
          await withCloudWriteTimeout(setDoc(doc(db, `businesses/${currentBusinessId}/clients`, cleanClient.id), cleanClient), 'la ficha del cliente');
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}/clients/${cleanClient.id}`);
          throw err;
        }
      }

      // Keep the local list and offline cache aligned with the confirmed cloud write.
      setClients((prev) => {
        const nextClients = prev.map((c) => (c.id === cleanClient.id ? cleanClient : c));
        try {
          const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.clients = nextClients;
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(parsed));
          }
        } catch (e) {
          console.warn('Sync client update to localStorage failed', e);
        }
        return nextClients;
      });
    },
    [currentBusinessId, user]
  );

  const deleteClient = useCallback(
    async (id: string, deleteTreatmentHistory: boolean = false) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const linkedTreatmentRecords = treatmentRecords.filter((record) => record.clientId === id);

      if (linkedTreatmentRecords.length > 0 && !deleteTreatmentHistory) {
        throw new Error('Esta ficha tiene sesiones en su historial. Elegí «Eliminar ficha y su historial» si realmente querés borrar también esas sesiones.');
      }
      if (linkedTreatmentRecords.length > 499) {
        throw new Error('Esta ficha tiene demasiadas sesiones para eliminarlas en una sola operación. Contactá a Iris para realizar una eliminación segura.');
      }

      try {
        // Delete the client and its treatment records atomically so a failure
        // never leaves a partially deleted history.
        const batch = writeBatch(db);
        linkedTreatmentRecords.forEach((record) => {
          batch.delete(doc(db, `businesses/${currentBusinessId}/treatmentRecords`, record.id));
        });
        batch.delete(doc(db, `businesses/${currentBusinessId}/clients`, id));
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, `businesses/${currentBusinessId}/clients/${id}`);
      }

      // Only update the local view after Firestore confirms the deletion.
      setClients((prev) => {
        const nextClients = prev.filter((c) => c.id !== id);
        try {
          const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.clients = nextClients;
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(parsed));
          }
        } catch (e) {
          console.warn('Sync client delete to localStorage failed', e);
        }
        return nextClients;
      });
      if (linkedTreatmentRecords.length > 0) {
        setTreatmentRecords((prev) => prev.filter((record) => record.clientId !== id));
      }
    },
    [currentBusinessId, user, treatmentRecords]
  );

  // Service actions
  const createService = useCallback(
    async (srvData: Omit<Service, 'id' | 'businessId' | 'createdAt'>): Promise<string> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const id = createRecordId('srv');
      const today = getTodayDateString();
      const newService: Service = {
        ...srvData,
        id,
        businessId: currentBusinessId,
        createdAt: today,
      };

      if (user && currentBusinessId) {
        try {
          await withCloudWriteTimeout(setDoc(doc(db, `businesses/${currentBusinessId}/services`, id), newService), 'el tratamiento');
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/services/${id}`);
          throw err;
        }
      }
      setServices((prev) => [newService, ...prev]);
      return id;
    },
    [currentBusinessId, user]
  );
  const updateService = useCallback(
    async (srv: Service) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      if (user && currentBusinessId) {
        try {
          await withCloudWriteTimeout(setDoc(doc(db, `businesses/${currentBusinessId}/services`, srv.id), srv), 'los cambios del tratamiento');
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}/services/${srv.id}`);
          throw err;
        }
      }
      // Reflect the change locally only after Firestore confirms the write.
      setServices((prev) => prev.map((s) => (s.id === srv.id ? srv : s)));
    },
    [currentBusinessId, user]
  );

  const deleteService = useCallback(
    async (id: string) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      if (user && currentBusinessId) {
        try {
          await deleteDoc(doc(db, `businesses/${currentBusinessId}/services`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `businesses/${currentBusinessId}/services/${id}`);
          throw err;
        }
      }
      setServices((prev) => prev.filter((s) => s.id !== id));
    },
    [currentBusinessId, user]
  );

  // Staff actions
  const createStaff = useCallback(
    async (stfData: Omit<StaffMember, 'id' | 'businessId' | 'createdAt'>): Promise<string> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const id = createRecordId('stf');
      const today = getTodayDateString();
      const rawStaff: StaffMember = normalizeStaffMember({
        ...stfData,
        id,
        businessId: currentBusinessId,
        createdAt: today,
      });
      const cleanStaff: StaffMember = JSON.parse(JSON.stringify(rawStaff));

      setStaff((prev) => {
        const nextStaff = [cleanStaff, ...prev];
        try {
          const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.staff = nextStaff;
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(parsed));
          }
        } catch (e) {
          console.warn('Sync staff create to localStorage failed', e);
        }
        return nextStaff;
      });

      if (user && currentBusinessId) {
        try {
          await setDoc(doc(db, `businesses/${currentBusinessId}/staff`, id), cleanStaff);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/staff/${id}`);
        }
      }
      return id;
    },
    [currentBusinessId, user]
  );

  const updateStaff = useCallback(
    async (stf: StaffMember) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const cleanStaff: StaffMember = JSON.parse(JSON.stringify(normalizeStaffMember(stf)));
      setStaff((prev) => {
        const nextStaff = prev.map((s) => (s.id === cleanStaff.id ? cleanStaff : s));
        try {
          const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.staff = nextStaff;
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(parsed));
          }
        } catch (e) {
          console.warn('Sync staff update to localStorage failed', e);
        }
        return nextStaff;
      });

      if (user && currentBusinessId) {
        try {
          await setDoc(doc(db, `businesses/${currentBusinessId}/staff`, cleanStaff.id), cleanStaff);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}/staff/${cleanStaff.id}`);
        }
      }
    },
    [currentBusinessId, user]
  );

  const deleteStaff = useCallback(
    async (id: string) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      setStaff((prev) => {
        const nextStaff = prev.filter((s) => s.id !== id);
        try {
          const stored = localStorage.getItem(LOCAL_STORAGE_KEY);
          if (stored) {
            const parsed = JSON.parse(stored);
            parsed.staff = nextStaff;
            localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(parsed));
          }
        } catch (e) {
          console.warn('Sync staff delete to localStorage failed', e);
        }
        return nextStaff;
      });

      if (user && currentBusinessId) {
        try {
          await deleteDoc(doc(db, `businesses/${currentBusinessId}/staff`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `businesses/${currentBusinessId}/staff/${id}`);
        }
      }
    },
    [currentBusinessId, user]
  );

  // Cash movement actions
  const createCashMovement = useCallback(
    async (movData: Omit<CashMovement, 'id' | 'businessId' | 'createdAt'> & { idempotencyKey?: string }): Promise<string> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const id = movData.idempotencyKey || createRecordId('csh');
      const { idempotencyKey: _idempotencyKey, ...movementData } = movData;
      const today = getTodayDateString();
      const targetBranch: BranchId = movementData.branchId || activeSingleBranch;
      const newMovement: CashMovement = JSON.parse(
        JSON.stringify({
          ...movementData,
          id,
          businessId: currentBusinessId,
          branchId: targetBranch,
          date: movData.date || today,
          amount: Number(movData.amount || 0),
          paymentMethod: movData.paymentMethod || 'efectivo',
          description: (movData.description || '').trim() || (movData.type === 'gasto' ? 'Gasto registrado' : 'Ingreso registrado'),
          createdAt: today,
        })
      );

      if (user && currentBusinessId) {
        try {
          await setDoc(doc(db, `businesses/${currentBusinessId}/cashMovements`, id), newMovement);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/cashMovements/${id}`);
          throw err;
        }
      }

      setCashMovements((prev) => {
        if (prev.some((m) => m.id === id)) return prev;
        return [newMovement, ...prev];
      });

      if (selectedBranch !== 'ambas' && targetBranch !== selectedBranch) {
        setSelectedBranch(targetBranch);
      }

      return id;
    },
    [currentBusinessId, user, selectedBranch, activeSingleBranch, setSelectedBranch]
  );

  const deleteCashMovement = useCallback(
    async (id: string) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      setCashMovements((prev) => prev.filter((m) => m.id !== id));
      if (user && currentBusinessId) {
        try {
          await deleteDoc(doc(db, `businesses/${currentBusinessId}/cashMovements`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `businesses/${currentBusinessId}/cashMovements/${id}`);
        }
      }
    },
    [currentBusinessId, user]
  );

  // Gift Card actions
  const createGiftCard = useCallback(
    async (
      gcData: Omit<GiftCard, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>,
      registerCashMovement: boolean = true
    ): Promise<string> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const id = createRecordId('gc');
      const today = getTodayDateString();
      const randomSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const code = gcData.code && gcData.code.trim().length > 0 ? gcData.code.trim().toUpperCase() : `SOHAM-${randomSuffix}`;

      const newCard: GiftCard = {
        ...gcData,
        id,
        businessId: currentBusinessId,
        code,
        status: gcData.status || 'activa',
        issueDate: gcData.issueDate || today,
        createdAt: today,
        updatedAt: today,
      };

      setRawGiftCards((prev) => [newCard, ...prev]);

      if (user && currentBusinessId) {
        try {
          const sanitized = JSON.parse(JSON.stringify(newCard));
          await setDoc(doc(db, `businesses/${currentBusinessId}/giftCards`, id), sanitized);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/giftCards/${id}`);
        }
      }

      // Automatically register cash movement if requested and amount exists
      if (registerCashMovement && (newCard.amount || 0) > 0) {
        const branchForCash: BranchId =
          newCard.branchId === 'sucursal_1' || newCard.branchId === 'sucursal_2'
            ? newCard.branchId
            : activeSingleBranch;
        await createCashMovement({
          date: today,
          branchId: branchForCash,
          type: 'ingreso',
          category: 'otro',
          amount: newCard.amount || 0,
          paymentMethod: newCard.paymentMethod,
          description: `Venta Gift Card ${code} (${newCard.recipientName} - De: ${newCard.buyerName})`,
          giftCardId: id,
        });
      }

      return id;
    },
    [currentBusinessId, user, activeSingleBranch, createCashMovement]
  );

  const redeemGiftCard = useCallback(
    async (
      codeToRedeem: string,
      redemptionData: { staffId?: string; staffName?: string; branchId: BranchId; notes?: string }
    ): Promise<{ success: boolean; giftCard: GiftCard }> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const cleanCode = codeToRedeem.trim().toUpperCase();
      const targetCard = rawGiftCards.find(
        (c) => c.code.trim().toUpperCase() === cleanCode
      );

      if (!targetCard) {
        throw new Error(`No se encontró ningún voucher con el código "${cleanCode}". Verificá que esté bien escrito.`);
      }

      if (targetCard.status === 'canjeada') {
        const branchName = targetCard.redeemedBranchId === 'sucursal_2' ? 'Soham Rioja' : 'Soham Montevideo';
        throw new Error(`¡Este voucher ya fue canjeado! Fecha: ${targetCard.redeemedDate || 'anteriormente'} en ${branchName}. No puede ser utilizado nuevamente.`);
      }

      if (targetCard.status === 'vencida') {
        throw new Error(`Este voucher se encuentra marcado como vencido (fecha de vencimiento: ${targetCard.expiryDate || 'N/A'}).`);
      }

      if (targetCard.branchId !== 'ambas' && targetCard.branchId !== redemptionData.branchId) {
        const validBranchName =
          targetCard.branchId === 'sucursal_2' ? 'Soham Rioja' : 'Soham Montevideo';
        throw new Error(
          `Este voucher es válido únicamente en ${validBranchName}. Cambiá la sucursal de atención para canjearlo.`
        );
      }

      const today = getTodayDateString();
      const updatedCard: GiftCard = {
        ...targetCard,
        status: 'canjeada',
        redeemedDate: today,
        redeemedBranchId: redemptionData.branchId,
        redeemedStaffId: redemptionData.staffId || '',
        redeemedStaffName: redemptionData.staffName || '',
        redeemedNotes: redemptionData.notes || '',
        updatedAt: today,
      };

      setRawGiftCards((prev) => prev.map((c) => (c.id === targetCard.id ? updatedCard : c)));

      if (user && currentBusinessId) {
        try {
          const sanitized = JSON.parse(JSON.stringify(updatedCard));
          await setDoc(doc(db, `businesses/${currentBusinessId}/giftCards`, targetCard.id), sanitized);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}/giftCards/${targetCard.id}`);
        }
      }

      return { success: true, giftCard: updatedCard };
    },
    [rawGiftCards, currentBusinessId, user]
  );

  const deleteGiftCard = useCallback(
    async (id: string) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      setRawGiftCards((prev) => prev.filter((c) => c.id !== id));
      if (user && currentBusinessId) {
        try {
          await deleteDoc(doc(db, `businesses/${currentBusinessId}/giftCards`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `businesses/${currentBusinessId}/giftCards/${id}`);
        }
      }
    },
    [currentBusinessId, user]
  );

  // Resource actions (Cabinas & Equipos)
  const createResource = useCallback(
    async (resData: Omit<Resource, 'id' | 'businessId' | 'createdAt'>): Promise<string> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      const id = createRecordId('res');
      const today = getTodayDateString();
      const newResource: Resource = {
        ...resData,
        id,
        businessId: currentBusinessId,
        createdAt: today,
      };

      setResources((prev) => [newResource, ...prev]);

      if (user && currentBusinessId) {
        try {
          const sanitized = JSON.parse(JSON.stringify(newResource));
          await setDoc(doc(db, `businesses/${currentBusinessId}/resources`, id), sanitized);
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `businesses/${currentBusinessId}/resources/${id}`);
        }
      }
      return id;
    },
    [currentBusinessId, user]
  );

  const updateResource = useCallback(
    async (res: Resource) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      setResources((prev) => prev.map((r) => (r.id === res.id ? res : r)));
      if (user && currentBusinessId) {
        try {
          const sanitized = JSON.parse(JSON.stringify(res));
          await setDoc(doc(db, `businesses/${currentBusinessId}/resources`, res.id), sanitized);
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}/resources/${res.id}`);
        }
      }
    },
    [currentBusinessId, user]
  );

  const deleteResource = useCallback(
    async (id: string) => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      requireCloudSession(user, currentBusinessId);
      setResources((prev) => prev.filter((r) => r.id !== id));
      if (user && currentBusinessId) {
        try {
          await deleteDoc(doc(db, `businesses/${currentBusinessId}/resources`, id));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `businesses/${currentBusinessId}/resources/${id}`);
        }
      }
    },
    [currentBusinessId, user]
  );

  // Reset base business settings without re-injecting sample records
  const resetToSampleData = useCallback(async () => {      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
    requireCloudSession(user, currentBusinessId);
    const cleanBiz = getDefaultBusiness(user.uid, 'Tu Agenda Lista');
    cleanBiz.id = currentBusinessId;
    cleanBiz.cleanStartVersion = CLEAN_START_VERSION;
    try {
      await setDoc(doc(db, 'businesses', currentBusinessId), cleanBiz, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `businesses/${currentBusinessId}`);
    }
    setBusiness(cleanBiz);
  }, [currentBusinessId, user]);

  // Export to Excel / CSV with UTF-8 BOM and branch filter support
  const exportAppointmentsToCSV = useCallback(
    (dateFilter?: string, branchFilter?: StaffBranchScope) => {
      const effectiveBranch = branchFilter || selectedBranch;
      let toExport =
        effectiveBranch === 'ambas'
          ? [...rawAppointments]
          : rawAppointments.filter((a) => (a.branchId || 'sucursal_1') === effectiveBranch);
      if (dateFilter) {
        toExport = toExport.filter((a) => a.date === dateFilter);
      }
      toExport.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));

      const headers = [
        'Fecha',
        'Hora',
        'Sucursal',
        'Cliente',
        'Teléfono',
        'Servicio',
        'Duración (min)',
        'Profesional',
        'Precio',
        'Seña',
        'Saldo Pendiente',
        'Estado',
        'Medio de Pago',
        'Notas',
      ];

      const rows = toExport.map((apt) => {
        const branchLabel = apt.branchId === 'sucursal_2' ? 'Soham Rioja' : 'Soham Montevideo';
        return [
          `"${apt.date}"`,
          `"${apt.time}"`,
          `"${branchLabel}"`,
          `"${apt.clientName.replace(/"/g, '""')}"`,
          `"${apt.clientPhone.replace(/"/g, '""')}"`,
          `"${apt.serviceName.replace(/"/g, '""')}"`,
          apt.durationMinutes,
          `"${apt.staffName.replace(/"/g, '""')}"`,
          apt.price,
          apt.depositAmount,
          apt.remainingBalance,
          `"${apt.status}"`,
          `"${apt.paymentMethod}"`,
          `"${(apt.notes || '').replace(/"/g, '""')}"`,
        ];
      });

      const branchSuffix =
        effectiveBranch === 'sucursal_1'
          ? 'Montevideo'
          : effectiveBranch === 'sucursal_2'
          ? 'Rioja'
          : 'Ambas_Sucursales';
      const csvContent = '\uFEFF' + [headers.join(';'), ...rows.map((e) => e.join(';'))].join('\r\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('download', `Tu_Agenda_Lista_${branchSuffix}_${dateFilter || 'completa'}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);
    },
    [rawAppointments, selectedBranch]
  );

  // Create a complete, server-fresh backup of the business collections.
  const exportCompleteBackup = useCallback(async (): Promise<Record<string, unknown>> => {
    if (!user || !isAdmin || isProfessional) {
      throw new Error('Solo la cuenta administradora puede generar el respaldo completo.');
    }
    if (hasFirestoreError) {
      throw new Error('La agenda informa un problema de sincronización. No se generó el respaldo para evitar una copia incompleta.');
    }
    const collectionNames = [
      'clients', 'services', 'staff', 'appointments', 'appointmentSeries',
      'cashMovements', 'giftCards', 'resources', 'treatmentRecords',
    ] as const;
    const businessRef = doc(db, 'businesses', currentBusinessId);
    const publicProfileRef = doc(db, `businesses/${currentBusinessId}/publicInfo/profile`);
    const [businessSnapshot, publicProfileSnapshot, ...snapshots] = await Promise.all([
      getDocFromServer(businessRef),
      getDocFromServer(publicProfileRef),
      ...collectionNames.map((name) => getDocsFromServer(collection(db, `businesses/${currentBusinessId}/${name}`))),
    ]);
    if (!businessSnapshot.exists()) throw new Error('No se encontró el registro principal del negocio en el servidor.');
    // Payment credentials must never be copied into a downloadable backup.
    // The owner can re-enter the Mercado Pago access token after a future restore.
    const businessData = businessSnapshot.data() || {};
    const { mercadoPagoAccessToken: _excludedMercadoPagoAccessToken, ...safeBusinessData } = businessData;
    const collections: Record<string, unknown[]> = {};
    collectionNames.forEach((name, index) => {
      collections[name] = snapshots[index].docs.map((record) => ({ ...record.data(), id: record.id }));
    });
    const counts = Object.fromEntries(collectionNames.map((name) => [name, collections[name].length]));
    return {
      schema: 'TuAgendaLista_FullBackup',
      version: 1,
      generatedAt: new Date().toISOString(),
      source: 'Firestore server read',
      businessId: currentBusinessId,
      userEmail: user.email || '',
      business: { ...safeBusinessData, id: businessSnapshot.id },
      publicInfoProfile: publicProfileSnapshot.exists()
        ? { ...publicProfileSnapshot.data(), id: publicProfileSnapshot.id }
        : null,
      collections,
      counts,
      security: { paymentAccessTokenIncluded: false, note: 'Por seguridad, el token de acceso de Mercado Pago no se incluye; debe configurarse nuevamente si se restaura el negocio.' },
      note: 'Incluye las colecciones originales del negocio. Las vistas professional* se regeneran desde clients, staff y appointments; no son datos maestros. La restauración todavía requiere una herramienta específica y una prueba controlada.',
    };
  }, [user, isAdmin, isProfessional, hasFirestoreError, currentBusinessId]);

  // Export full business configuration (White-Label multi-client JSON)
  const exportBusinessConfiguration = useCallback((): BusinessConfigExport => {
    return {
      version: '2.0',
      schema: 'TuAgendaLista_Config',
      exportedAt: new Date().toISOString(),
      business: {
        name: business?.name || 'Tu Agenda Lista',
        category: business?.category || 'Centro de Estética & Belleza',
        phone: business?.phone || '',
        phoneCountryPrefix: business?.phoneCountryPrefix || '+54',
        address: business?.address || '',
        currency: business?.currency || '$',
        cbuAlias: business?.cbuAlias || '',
        mercadoPagoAccessToken: business?.mercadoPagoAccessToken || '',
        mercadoPagoAlias: business?.mercadoPagoAlias || '',
        mercadoPagoCvu: business?.mercadoPagoCvu || '',
        branchSettings: business?.branchSettings,
        defaultDepositPercentage: business?.defaultDepositPercentage || 30,
        defaultSlotMinutes: business?.defaultSlotMinutes || 30,
        openingHour: business?.openingHour || '08:00',
        closingHour: business?.closingHour || '20:00',
        themeColor: business?.themeColor || '#D4AF37',
        themeName: business?.themeName || 'Oro Metálico & Obsidian (Oficial)',
      },
      colors: {
        primary: business?.themeColor || '#D4AF37',
        themeName: business?.themeName || 'Oro Metálico & Obsidian (Oficial)',
        palette: [
          business?.themeColor || '#D4AF37',
          '#2563eb',
          '#059669',
          '#ec4899',
          '#7c3aed',
          '#334155',
        ],
      },
      services: services.map((s) => ({
        id: s.id,
        name: s.name,
        category: s.category,
        durationMinutes: s.durationMinutes,
        price: s.price,
        description: s.description,
        color: s.color,
        active: s.active,
      })),
      staff: sortedStaff.map((st) => ({
        id: st.id,
        name: st.name,
        role: st.role,
        phone: st.phone,
        color: st.color,
        branchId: st.branchId,
        commissionPercentage: st.commissionPercentage,
        workingDays: st.workingDays,
        workingHoursStart: st.workingHoursStart,
        workingHoursEnd: st.workingHoursEnd,
        daySchedules: st.daySchedules,
        blockedDates: st.blockedDates,
        active: st.active,
      })),
      license: {
        developer: 'Iris Quiroz',
        type: 'SaaS Multi-Cliente PRO',
        status: 'ACTIVE_VERIFIED',
        protected: true,
      },
    };
  }, [business, services, sortedStaff]);

  // Import full business configuration (White-Label multi-client JSON)
  const importBusinessConfiguration = useCallback(
    async (imported: BusinessConfigExport): Promise<{ servicesCount: number; staffCount: number }> => {
      if (isProfessional) throw new Error('La cuenta de profesionales solo puede registrar tratamientos.');
      if (!imported || !imported.business) {
        throw new Error('El archivo JSON no tiene un formato válido de configuración.');
      }

      const today = getTodayDateString();
      const updatedBusiness: Business = {
        ...(business || getDefaultBusiness(user ? user.uid : 'local_owner')),
        name: imported.business.name || 'Tu Agenda Lista',
        category: imported.business.category || 'Centro de Estética & Belleza',
        phone: imported.business.phone || '',
        phoneCountryPrefix: imported.business.phoneCountryPrefix || '+54',
        address: imported.business.address || '',
        currency: imported.business.currency || '$',
        cbuAlias: imported.business.cbuAlias || '',
        mercadoPagoAccessToken: imported.business.mercadoPagoAccessToken || '',
        mercadoPagoAlias: imported.business.mercadoPagoAlias || imported.business.cbuAlias || '',
        mercadoPagoCvu: imported.business.mercadoPagoCvu || '',
        defaultDepositPercentage: imported.business.defaultDepositPercentage || 30,
        defaultSlotMinutes: imported.business.defaultSlotMinutes || 30,
        openingHour: imported.business.openingHour || '08:00',
        closingHour: imported.business.closingHour || '20:00',
        themeColor: imported.business.themeColor || imported.colors?.primary || '#D4AF37',
        themeName: imported.business.themeName || imported.colors?.themeName || 'Oro Metálico & Obsidian (Oficial)',
        developerName: 'Iris Quiroz',
        tagline: 'Desarrollado por Iris Quiroz',
        updatedAt: today,
      };

      const newServices: Service[] = (imported.services || []).map((s, idx) => ({
        id: s.id || `srv_${Date.now()}_${idx}`,
        businessId: currentBusinessId,
        name: s.name,
        category: s.category || 'General',
        durationMinutes: Number(s.durationMinutes) || 30,
        price: Number(s.price) || 0,
        description: s.description || '',
        color: s.color || '#3b82f6',
        active: s.active !== false,
        createdAt: today,
      }));

      const newStaff: StaffMember[] = (imported.staff || []).map((st, idx) =>
        normalizeStaffMember({
          id: st.id || `stf_${Date.now()}_${idx}`,
          businessId: currentBusinessId,
          name: st.name,
          role: st.role || 'Especialista',
          phone: st.phone || '',
          color: st.color || '#0284c7',
          branchId: st.branchId || 'ambas',
          commissionPercentage: st.commissionPercentage,
          workingDays: Array.isArray(st.workingDays) ? st.workingDays : [],
          workingHoursStart: st.workingHoursStart || '',
          workingHoursEnd: st.workingHoursEnd || '',
          daySchedules: st.daySchedules,
          blockedDates: Array.isArray(st.blockedDates) ? st.blockedDates : [],
          active: st.active !== false,
          createdAt: today,
        })
      );

      setBusiness(updatedBusiness);
      if (newServices.length > 0) setServices(newServices);
      if (newStaff.length > 0) setStaff(newStaff);

      if (user && currentBusinessId) {
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'businesses', currentBusinessId), updatedBusiness, { merge: true });
          newServices.forEach((s) => batch.set(doc(db, `businesses/${currentBusinessId}/services`, s.id), s));
          newStaff.forEach((st) => batch.set(doc(db, `businesses/${currentBusinessId}/staff`, st.id), st));
          await batch.commit();
        } catch (err) {
          console.error('Error writing imported config to firestore', err);
        }
      }

      return {
        servicesCount: newServices.length,
        staffCount: newStaff.length,
      };
    },
    [business, currentBusinessId, user]
  );

  const value = {
    user,
    isProfessional,
    isAdmin,
    authLoading,
    isDemoMode,
    business,
    clients,
    services,
    staff: sortedStaff,
    appointments,
    allAppointments: rawAppointments,
    cashMovements,
    allCashMovements: rawCashMovements,
    giftCards,
    allGiftCards: rawGiftCards,
    resources,
    selectedBranch,
    activeSingleBranch,
    setSelectedBranch,
    branches: BRANCHES,
    isLoadingData,
    hasFirestoreError,
    recurringSeriesWarning,
    unreadRemindersCount,
    upcomingTodayAppointments,
    loginWithGoogle,
    logoutUser,
    enableDemoMode,
    updateBusiness,
    updateWhatsAppReminderTemplate,
    createAppointment,
    updateAppointment,
    deleteAppointment,
    cancelAppointmentSeries,
    markAppointmentCompleted,
    createClient,
    treatmentRecords,
    createTreatmentRecord,
    updateClient,
    deleteClient,
    createService,
    updateService,
    deleteService,
    createStaff,
    updateStaff,
    deleteStaff,
    createCashMovement,
    deleteCashMovement,
    createGiftCard,
    redeemGiftCard,
    deleteGiftCard,
    createResource,
    updateResource,
    deleteResource,
    resetToSampleData,
    exportAppointmentsToCSV,
    exportCompleteBackup,
    exportBusinessConfiguration,
    importBusinessConfiguration,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
}