import { useRef, useState } from 'react';
import { AlertTriangle, Building2, CheckCircle2, ChevronLeft, ChevronRight, Search, Users, Wallet, X } from 'lucide-react';
import { formatPortfolioMoney } from '../utils/portfolioMoney.js';
import { buildingCompanyKey } from '../utils/buildingProjectMatch.js';
import './PortfolioOverview.css';

const ranges = [
  ['current', 'Al día', 'green'],
  ['1-30d', '1–30 días', 'gold'],
  ['31-60d', '31–60 días', 'orange'],
  ['61-90d', '61–90 días', 'rust'],
  ['91-120d', '91–120 días', 'red'],
  ['+120d', '121+ días', 'rose'],
];
const portfolios = {
  lotes: { name: 'Lotes', currency: 'GTQ' },
  edificios: { name: 'Edificios', currency: 'USD' },
};
const money = (cents, currency) => formatPortfolioMoney(cents / 100, currency);
const count = n => n.toLocaleString('es-GT');
const panel = 'min-w-0 rounded-2xl border border-gray-100 bg-white p-4 sm:p-5';
const title = 'font-semibold text-[#053E68]';
const pageSize = 50;

function Metric({ icon, label, value, caption, tone = 'blue' }) {
  const Icon = icon;
  return <div className="sap-metric rounded-2xl border border-gray-100 bg-white p-4" data-tone={tone}>
    <div className="flex items-center justify-between gap-1 text-sm font-medium text-gray-600">
      {label}<span className="sap-icon"><Icon size={16} aria-hidden /></span>
    </div>
    <div className="my-2 text-xl font-bold tabular-nums text-gray-800">{value}</div>
    <p className="text-xs text-gray-500">{caption}</p>
  </div>;
}

function AgeDetail({ range, entries, close }) {
  const [filter, setFilter] = useState('');
  const [page, setPage] = useState(0);
  const search = buildingCompanyKey(filter);
  const rows = search ? entries.filter(row => buildingCompanyKey([
    row.code, row.name, row.phone, ...row.units.flatMap(unit => [unit.project, unit.lot]),
  ].join(' ')).includes(search)) : entries;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(page, pages - 1);
  const [, label, tone] = range;
  return <section className={panel} aria-label={'Detalle de clientes · ' + label}>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <h3 className={title}>Detalle · {label} <span className="ml-1 text-sm font-normal text-gray-500">({count(rows.length)})</span></h3>
      <div className="flex items-center gap-2">
        <label className="relative">
          <Search className="absolute left-3 top-3 text-gray-500" size={16} />
          <input type="search" aria-label="Buscar en el detalle" placeholder="Cliente, lote o proyecto" value={filter}
            onChange={event => { setFilter(event.target.value); setPage(0); }}
            className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-2 text-sm text-gray-700" />
        </label>
        <button type="button" onClick={close} aria-label="Cerrar detalle" className="p-2 text-gray-500 hover:bg-gray-100"><X size={18} /></button>
      </div>
    </div>
    <div key={filter + current} className="max-h-[27rem] overflow-auto rounded-xl border border-gray-100">
      <table className="w-full min-w-[820px] text-left text-sm text-gray-700">
        <thead className="sticky top-0 bg-gray-100">
          <tr>{['Código', 'Cliente', 'Proyecto', 'Lote / Unidad', 'Teléfono', 'Saldo', 'Antigüedad'].map(field =>
            <th key={field} className={'px-3 py-3 font-semibold ' + (field === 'Saldo' ? 'text-right' : '')}>{field}</th>)}</tr>
        </thead>
        <tbody>{rows.slice(current * pageSize, (current + 1) * pageSize).map(row =>
          <tr key={row.id} className="border-t border-gray-100 hover:bg-gray-50">
            <td className="whitespace-nowrap px-3 py-3 text-xs">{row.code || '—'}</td>
            <td className="px-3 py-3 font-medium">{row.name || '—'}</td>
            <td className="px-3 py-3">{[...new Set(row.units.map(unit => unit.project))].join(', ') || '—'}</td>
            <td className="px-3 py-3">{row.units.map(unit => unit.lot).join(', ') || '—'}</td>
            <td className="px-3 py-3">{row.phone || '—'}</td>
            <td className="whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums">{money(row.cents, row.currency)}</td>
            <td className="px-3 py-3"><span data-tone={tone} className="sap-badge">{label}</span></td>
          </tr>)}</tbody>
      </table>
      {!rows.length && <p className="py-8 text-center text-sm text-gray-500">Sin clientes para esta selección.</p>}
    </div>
    {pages > 1 && <div className="mt-3 flex items-center justify-end gap-3 text-sm text-gray-600">
      <button type="button" className="p-2 hover:bg-gray-100 disabled:opacity-30" aria-label="Página anterior" disabled={!current} onClick={() => setPage(current - 1)}><ChevronLeft size={18} /></button>
      {current + 1} de {pages}
      <button type="button" className="p-2 hover:bg-gray-100 disabled:opacity-30" aria-label="Página siguiente" disabled={current + 1 === pages} onClick={() => setPage(current + 1)}><ChevronRight size={18} /></button>
    </div>}
  </section>;
}

export default function PortfolioOverview({ dashboard, sources, openProject }) {
  const [selected, setSelected] = useState(null);
  const detail = useRef(null);
  const controls = useRef(null);
  const { rows, totals, debtors, lotAges, overdueLotCount } = dashboard;
  const countByLot = sources.length === 1 && sources[0] === 'lotes';
  const ages = countByLot ? lotAges : dashboard.ages;
  const projects = rows.filter(row => row.cents > 0).sort((a, b) => b.cents - a.cents);
  const select = range => {
    if (selected === range) { setSelected(null); return; }
    setSelected(range);
    requestAnimationFrame(() => {
      detail.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };
  return <div className="sap-overview space-y-5">
    <div className="sap-metrics">
      <Metric icon={Users} label="Total deudores" value={count(countByLot ? overdueLotCount : debtors.length)}
        caption={countByLot ? "Lotes con cuotas vencidas" : "Clientes con cuotas vencidas"} />
      <Metric icon={Wallet} label="Saldo exigible" value={sources.map(source => {
        const { currency } = portfolios[source];
        return <span key={source} className="block whitespace-nowrap">{money(totals[currency], currency)}</span>;
      })} caption="Saldo de cuotas vencidas" />
      <Metric icon={AlertTriangle} label="Vencido 121+ días" tone="rose" value={count(ages.get('+120d').length)} caption={countByLot ? "Lotes críticos" : "Clientes críticos"} />
      <Metric icon={CheckCircle2} label="Al día" tone="green" value={count(ages.get('current').length)} caption={countByLot ? "Lotes sin cuotas vencidas" : "Clientes sin cuotas vencidas"} />
      <Metric icon={Building2} label="Proyectos activos" value={count(projects.length)} caption="Con saldo vencido" />
    </div>
    <div className="grid gap-5 xl:grid-cols-2">
      <section className={panel}>
        <h2 className={title}>Saldo pendiente por proyecto</h2>
        <p className="mt-1 text-xs text-gray-500">Selecciona un proyecto para ver su desglose de cobros y mensajes.</p>
        {sources.map(source => {
          const list = projects.filter(row => row.source === source);
          const { currency, name } = portfolios[source];
          return <div key={source} className="mt-4">
            {sources.length > 1 && <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">{name} · {currency}</h3>}
            {!list.length && <p className="py-4 text-sm text-gray-500">Sin saldos vencidos.</p>}
            {list.map(row => <button key={row.key} type="button" onClick={() => openProject(row.key)}
              className="sap-project w-full rounded-lg text-left text-sm text-gray-700 hover:bg-gray-50">
              <span className="truncate" title={row.project}>{row.project}</span>
              <span className="h-2 rounded-full bg-gray-100" aria-hidden><span className="block h-full min-w-[2px] rounded-full bg-[#0B5F8F]" style={{ width: (100 * row.cents / list[0].cents) + '%' }} /></span>
              <strong className="whitespace-nowrap text-right text-xs font-semibold tabular-nums">{money(row.cents, currency)}</strong>
            </button>)}
          </div>;
        })}
      </section>
      <section className={panel}>
        <h2 className={title}>{countByLot ? "Lotes por antigüedad" : "Deudores por antigüedad"}</h2>
        <div ref={controls} className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
          {ranges.map(range => <button key={range[0]} type="button" data-tone={range[2]} aria-pressed={selected === range}
            aria-controls="sap-age-detail" onClick={() => select(range)} className="sap-range">
            <span className="block text-2xl font-bold tabular-nums">{count(ages.get(range[0]).length)}</span>
            <span className="text-xs font-semibold">{range[1]}</span>
          </button>)}
        </div>
        <p className="text-xs leading-relaxed text-gray-500">{countByLot
          ? "Cada lote cuenta una vez en el total y puede aparecer en varios rangos si tiene cuotas con distinta antigüedad."
          : "Cada cliente cuenta una vez en el total y puede aparecer en varios rangos si tiene cuotas con distinta antigüedad."}</p>
        <h2 className={'mt-5 border-t border-gray-100 pt-5 ' + title}>Top deudores por saldo</h2>
        {sources.map(source => {
          const top = debtors.filter(row => row.source === source).slice(0, 8);
          return <div key={source} className="mt-2">
            {sources.length > 1 && <h3 className="mt-3 text-xs font-semibold uppercase tracking-wide text-gray-500">{portfolios[source].name} · {portfolios[source].currency}</h3>}
            {!top.length && <p className="py-4 text-sm text-gray-500">Sin clientes en mora.</p>}
            {top.map((row, index) => <div key={row.id} className="flex items-center gap-3 border-b border-gray-100 py-2.5 last:border-0">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-gray-100 text-xs font-semibold text-gray-600">{index + 1}</span>
              <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium text-gray-800" title={row.name}>{row.name}</p><p className="truncate text-xs text-gray-500" title={row.projects}>{row.projects}</p></div>
              <strong className="sap-amount whitespace-nowrap text-sm tabular-nums">{money(row.cents, row.currency)}</strong>
            </div>)}
          </div>;
        })}
      </section>
    </div>
    <div ref={detail} id="sap-age-detail" tabIndex={-1} className="scroll-mt-24 outline-none" hidden={!selected}>
      {selected && <AgeDetail key={selected[0]} range={selected} entries={ages.get(selected[0])}
        close={() => { controls.current?.querySelector('[aria-pressed="true"]')?.focus(); setSelected(null); }} />}
    </div>
  </div>;
}
