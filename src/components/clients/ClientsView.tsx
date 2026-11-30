import React, { useState } from 'react';
import {
  Search,
  Plus,
  User,
  Phone,
  Mail,
  Calendar,
  MessageCircle,
  Eye,
  FileText,
  DollarSign,
  Edit2,
  Trash2,
  Building2,
  Users,
  AlertTriangle,
} from 'lucide-react';
import { Client, Appointment } from '../../types';
import { useApp } from '../../context/AppContext';
import { formatCurrency, cleanPhoneForWhatsApp } from '../../utils/formatters';
import { ClientModal } from './ClientModal';
import { ClientDetailDrawer } from './ClientDetailDrawer';

interface ClientsViewProps {
  onSelectAppointment: (appointment: Appointment) => void;
  onNewAppointmentForClient?: (clientId: string) => void;
}

export function ClientsView({ onSelectAppointment, onNewAppointmentForClient }: ClientsViewProps) {
  const { clients, allAppointments, treatmentRecords, deleteClient, business, isProfessional } = useApp();
  const [searchTerm, setSearchTerm] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [clientToEdit, setClientToEdit] = useState<Client | null>(null);
  const [selectedClientForDrawer, setSelectedClientForDrawer] = useState<Client | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingClientId, setDeletingClientId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<{ clientId: string; message: string } | null>(null);

  const filteredClients = clients.filter((c) => {
    const term = searchTerm.toLowerCase();
    const phoneWa = `${c.phone || ''} ${c.whatsapp || ''}`.toLowerCase();
    return (
      c.name.toLowerCase().includes(term) ||
      (c.notes && c.notes.toLowerCase().includes(term)) ||
      (!isProfessional && (phoneWa.includes(term) || (c.email && c.email.toLowerCase().includes(term))))
    );
  });

  const handleDeleteClient = async (client: Client, deleteTreatmentHistory: boolean = false) => {
    if (deletingClientId) return;
    setDeletingClientId(client.id);
    setDeleteError(null);
    try {
      await deleteClient(client.id, deleteTreatmentHistory);
      setConfirmDeleteId(null);
    } catch (error) {
      const rawMessage = error instanceof Error ? error.message : String(error);
      let detail = rawMessage;
      try {
        const parsed = JSON.parse(rawMessage);
        if (typeof parsed.error === 'string') detail = parsed.error;
      } catch {
        // Keep the original message when it is not structured.
      }
      if (detail.includes('permission-denied')) {
        setDeleteError({ clientId: client.id, message: 'La cuenta no tiene permiso para eliminar esta ficha. Avisale a Iris para revisar el acceso.' });
      } else if (detail.includes('unavailable') || detail.includes('offline') || detail.includes('network')) {
        setDeleteError({ clientId: client.id, message: 'No se pudo conectar. Revisá internet e intentá nuevamente. La ficha sigue guardada.' });
      } else {
        setDeleteError({ clientId: client.id, message: 'No se pudo eliminar la ficha. No se borraron los datos. Intentá nuevamente y, si continúa, avisale a Iris.' });
      }
    } finally {
      setDeletingClientId(null);
    }
  };

  return (
    <div className="space-y-5 max-w-7xl mx-auto text-[#0F172A]">
      {/* Top action bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 bg-white p-5 sm:p-6 rounded-2xl border-2 border-slate-200 shadow-2xs">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-xl font-black text-[#0F172A] tracking-tight">Directorio de Clientes</h2>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-blue-100 text-[#1E3A8A]">
              {clients.length} {clients.length === 1 ? 'cliente' : 'clientes'}
            </span>
            <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 flex items-center gap-1 border border-slate-200">
              <Building2 className="w-3 h-3 text-[#1E3A8A]" />
              <span>Base compartida: Soham Montevideo & Rioja</span>
            </span>
          </div>
          <p className="text-xs text-slate-600 font-medium mt-1">
            {isProfessional
              ? 'Consulta fichas compartidas y registra las sesiones de tratamiento realizadas.'
              : 'Gestión independiente de clientes: agrega, edita, consulta y busca clientes sin necesidad de agendar un turno.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3.5" />
            <input
              type="text"
              placeholder={isProfessional ? "Buscar por nombre..." : "Buscar por nombre, teléfono..."}
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full text-xs pl-9 pr-3 py-2.5 rounded-xl border-2 border-slate-300 focus:border-[#1E3A8A] outline-none bg-slate-50 font-bold placeholder-slate-400 text-[#0F172A]"
            />
          </div>

          {!isProfessional && <button
            type="button"
            onClick={() => {
              setClientToEdit(null);
              setIsModalOpen(true);
            }}
            className="btn-registrar-cliente px-4 py-2.5 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-md border-2 transition-all shrink-0 cursor-pointer"
            style={{
              backgroundColor: '#1E3A8A',
              color: '#FFFFFF',
              borderColor: '#1E3A8A',
              opacity: 1,
            }}
          >
            <Plus className="w-4 h-4 stroke-[3]" style={{ color: '#FFFFFF', stroke: '#FFFFFF' }} />
            <span style={{ color: '#FFFFFF', opacity: 1 }}>Registrar cliente</span>
          </button>}
        </div>
      </div>

      {/* Clients Cards Grid */}
      {filteredClients.length === 0 ? (
        <div className="text-center py-16 bg-white rounded-2xl border-2 border-dashed border-slate-300 p-8">
          <Users className="w-12 h-12 text-slate-400 mx-auto mb-3" />
          <h3 className="font-black text-[#0F172A] text-base">
            {searchTerm ? 'No se encontraron clientes' : 'No hay clientes registrados'}
          </h3>
          <p className="text-xs text-slate-600 mt-1 max-w-sm mx-auto font-medium">
            {searchTerm
              ? 'No hay clientes que coincidan con la búsqueda. Intenta con otro nombre o teléfono.'
              : 'Agrega tu primer cliente al directorio para que esté disponible al agendar turnos.'}
          </p>
          {!searchTerm && !isProfessional && (
            <button
              onClick={() => {
                setClientToEdit(null);
                setIsModalOpen(true);
              }}
              className="btn-registrar-cliente mt-4 px-4 py-2.5 rounded-xl text-xs font-black inline-flex items-center gap-1.5 shadow-md border-2 cursor-pointer transition-all"
              style={{
                backgroundColor: '#1E3A8A',
                color: '#FFFFFF',
                borderColor: '#1E3A8A',
                opacity: 1,
              }}
            >
              <Plus className="w-4 h-4 stroke-[3]" style={{ color: '#FFFFFF', stroke: '#FFFFFF' }} />
              <span style={{ color: '#FFFFFF', opacity: 1 }}>Registrar cliente</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredClients.map((client) => {
            const rawWa = client.whatsapp || client.phone || '';
            const cleanWa = cleanPhoneForWhatsApp(rawWa);
            const linkedAppointments = (allAppointments || []).filter(
              (a) =>
                a.clientId === client.id ||
                a.clientName.trim().toLowerCase() === client.name.trim().toLowerCase()
            );
            const completedClientTurns = linkedAppointments.filter(
              (a) => a.status === 'completado'
            );
            const computedVisits = completedClientTurns.length || client.totalVisits || 0;
            const computedSpent =
              completedClientTurns.reduce((sum, a) => sum + (a.price || 0), 0) ||
              client.totalSpent ||
              0;
            const hasHistoryOrNotes =
              linkedAppointments.length > 0 || Boolean(client.notes?.trim());
            const clientTreatmentCount = treatmentRecords.filter((record) => record.clientId === client.id).length;

            return (
              <div
                key={client.id}
                className="bg-white rounded-2xl border-2 border-slate-200 p-5 shadow-2xs hover:shadow-md hover:border-[#1E3A8A] transition-all flex flex-col justify-between group text-[#0F172A]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div className="flex items-center gap-3">
                      <div className="w-11 h-11 rounded-2xl bg-blue-100 text-[#1E3A8A] flex items-center justify-center font-black text-base shadow-2xs group-hover:bg-[#1E3A8A] group-hover:text-white transition-colors">
                        {client.name.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <h4 className="font-black text-[#0F172A] text-base leading-tight">
                          {client.name}
                        </h4>
                        <div className="flex items-center gap-2 flex-wrap mt-0.5">
                          {!isProfessional && client.phone && (
                            <span className="text-xs text-slate-600 flex items-center gap-1 font-bold">
                              <Phone className="w-3 h-3 text-slate-400" />
                              <span>{client.phone}</span>
                            </span>
                          )}
                          {!isProfessional && cleanWa && (
                            <a
                              href={`https://wa.me/${cleanWa}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-[11px] font-black text-emerald-700 hover:text-emerald-900 flex items-center gap-0.5 hover:underline"
                              title="Abrir WhatsApp"
                            >
                              <MessageCircle className="w-3 h-3 text-emerald-600" />
                              <span>WhatsApp</span>
                            </a>
                          )}
                        </div>
                      </div>
                    </div>

                    {!isProfessional && <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setClientToEdit(client);
                          setIsModalOpen(true);
                        }}
                        className="p-1.5 hover:bg-slate-100 rounded-lg text-slate-500 hover:text-[#1E3A8A] transition-colors cursor-pointer"
                        title="Editar cliente"
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteError(null);
                          setConfirmDeleteId(confirmDeleteId === client.id ? null : client.id);
                        }}
                        className="p-1.5 bg-red-700 hover:bg-red-800 text-white rounded-lg transition-colors cursor-pointer shadow-xs border border-red-800"
                        title="Eliminar cliente"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>}
                  </div>

                  {!isProfessional && confirmDeleteId === client.id && (
                    <div className="mb-3 p-3 bg-rose-50 border-2 border-rose-400 rounded-xl space-y-2 animate-in fade-in">
                      <div className="flex items-start gap-2 text-xs text-[#0F172A]">
                        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                        <div>
                          <p className="font-black">
                            ¿Confirmás eliminar la ficha de {client.name}?
                          </p>
                          {hasHistoryOrNotes && (
                            <p className="text-[11px] font-bold text-rose-900 mt-0.5">
                              Atención: registra {linkedAppointments.length} turno(s) en agenda
                              {client.notes?.trim() ? ' y notas técnicas guardadas' : ''}.
                            </p>
                          )}
                          {clientTreatmentCount > 0 && (
                            <p className="text-[11px] font-bold text-red-900 mt-1">
                              Esta ficha tiene {clientTreatmentCount} sesión(es). Si confirmás «Eliminar ficha y su historial», también se borrarán esas sesiones de forma permanente.
                            </p>
                          )}
                        </div>
                      </div>
                      {deleteError?.clientId === client.id && (
                        <p role="alert" className="text-[11px] font-bold text-red-800">{deleteError.message}</p>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => { setConfirmDeleteId(null); setDeleteError(null); }}
                          disabled={deletingClientId === client.id}
                          className="px-3 py-1 rounded-lg bg-white hover:bg-slate-50 border-2 border-[#1E3A8A] text-[#1E3A8A] text-xs font-black cursor-pointer shadow-2xs transition-colors"
                        >
                          Cancelar
                        </button>
                        {clientTreatmentCount > 0 ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteClient(client, true)}
                            disabled={deletingClientId === client.id}
                            className="px-3 py-1 rounded-lg bg-red-700 hover:bg-red-800 active:bg-red-900 border border-red-800 text-white text-xs font-black cursor-pointer shadow-xs transition-colors"
                            title="Elimina la ficha y todas sus sesiones de tratamiento"
                          >
                            {deletingClientId === client.id ? 'Eliminando...' : `Eliminar ficha y ${clientTreatmentCount} sesión(es)`}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleDeleteClient(client)}
                            disabled={deletingClientId === client.id}
                            className="px-3 py-1 rounded-lg bg-red-700 hover:bg-red-800 active:bg-red-900 border border-red-800 text-white text-xs font-black cursor-pointer shadow-xs transition-colors"
                          >
                            {deletingClientId === client.id ? 'Eliminando...' : 'Confirmar'}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Contact info: Email */}
                  {!isProfessional && client.email && (
                    <p className="text-xs text-slate-600 flex items-center gap-1.5 mb-2 font-medium">
                      <Mail className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">{client.email}</span>
                    </p>
                  )}

                  {/* Notes / Observaciones preview */}
                  {client.notes ? (
                    <div className="text-xs text-slate-700 bg-slate-50 p-2.5 rounded-xl border border-slate-200 mb-3 italic font-medium line-clamp-2">
                      "{client.notes}"
                    </div>
                  ) : (
                    <div className="h-2" />
                  )}

                  {/* Stats */}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200 text-xs mb-3">
                    <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                      <span className="text-slate-500 block text-[10px] font-bold uppercase">Visitas</span>
                      <span className="font-black text-[#0F172A] text-sm">
                        {computedVisits} turnos
                      </span>
                    </div>
                    {!isProfessional && <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                      <span className="text-slate-500 block text-[10px] font-bold uppercase">Facturado</span>
                      <span className="font-black text-[#1E3A8A] text-sm">
                        {formatCurrency(computedSpent, business?.currency)}
                      </span>
                    </div>}
                  </div>
                </div>

                {/* Bottom actions */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setSelectedClientForDrawer(client)}
                    className="flex-1 py-2 px-3 rounded-xl bg-blue-50 hover:bg-blue-100 text-[#1E3A8A] text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer border border-blue-200"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Ver Ficha</span>
                  </button>
                  {!isProfessional && onNewAppointmentForClient && (
                    <button
                      type="button"
                      onClick={() => onNewAppointmentForClient(client.id)}
                      className="py-2 px-3 rounded-xl bg-[#1E3A8A] hover:bg-blue-900 text-white text-xs font-black flex items-center justify-center gap-1.5 transition-colors cursor-pointer shadow-2xs shrink-0"
                      title="Agendar turno para este cliente"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>+ Agendar</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal for creating/editing */}
      {!isProfessional && isModalOpen && (
        <ClientModal
          clientToEdit={clientToEdit}
          onClose={() => {
            setIsModalOpen(false);
            setClientToEdit(null);
          }}
          onSaved={() => {
            setIsModalOpen(false);
            setClientToEdit(null);
          }}
        />
      )}

      {/* Client Detail Drawer */}
      {selectedClientForDrawer && (
        <ClientDetailDrawer
          client={selectedClientForDrawer}
          onClose={() => setSelectedClientForDrawer(null)}
          onEditClient={(client) => {
            setSelectedClientForDrawer(null);
            setClientToEdit(client);
            setIsModalOpen(true);
          }}
          onSelectAppointment={(apt) => {
            setSelectedClientForDrawer(null);
            onSelectAppointment(apt);
          }}
          onNewAppointmentForClient={onNewAppointmentForClient}
        />
      )}
    </div>
  );
}
