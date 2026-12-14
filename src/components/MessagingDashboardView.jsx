import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import { apiFetch } from '../api.js';
import { useAuth } from '../context/AuthContext.jsx';
import { formatPortfolioMoney } from '../utils/portfolioMoney.js';
import { buildMessagingDashboard } from '../utils/messagingDashboard.js';
import PortfolioOverview from './PortfolioOverview.jsx';

const today = () => {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guatemala', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date());
  const get = type => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
};
const startDate = () => { const date = new Date(`${today()}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - 29); return date.toISOString().slice(0, 10); };
const fieldClass = 'rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-700';

const sourceName = source => source === 'edificios' ? 'Edificios' : 'Lotes';

export default function MessagingDashboardView() {
  const { authToken, logout, sapSources } = useAuth();
  const [from, setFrom] = useState(startDate);
  const [to, setTo] = useState(today);
  const [selectedSource, setSource] = useState(sapSources.includes('lotes') ? 'lotes' : 'edificios');
  const source = sapSources.includes(selectedSource) || selectedSource === 'todo' ? selectedSource : sapSources[0];
  const [portfolio, setPortfolio] = useState({});
  const [configs, setConfigs] = useState([]);
  const [messages, setMessages] = useState({ deliveries: [], customerDeliveries: [] });
  const [expanded, setExpanded] = useState(new Set());
  const [messagesLoading, setMessagesLoading] = useState(true);
  const [messagesError, setMessagesError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const projects = useRef(new Map());
  const allowedSourcesKey = sapSources.slice().sort().join('|');
  const sources = useMemo(() => allowedSourcesKey.split('|').filter(item => item && (source === 'todo' || item === source)), [source, allowedSourcesKey]);

  useEffect(() => {
    if (!authToken) return undefined;
    let active = true;
    const load = async tipo => {
      try {
        const response = await apiFetch('/api/v1/cobros/dashboard-cartera?tipo=' + tipo, { token: authToken, onUnauthorized: logout });
        const data = await response.json();
        if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : data.detail?.message || 'No se pudo cargar la cartera SAP.');
        if (active) setPortfolio(prev => ({ ...prev, [tipo]: data }));
      } catch (err) {
        if (active) setPortfolio(prev => ({ ...prev, [tipo]: { error: sourceName(tipo) + ' · ' + err.message } }));
      }
    };
    // A slow building procedure must not block the lot dashboard.
    if (allowedSourcesKey.includes('edificios')) {
      apiFetch('/api/v1/cobros/reminders/projects', { token: authToken, onUnauthorized: logout })
        .then(response => response.ok ? response.json() : [])
        .then(data => { if (active) setConfigs(data); })
        .catch(() => { if (active) setConfigs([]); });
    }
    allowedSourcesKey.split('|').filter(Boolean).forEach(load);
    return () => { active = false; };
  }, [authToken, logout, refresh, allowedSourcesKey]);

  useEffect(() => {
    if (!authToken) return undefined;
    let active = true;
    const load = async () => {
      setMessagesLoading(true);
      setMessagesError('');
      try {
        const options = { token: authToken, onUnauthorized: logout };
        const params = new URLSearchParams({ date_from: from, date_to: to, tipo: 'todo' });
        const customerParams = new URLSearchParams(params); customerParams.set('por_cliente', 'true');
        const responses = await Promise.all([apiFetch(`/api/v1/cobros/reminders/dashboard?${params}`, options), apiFetch(`/api/v1/cobros/reminders/dashboard?${customerParams}`, options)]);
        if (responses.some(response => !response.ok)) throw new Error('No se pudieron cargar las estadísticas de mensajes.');
        const [deliveries, customerDeliveries] = await Promise.all(responses.map(response => response.json()));
        if (active) setMessages({ deliveries, customerDeliveries });
      } catch (err) {
        if (active && err.message !== 'Unauthorized') { setMessagesError(err.message); setMessages({ deliveries: [], customerDeliveries: [] }); }
      } finally { if (active) setMessagesLoading(false); }
    };
    load();
    return () => { active = false; };
  }, [authToken, logout, from, to, refresh, allowedSourcesKey]);
  const portfolioLoading = sources.some(item => !portfolio[item]);
  const cutoffs = new Set(sources.map(item => portfolio[item]?.fecha_corte).filter(Boolean));
  const cutoff = [...cutoffs][0];
  const portfolioError = sources.map(item => portfolio[item]?.error).filter(Boolean).join(' · ')
    || (cutoffs.size > 1 ? 'Los cortes de SAP son de días distintos. Actualiza las carteras.' : '');
  const dashboard = useMemo(() => {
    const matches = item => sources.includes(item.tipo_cartera || 'lotes');
    return buildMessagingDashboard(
      sources.flatMap(item => portfolio[item]?.clientes || []).filter(matches),
      messages.deliveries.filter(matches), configs, cutoff,
      messages.customerDeliveries.filter(matches),
      sources.flatMap(item => portfolio[item]?.estado_proyectos || []).filter(matches),
    );
  }, [portfolio, messages, sources, cutoff, configs]);
  const { rows, totals, pendingProjectCount, currentProjectCount } = dashboard;
  const maxSent = Math.max(1, ...rows.map(row => row.sent));
  const loading = portfolioLoading || messagesLoading;
  const openProject = key => {
    setExpanded(prev => new Set(prev).add(key));
    requestAnimationFrame(() => projects.current.get(key)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  return <div className="mx-auto max-w-[1440px] space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold text-[#053E68]">Resumen general</h1>
        <p className="mt-1 text-sm text-gray-500">Cartera SAP{cutoff && !portfolioError && !portfolioLoading && ' · ' + new Date(cutoff + 'T12:00:00Z').toLocaleDateString('es-GT', { dateStyle: 'long', timeZone: 'America/Guatemala' })} · Incluye compromisos de pago</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Cartera" value={source} onChange={event => setSource(event.target.value)} className={fieldClass}>
          {sapSources.length > 1 && <option value="todo">Todas las carteras</option>}
          {sapSources.map(item => <option key={item} value={item}>{sourceName(item)}</option>)}
        </select>
        <button type="button" disabled={loading} onClick={() => { setPortfolio({}); setRefresh(value => value + 1); }} className="inline-flex items-center gap-2 rounded-lg bg-[#053E68] px-4 py-2 text-sm font-medium text-white disabled:opacity-50"><RefreshCw className={loading ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />Actualizar</button>
      </div>
    </div>
    {portfolioError ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-700">{portfolioError}</p>
      : portfolioLoading ? <p role="status" className="rounded-2xl bg-white p-8 text-center text-gray-500">Consultando cartera SAP…</p>
      : <PortfolioOverview key={source} dashboard={dashboard} sources={sources} openProject={openProject} />}
    <section className="rounded-2xl border border-gray-100 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-semibold text-[#053E68]">Mensajes enviados por proyecto</h2>
          <p className="mt-1 text-sm text-gray-500">El período solo afecta los mensajes aceptados por Evolution.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm text-gray-600">Desde <input aria-label="Fecha inicial" type="date" max={to} value={from} onChange={event => setFrom(event.target.value || to)} className={fieldClass} /></label>
        <label className="text-sm text-gray-600">Hasta <input aria-label="Fecha final" type="date" min={from} max={today()} value={to} onChange={event => setTo(event.target.value || from)} className={fieldClass} /></label>
        </div>
      </div>
      {messagesError && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-4 text-red-700">{messagesError}</p>}
      <div className="mt-4 flex flex-wrap gap-x-6 gap-y-2 rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-600">
        <span>Envíos del período <strong className="text-[#053E68]">{messagesLoading || messagesError ? '—' : totals.sent.toLocaleString('es-GT')}</strong></span>
        {!portfolioLoading && !portfolioError && <>
          <span>Proyectos con saldo pendiente <strong>{pendingProjectCount}</strong></span>
          <span>Proyectos sin cuota pendiente <strong>{currentProjectCount}</strong></span>
          <span className="text-xs text-gray-500">Estos dos conteos incluyen cuotas futuras.</span>
        </>}
      </div>
      {portfolioError ? null : portfolioLoading ? <p className="py-10 text-center text-gray-500">Cargando estadísticas…</p> : !rows.length ? <p className="py-10 text-center text-gray-500">No hay datos para los filtros seleccionados.</p> : <div className="mt-4 space-y-3">{rows.map(row => <div key={row.key} ref={node => { if (node) projects.current.set(row.key, node); else projects.current.delete(row.key); }} className="scroll-mt-24 border-t border-gray-100 pt-3"><div className="grid gap-2 sm:grid-cols-[minmax(150px,1fr)_minmax(120px,2fr)_140px] sm:items-center">
        <button type="button" aria-expanded={expanded.has(row.key)} onClick={() => setExpanded(current => { const next = new Set(current); if (next.has(row.key)) next.delete(row.key); else next.add(row.key); return next; })} className="flex min-w-0 items-start gap-2 text-left"><span>{expanded.has(row.key) ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</span><span><span className="block break-words font-medium text-gray-800">{row.project}</span><span className="text-xs text-gray-500">{row.company} · {row.source === 'edificios' ? 'Edificios' : 'Lotes'}</span></span></button>
        <div><div className="mb-1 flex justify-between gap-2 text-sm"><span className="text-gray-500">Mensajes enviados</span><strong className="text-[#053E68]">{messagesError || messagesLoading ? '—' : row.sent.toLocaleString('es-GT')}</strong></div><div className="h-3 overflow-hidden rounded-full bg-gray-100"><div className="h-full rounded-full bg-[#0B5F8F]" style={{ width: `${messagesError || messagesLoading ? 0 : row.sent / maxSent * 100}%` }} /></div></div>
        <div className="text-sm sm:text-right"><span className="block text-xs text-gray-500">Saldo vencido</span><strong className="text-[#053E68]">{formatPortfolioMoney(row.cents / 100, row.source === 'edificios' ? 'USD' : 'GTQ')}</strong></div>
      </div>{expanded.has(row.key) && <div className="mt-3 overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-xs text-gray-500"><th className="px-3 py-2">Cliente</th><th className="px-3 py-2">Saldo vencido</th><th className="px-3 py-2">Cuotas vencidas</th><th className="px-3 py-2">Mensajes enviados</th></tr></thead><tbody>{[...row.customers.values()].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es')).map(customer => <tr key={customer.key} className="border-t border-gray-100"><td className="px-3 py-2">{customer.name} {customer.code && <span className="text-xs text-gray-500">({customer.code})</span>}</td><td className="px-3 py-2">{formatPortfolioMoney(customer.cents / 100, row.source === 'edificios' ? 'USD' : 'GTQ')}</td><td className="px-3 py-2">{customer.installments}</td><td className="px-3 py-2">{messagesError || messagesLoading ? '—' : customer.sent}</td></tr>)}</tbody></table>{!row.customers.size && <p className="px-3 py-2 text-sm text-gray-500">No hay clientes con saldo vencido en la cartera visible.</p>}</div>}</div>)}</div>}
    </section>
  </div>;
}
