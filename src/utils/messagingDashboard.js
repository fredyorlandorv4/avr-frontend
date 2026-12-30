import { portfolioClientId } from './accessScopes.js';
import { overdueInstallmentTotal } from './overdueInstallments.js';
import { buildingCompanyKey, buildingProjectsByCompany } from './buildingProjectMatch.js';
import { DEBT_AGE_BUCKETS } from './portfolioMetrics.js';

const ageGroups = () => new Map(['current', ...DEBT_AGE_BUCKETS].map(key => [key, []]));

const normalize = value => String(value || '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es').replace(/\s+/g, ' ');

export function buildMessagingDashboard(clients, deliveries, configs, today, customerDeliveries = [], projectStatus = []) {
  const projectsByCompany = buildingProjectsByCompany(configs);
  const buildingProject = company => projectsByCompany.get(buildingCompanyKey(company)) || company;
  const ages = ageGroups();
  const lotAges = ageGroups();
  let overdueLotCount = 0;
  const debtors = [];
  const cutoff = Date.parse(today);
  const groups = new Map();
  const pendingClients = new Set();
  const pendingProjects = new Set();
  const groupFor = (source, company, project) => {
    const key = JSON.stringify([source, normalize(company), normalize(project)]);
    if (!groups.has(key)) groups.set(key, { key, source, company: company || 'Sin empresa', project: project || 'Sin proyecto', cents: 0, sent: 0, customers: new Map() });
    return groups.get(key);
  };
  const monthsByCustomer = new Map();
  for (const [index, client] of (clients || []).entries()) {
    const source = client.tipo_cartera || 'lotes';
    // SAP already scopes a client by source, company and (in buildings) project.
    const customerInfo = { id: index, source, code: client.codigo_cliente, name: client.nombre_cliente || 'Sin nombre',
      phone: client.telefono_principal, currency: source === 'edificios' ? 'USD' : 'GTQ' };
    const balances = new Map();
    const units = [];
    let clientHasPending = Number(client.total_pendiente ?? client.saldo_total) > 0;
    for (const [lotIndex, lot] of (client.lotes || []).entries()) {
      const company = source === 'edificios' ? lot.proyecto : client.empresa;
      const project = source === 'edificios' ? buildingProject(company) : lot.proyecto;
      const installments = lot.cuotas_atrasadas ?? lot.cuotas ?? lot.installments ?? [];
      const overdue = installments.filter(item => Number(item.total_a_pagar ?? item.saldo ?? item.monto_pendiente) > 0);
      const unit = { project, lot: lot.lote };
      units.push(unit);
      let overdueCents = 0;
      const overdueMonths = new Set();
      const lotBalances = new Map();
      for (const item of overdue) {
        const due = Date.parse(String(item.fecha_compromiso || item.fecha_vencimiento || '').slice(0, 10));
        const days = (cutoff - due) / 86400000;
        const cents = Math.round(overdueInstallmentTotal([item], today) * 100);
        if (!(days > 0 && cents > 0)) continue;
        overdueCents += cents;
        overdueMonths.add(String(item.fecha_compromiso || item.fecha_vencimiento).slice(0, 7));
        const bucket = DEBT_AGE_BUCKETS[Math.min(Math.floor((days - 1) / 30), 4)];
        if (!balances.has(bucket)) balances.set(bucket, { ...customerInfo, cents: 0, units: new Set() });
        const balance = balances.get(bucket);
        balance.cents += cents;
        balance.units.add(unit);
        lotBalances.set(bucket, (lotBalances.get(bucket) || 0) + cents);
      }
      if (source === 'lotes') {
        const lotInfo = { ...customerInfo, id: `${index}:${lotIndex}`, units: [unit] };
        if (lotBalances.size) {
          overdueLotCount += 1;
          for (const [bucket, cents] of lotBalances) lotAges.get(bucket).push({ ...lotInfo, cents });
        } else {
          lotAges.get('current').push({ ...lotInfo, cents: 0 });
        }
      }
      const group = groupFor(source, company, project);
      group.cents += overdueCents;
      if (overdueCents > 0) {
        const customerKey = normalize(client.codigo_cliente || client.nombre_cliente);
        const customer = group.customers.get(customerKey) || { key: customerKey, code: client.codigo_cliente, name: client.nombre_cliente, cents: 0, installments: 0, sent: 0 };
        customer.cents += overdueCents;
        const months = monthsByCustomer.get(customer) ?? new Set();
        for (const month of overdueMonths) months.add(month);
        monthsByCustomer.set(customer, months);
        customer.installments = months.size;
        group.customers.set(customerKey, customer);
      }
      const hasPending = Number(lot.total_pendiente_lote ?? lot.total_pendiente ?? lot.subtotal) > 0 ||
        (Array.isArray(installments) && installments.some(item => Number(item.total_a_pagar ?? item.saldo ?? item.monto_pendiente) > 0));
      if (hasPending) {
        clientHasPending = true;
        if (company && project) pendingProjects.add(JSON.stringify([source, normalize(company), normalize(project)]));
      }
    }
    if (balances.size) {
      let cents = 0;
      const projects = new Set();
      for (const [bucket, balance] of balances) {
        ages.get(bucket).push({ ...balance, units: [...balance.units] });
        cents += balance.cents;
        for (const unit of balance.units) projects.add(unit.project);
      }
      debtors.push({ ...customerInfo, cents, projects: [...projects].join(', ') });
    } else {
      ages.get('current').push({ ...customerInfo, cents: 0, units });
    }
    if (clientHasPending) pendingClients.add(portfolioClientId(client, index));
  }
  for (const delivery of deliveries || []) {
    const source = delivery.tipo_cartera || 'lotes';
    const company = delivery.empresa || (source === 'edificios' ? delivery.proyecto : '');
    const project = source === 'edificios' ? buildingProject(company) : delivery.proyecto;
    groupFor(source, company, project).sent += Number(delivery.enviados) || 0;
  }
  for (const delivery of customerDeliveries) {
    const source = delivery.tipo_cartera || 'lotes';
    const company = delivery.empresa || (source === 'edificios' ? delivery.proyecto : '');
    const project = source === 'edificios' ? buildingProject(company) : delivery.proyecto;
    const group = groupFor(source, company, project);
    const customer = group.customers.get(normalize(delivery.codigo_cliente || delivery.nombre_cliente));
    if (customer) customer.sent += Number(delivery.enviados) || 0;
  }
  const statusByProject = new Map();
  for (const status of projectStatus) {
    const source = status.tipo_cartera || 'lotes';
    const project = source === 'edificios' ? buildingProject(status.empresa) : status.proyecto;
    const key = JSON.stringify([source, normalize(status.empresa), normalize(project)]);
    statusByProject.set(key, Boolean(status.saldo_pendiente) || Boolean(statusByProject.get(key)));
  }
  const rows = [...groups.values()].sort((a, b) => b.sent - a.sent || a.project.localeCompare(b.project, 'es'));
  const totals = { sent: 0, GTQ: 0, USD: 0 };
  for (const row of rows) {
    totals.sent += row.sent;
    totals[row.source === 'edificios' ? 'USD' : 'GTQ'] += row.cents;
  }
  for (const entries of [...ages.values(), ...lotAges.values()]) {
    entries.sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }
  debtors.sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name, 'es'));
  return { rows: rows.filter(row => row.cents || row.sent), totals, ages, debtors, lotAges, overdueLotCount, pendingClientCount: pendingClients.size, pendingProjectCount: statusByProject.size ? [...statusByProject.values()].filter(Boolean).length : pendingProjects.size,
    currentProjectCount: [...statusByProject.values()].filter(pending => !pending).length };
}
