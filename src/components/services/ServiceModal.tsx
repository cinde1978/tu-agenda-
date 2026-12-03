import React, { useState } from 'react';
import { X, Sparkles, Clock, DollarSign, Tag, Check } from 'lucide-react';
import { Service, SERVICE_CATEGORY_PRESETS } from '../../types';
import { useApp } from '../../context/AppContext';

interface ServiceModalProps {
  serviceToEdit?: Service | null;
  onClose: () => void;
  onSaved: (serviceId: string) => void;
}

const CATEGORIES: string[] = [...SERVICE_CATEGORY_PRESETS, 'Otro'];

const COLORS = [
  '#2563eb', // royal blue
  '#0284c7', // sky blue
  '#06b6d4', // cyan
  '#0d9488', // teal
  '#10b981', // emerald
  '#6366f1', // indigo
  '#8b5cf6', // purple
  '#ec4899', // pink
  '#f59e0b', // amber
];

export function ServiceModal({ serviceToEdit, onClose, onSaved }: ServiceModalProps) {
  const { createService, updateService, business } = useApp();
  const [name, setName] = useState(serviceToEdit?.name || '');
  const [category, setCategory] = useState(serviceToEdit?.category || CATEGORIES[0]);
  const [durationMinutes, setDurationMinutes] = useState(serviceToEdit?.durationMinutes || 45);
  const [price, setPrice] = useState(serviceToEdit?.price || 5000);
  const [description, setDescription] = useState(serviceToEdit?.description || '');
  const [color, setColor] = useState(serviceToEdit?.color || COLORS[0]);
  const [active, setActive] = useState(serviceToEdit?.active ?? true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveError, setSaveError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setIsSubmitting(true);
    setSaveError('');
    try {
      if (serviceToEdit) {
        await updateService({
          ...serviceToEdit,
          name: name.trim(),
          category,
          durationMinutes: Number(durationMinutes),
          price: Number(price),
          description: description.trim(),
          color,
          active,
        });
        onSaved(serviceToEdit.id);
      } else {
        const newId = await createService({
          name: name.trim(),
          category,
          durationMinutes: Number(durationMinutes),
          price: Number(price),
          description: description.trim(),
          color,
          active,
        });
        onSaved(newId);
      }
      onClose();
    } catch (err) {
      console.error(err);
      const rawMessage = err instanceof Error ? err.message : String(err);
      try {
        const parsed = JSON.parse(rawMessage);
        setSaveError(parsed.error || rawMessage);
      } catch {
        setSaveError(rawMessage);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl shadow-2xl border-2 border-slate-300 w-full max-w-md max-h-[90vh] overflow-y-auto animate-in fade-in zoom-in-95 duration-150">
        <div className="bg-[#1E3A8A] p-5 text-white flex items-center justify-between border-b border-blue-900">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white/20 rounded-xl backdrop-blur-xs">
              <Sparkles className="w-5 h-5 text-white" />
            </div>
            <div>
              <h3 className="font-black text-lg">
                {serviceToEdit ? 'Editar Servicio' : 'Nuevo Servicio'}
              </h3>
              <p className="text-blue-100 text-xs font-medium">
                Configura duración, precio y categoría
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 hover:bg-white/20 rounded-lg text-white/80 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="text-xs font-black text-[#0F172A] block mb-1">Nombre del Servicio *</label>
            <input
              type="text"
              required
              placeholder="Ej. Limpieza Facial Profunda"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full text-sm p-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold placeholder-slate-400 focus:border-blue-600 outline-none shadow-2xs"
            />
          </div>

          <div>
            <label className="text-xs font-black text-[#0F172A] block mb-1">Categoría</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full text-sm p-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold focus:border-blue-600 outline-none shadow-2xs cursor-pointer"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat} className="text-[#0F172A] font-bold bg-white">
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-black text-[#0F172A] block mb-1">Duración (minutos) *</label>
              <div className="relative">
                <Clock className="w-4 h-4 text-slate-500 absolute left-3 top-3.5" />
                <input
                  type="number"
                  step="5"
                  min="5"
                  required
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full text-sm pl-9 pr-3 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold placeholder-slate-400 focus:border-blue-600 outline-none shadow-2xs"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-black text-[#0F172A] block mb-1">Precio ({business?.currency || '$'}) *</label>
              <div className="relative">
                <DollarSign className="w-4 h-4 text-slate-500 absolute left-3 top-3.5" />
                <input
                  type="number"
                  step="100"
                  min="0"
                  required
                  value={price}
                  onChange={(e) => setPrice(Number(e.target.value))}
                  className="w-full text-sm pl-9 pr-3 py-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold placeholder-slate-400 focus:border-blue-600 outline-none shadow-2xs"
                />
              </div>
            </div>
          </div>

          <div>
            <label className="text-xs font-black text-[#0F172A] block mb-1">Descripción / Detalles</label>
            <textarea
              rows={2}
              placeholder="Detalle de qué incluye el servicio para informar al cliente..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full text-sm p-2.5 rounded-xl border-2 border-slate-300 bg-white text-slate-900 font-bold placeholder-slate-400 focus:border-blue-600 outline-none resize-none shadow-2xs"
            />
          </div>

          <div>
            <label className="text-xs font-black text-[#0F172A] block mb-1.5">Color identificador en agenda</label>
            <div className="flex items-center gap-2 flex-wrap">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setColor(c)}
                  className={`w-7 h-7 rounded-full border-2 transition-all cursor-pointer ${
                    color === c ? 'scale-110 border-slate-900 shadow-xs ring-2 ring-blue-500/30' : 'border-transparent hover:scale-105'
                  }`}
                  style={{ backgroundColor: c }}
                />
              ))}
            </div>
          </div>

          <div className="pt-1">
            <label className="flex items-center gap-2 cursor-pointer select-none text-xs text-[#0F172A] font-bold">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="rounded border-2 border-slate-300 text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
              />
              <span>Servicio activo y disponible para turnos</span>
            </label>
          </div>

          {saveError && (
            <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-3 text-sm font-bold text-red-800">
              No se pudieron guardar los cambios. No cierres esta ventana sin verificar el dato. Detalle: {saveError}
            </div>
          )}

          <div className="sticky bottom-0 bg-white p-4 border-t z-10 flex items-center justify-end gap-3 -mx-6 -mb-6">
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl border-2 border-[#1E3A8A] bg-white hover:bg-slate-50 text-[#1E3A8A] font-black text-sm shadow-2xs transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-6 py-2.5 rounded-xl bg-[#1E3A8A] hover:bg-blue-900 active:scale-98 text-white font-black text-sm shadow-md hover:shadow-lg transition-all flex items-center gap-2 cursor-pointer border-2 border-[#1E3A8A] disabled:opacity-50"
            >
              <Check className="w-4 h-4 stroke-[3]" />
              <span>{isSubmitting ? 'Guardando...' : serviceToEdit ? 'Guardar Cambios' : 'Crear Servicio'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
