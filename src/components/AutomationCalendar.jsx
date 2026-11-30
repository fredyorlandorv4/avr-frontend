import { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { apiFetch } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';

const dayLabels = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const kinds = {
  statement: { label: 'Estado de cuenta', color: 'border-sky-500 text-sky-700 dark:text-sky-300' },
  collection: { label: 'Cobro', color: 'border-amber-500 text-amber-700 dark:text-amber-300' },
  reminder: { label: 'Recordatorio', color: 'border-emerald-500 text-emerald-700 dark:text-emerald-300' },
};
const dateLabel = new Intl.DateTimeFormat('es-GT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const shortDateLabel = new Intl.DateTimeFormat('es-GT', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const monthLabel = new Intl.DateTimeFormat('es-GT', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const fieldClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 focus:border-[#0B5A8E] disabled:opacity-50';
const navClass = 'grid h-9 w-9 place-items-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50';

function initialMonth() {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Guatemala', year: 'numeric', month: 'numeric' }).formatToParts();
  return new Date(Date.UTC(Number(parts.find(({ type }) => type === 'year').value), Number(parts.find(({ type }) => type === 'month').value) - 1, 1));
}

export default function AutomationCalendar({ days, holidays, setHolidays, disabled }) {
  const { authToken, logout } = useAuth();
  const [month, setMonth] = useState(initialMonth);
  const [preview, setPreview] = useState(null);
  const [holidayDate, setHolidayDate] = useState('');
  const [holidayName, setHolidayName] = useState('');
  const [holidayError, setHolidayError] = useState('');
  const year = month.getUTCFullYear();
  const monthIndex = month.getUTCMonth();
  const monthKey = month.toISOString().slice(0, 7);
  const monthlyHolidays = holidays.filter((holiday) => holiday.date.startsWith(`${monthKey}-`));
  const holidayByDate = new Map(monthlyHolidays.map(({ date, name }) => [date, name]));
  const body = JSON.stringify({
    year, month: monthIndex + 1, holidays,
    ...Object.fromEntries(Object.entries(days).map(([kind, day]) => [`${kind}_day`, day === '' ? null : Number(day)])),
  });
  const visiblePreview = preview?.body === body ? preview : null;
  const events = visiblePreview?.events ?? [];

  useEffect(() => {
    let active = true;
    apiFetch('/api/v1/cobros/automation/calendar', { method: 'POST', token: authToken, onUnauthorized: logout, body: JSON.parse(body) })
      .then(async (response) => {
        if (!response.ok) throw new Error('No se pudo calcular el calendario.');
        const data = await response.json();
        if (active) setPreview({ body, events: data.events });
      })
      .catch((error) => {
        if (active && error.message !== 'Unauthorized') setPreview({ body, error: 'No se pudo calcular el calendario.' });
      });
    return () => { active = false; };
  }, [body, authToken, logout]);

  const moveMonth = (offset) => setMonth(new Date(Date.UTC(year, monthIndex + offset, 1)));
  const addHoliday = (event) => {
    event.preventDefault();
    const name = holidayName.trim();
    if (!name || !holidayDate) return;
    if (holidays.some((holiday) => holiday.date === holidayDate)) {
      setHolidayError('Ya hay un feriado registrado para esa fecha.');
      return;
    }
    setHolidays((current) => [...current, { date: holidayDate, name }].sort((a, b) => a.date.localeCompare(b.date)));
    setMonth(new Date(`${holidayDate.slice(0, 7)}-01T00:00:00Z`));
    setHolidayDate('');
    setHolidayName('');
    setHolidayError('');
  };
  const firstWeekday = (month.getUTCDay() + 6) % 7;
  const numberOfDays = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

  return (
    <section className="space-y-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6" aria-labelledby="automation-calendar">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="automation-calendar" className="inline-flex items-center gap-2 font-semibold text-[#053E68]">
          <CalendarDays className="h-5 w-5" aria-hidden="true" /> Calendario de envíos
        </h3>
        <div className="flex items-center gap-2">
          <button type="button" className={navClass} aria-label="Mes anterior" onClick={() => moveMonth(-1)}><ChevronLeft className="h-4 w-4" /></button>
          <span aria-live="polite" className="min-w-36 text-center text-sm font-semibold capitalize text-slate-700">{monthLabel.format(month)}</span>
          <button type="button" className={navClass} aria-label="Mes siguiente" onClick={() => moveMonth(1)}><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="overflow-x-auto">
        <div className="min-w-[560px]">
          <div className="grid grid-cols-7 gap-1 text-center text-xs font-medium text-slate-500">
            {dayLabels.map((label) => <div key={label} className="pb-2">{label}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {Array.from({ length: firstWeekday }, (_, index) => <div key={`empty-${index}`} />)}
            {Array.from({ length: numberOfDays }, (_, index) => {
              const day = index + 1;
              const date = `${monthKey}-${String(day).padStart(2, '0')}`;
              const holiday = holidayByDate.get(date);
              const weekend = (firstWeekday + index) % 7 >= 5;
              const entries = events.filter((entry) => entry.send_date === date || entry.planned_date === date);
              return (
                <div key={date} className={`min-h-16 space-y-1 rounded-lg border border-slate-200 p-1.5 text-xs ${holiday || weekend ? 'bg-slate-100' : ''}`}>
                  <span className="font-semibold text-slate-700">{day}</span>
                  {holiday && <div className="break-words font-medium text-slate-600" title={holiday}>Feriado: {holiday}</div>}
                  {entries.map((entry) => (
                    <div key={`${entry.kind}-${entry.planned_date}`} className={`break-words border-l-2 pl-1 font-medium ${kinds[entry.kind].color}`}>
                      {kinds[entry.kind].label}
                      {entry.planned_date !== entry.send_date && (
                        <div className="font-normal">
                          {entry.send_date === date ? 'Reprogramado' : entry.send_date
                            ? `Pasa al ${shortDateLabel.format(new Date(entry.send_date))}` : 'Fecha no disponible'}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm" aria-live="polite">
        {!visiblePreview && <span className="text-slate-500">Calculando fechas…</span>}
        {visiblePreview?.error && <span role="alert" className="text-red-700">{visiblePreview.error}</span>}
        {visiblePreview && !visiblePreview.error && !events.length && <span className="text-slate-500">No hay días de envío configurados.</span>}
        {events.map((entry) => (
          <span key={`${entry.kind}-${entry.planned_date}`} className="text-slate-600">
            <strong className={`border-l-2 pl-2 ${kinds[entry.kind].color}`}>{kinds[entry.kind].label}</strong>{' '}
            {entry.send_date ? dateLabel.format(new Date(entry.send_date)) : 'Fecha no disponible'}
            {entry.blocked_reason && ` · Fecha original: ${dateLabel.format(new Date(entry.planned_date))} (${entry.blocked_reason})`}
          </span>
        ))}
      </div>
      <div className="space-y-3 border-t border-slate-200 pt-4">
        <h4 className="font-semibold text-[#053E68]">Feriados</h4>
        <p className="text-sm text-slate-500">Registra la fecha en que se observa el feriado. Usa Guardar cambios para aplicar las fechas.</p>
        <form onSubmit={addHoliday} className="flex flex-wrap items-end gap-3">
          <label className="text-sm font-medium text-slate-700">Fecha
            <input type="date" required min="1900-01-01" max="9999-12-31" disabled={disabled} value={holidayDate} onChange={(event) => { setHolidayDate(event.target.value); setHolidayError(''); }} className={`mt-1 block ${fieldClass}`} />
          </label>
          <label className="min-w-48 flex-1 text-sm font-medium text-slate-700">Nombre del feriado
            <input required maxLength={100} disabled={disabled} value={holidayName} onChange={(event) => setHolidayName(event.target.value)} className={`mt-1 block ${fieldClass}`} />
          </label>
          <button type="submit" disabled={disabled} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-[#053E68] disabled:opacity-50"><Plus className="h-4 w-4" /> Agregar feriado</button>
        </form>
        {holidayError && <p role="alert" className="text-sm text-red-700">{holidayError}</p>}
        {monthlyHolidays.length ? (
          <ul className="divide-y divide-slate-200">
            {monthlyHolidays.map((holiday) => (
              <li key={holiday.date} className="flex items-center justify-between gap-3 py-2 text-sm text-slate-700">
                <span className="break-words">{dateLabel.format(new Date(holiday.date))} · {holiday.name}</span>
                <button type="button" disabled={disabled} className={navClass} aria-label={`Quitar feriado ${holiday.name}`} onClick={() => setHolidays((current) => current.filter((entry) => entry.date !== holiday.date))}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-slate-500">No hay feriados registrados para este mes.</p>}
      </div>
    </section>
  );
}
