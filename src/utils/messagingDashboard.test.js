import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMessagingDashboard } from './messagingDashboard.js';

test('agrupa mensajes y cartera por proyecto y mantiene monedas separadas', () => {
  const clients = [
    { tipo_cartera: 'lotes', empresa: 'Empresa A', lotes: [{ proyecto: 'Alborada', cuotas_atrasadas: [{ fecha_compromiso: '2026-11-01', total_a_pagar: 100.2 }, { fecha_compromiso: '2026-11-23', total_a_pagar: 500 }] }, { proyecto: 'Alborada', cuotas_atrasadas: [{ fecha_compromiso: '2026-11-22', total_a_pagar: 50.1 }, { fecha_compromiso: '2026-12-01', total_a_pagar: 900 }, { fecha_compromiso: null, total_a_pagar: 50 }] }] },
    { tipo_cartera: 'edificios', empresa: 'SBO_BAROZZI', lotes: [{ proyecto: 'Empresa B', cuotas_atrasadas: [{ fecha_compromiso: '2026-11-01', total_a_pagar: 311.46 }, { fecha_compromiso: '2026-11-24', total_a_pagar: 200 }] }] },
  ];
  const sent = [{ tipo_cartera: 'lotes', empresa: 'Empresa A', proyecto: 'Alborada', enviados: 3 }, { tipo_cartera: 'edificios', empresa: 'Empresa B', proyecto: 'Empresa B', proyecto_configurado: 'Zobel', enviados: 2 }];
  const result = buildMessagingDashboard(clients, sent, [{ company_name: 'Empresa B', project_name: 'Zobel', active: true }], '2026-11-23');
  assert.equal(result.rows.length, 2);
  assert.deepEqual(result.totals, { sent: 5, GTQ: 15030, USD: 31146 });
  assert.equal(result.rows.find(row => row.project === 'Zobel').sent, 2);
});

test('cuenta clientes y proyectos con saldo sin duplicar registros', () => {
  const clients = [
    { codigo_cliente: '1', empresa: 'A', lotes: [{ proyecto: 'Uno', total_pendiente_lote: 10 }, { proyecto: 'Dos', total_pendiente_lote: 20 }] },
    { codigo_cliente: '1', empresa: 'A', lotes: [{ proyecto: 'Uno', total_pendiente_lote: 10 }] },
    { codigo_cliente: '2', empresa: 'A', lotes: [{ proyecto: 'Uno', cuotas: [{ saldo: 5 }] }] },
    { codigo_cliente: '3', empresa: 'A', lotes: [{ proyecto: 'Tres', total_pendiente_lote: 0 }] },
  ];
  const result = buildMessagingDashboard(clients, [], []);
  assert.equal(result.pendingClientCount, 2);
  assert.equal(result.pendingProjectCount, 2);
});

test('desglosa saldo vencido y mensajes filtrados por cliente, y cuenta proyectos SAP sin saldo', () => {
  const clients = [{ codigo_cliente: 'C1', nombre_cliente: 'Ana', empresa: 'A', lotes: [{ proyecto: 'Uno', cuotas_atrasadas: [
    { fecha_compromiso: '2026-11-01', total_a_pagar: 20 },
    { fecha_compromiso: '2026-11-05', total_a_pagar: 30 },
    { fecha_compromiso: '2026-11-23', total_a_pagar: 100 },
  ] }] }];
  const deliveries = [{ empresa: 'A', proyecto: 'Uno', codigo_cliente: 'C1', nombre_cliente: 'Ana', enviados: 2 }];
  const status = [{ empresa: 'A', proyecto: 'Uno', saldo_pendiente: true }, { empresa: 'B', proyecto: 'Dos', saldo_pendiente: false }];
  const result = buildMessagingDashboard(clients, [], [], '2026-11-23', deliveries, status);
  const customer = [...result.rows[0].customers.values()][0];
  assert.deepEqual([customer.cents, customer.installments, customer.sent], [5000, 1, 2]);
  assert.equal(result.currentProjectCount, 1);
  assert.equal(result.pendingProjectCount, 1);
});

test('una fila por cliente y rango, con saldo solo de las unidades que aportan y sin sumar cuotas futuras', () => {
  const due = (fecha_compromiso, total_a_pagar) => ({ fecha_compromiso, total_a_pagar });
  const clients = [
    { empresa: 'A', codigo_cliente: '1', nombre_cliente: 'Ana', lotes: [
      { proyecto: 'Norte', lote: 'A', cuotas_atrasadas: [due('2026-12-13', 0.1), due('2026-11-14', 0.2), due('2026-12-14', 500)] },
      { proyecto: 'Norte', lote: 'B', cuotas_atrasadas: [due('2026-11-13', 15), due('2026-12-15', 300)] },
    ] },
    { empresa: 'A', nombre_cliente: 'Luis', lotes: [{ proyecto: 'Norte', lote: 'C', cuotas_atrasadas: [] }] },
    { empresa: 'B', codigo_cliente: '1', nombre_cliente: 'Pedro', lotes: [
      { proyecto: 'Sur', lote: 'D', cuotas_atrasadas: [due('2026-08-15', 32), due('2026-08-16', 8)] },
    ] },
  ];
  const { ages, debtors, totals, rows } = buildMessagingDashboard(clients, [], [], '2026-12-14');
  assert.deepEqual(debtors.map(row => row.cents), [4000, 1530]);
  assert.deepEqual(ages.get('current').map(row => row.name), ['Luis']);
  assert.deepEqual(ages.get('1-30d').map(row => row.cents), [30]);
  assert.equal(ages.get('1-30d')[0].units[0].lot, 'A');
  assert.deepEqual(ages.get('31-60d').map(row => row.cents), [1500]);
  assert.equal(ages.get('31-60d')[0].units[0].lot, 'B');
  assert.equal(ages.get('91-120d')[0].cents, 800);
  assert.equal(ages.get('+120d')[0].cents, 3200);
  assert.equal(totals.GTQ, 5530);
  assert.equal(rows.reduce((sum, row) => sum + row.cents, 0), totals.GTQ);
  assert.equal([...ages.values()].flat().reduce((sum, row) => sum + row.cents, 0), totals.GTQ);
});

test('las 20 barras de la referencia cuadran en centavos con el saldo exigible', () => {
  const amounts = [355051.52, 304984.55, 268757.56, 220116.76, 150486.28, 140279.87,
    113465.66, 81863.48, 70655.65, 29219.11, 26817.04, 24321.96, 20335.64, 14654.76,
    11111.10, 10075.29, 5436, 4167.17, 2, 2];
  const clients = amounts.map((total_a_pagar, index) => ({ empresa: String(index), codigo_cliente: '001',
    lotes: [{ proyecto: String(index), cuotas_atrasadas: [{ fecha_compromiso: '2026-12-01', total_a_pagar }] }] }));
  const result = buildMessagingDashboard(clients, [], [], '2026-12-14');
  assert.equal(result.rows.length, 20);
  assert.equal(result.totals.GTQ, 185180340);
});

test('los lotes de un cliente se cuentan por separado con el saldo del rango correspondiente', () => {
  const due = (fecha_compromiso, total_a_pagar) => ({ fecha_compromiso, total_a_pagar });
  const clients = [
    { empresa: 'Empresa A', codigo_cliente: 'C1', nombre_cliente: 'Ana', lotes: [
      { proyecto: 'Proyecto', lote: '1', cuotas_atrasadas: [due('2026-10-31', 12), due('2026-12-01', 20), due('2026-12-02', 8)] },
      { proyecto: 'Proyecto', lote: '2', cuotas_atrasadas: [due('2026-11-30', 5)] },
      { proyecto: 'Proyecto', lote: '3', cuotas_atrasadas: [due('2026-12-15', 99)] },
      { proyecto: 'Proyecto', lote: '4', cuotas_atrasadas: [] },
    ] },
    { tipo_cartera: 'edificios', empresa: 'Empresa B', codigo_cliente: 'C1', nombre_cliente: 'Luis', lotes: [
      { proyecto: 'Edificio', lote: '101', cuotas_atrasadas: [due('2026-11-30', 15)] },
    ] },
  ];
  const { ages, lotAges, overdueLotCount, debtors, totals } =
    buildMessagingDashboard(clients, [], [], '2026-12-15');

  assert.equal(overdueLotCount, 2);
  assert.deepEqual(lotAges.get('current').map(row => row.units[0].lot), ['3', '4']);
  assert.deepEqual(lotAges.get('1-30d').map(row => [row.units[0].lot, row.cents]), [['1', 2800], ['2', 500]]);
  assert.deepEqual(lotAges.get('31-60d').map(row => [row.units[0].lot, row.cents]), [['1', 1200]]);
  assert.equal(ages.get('current').length, 0);
  assert.equal(debtors.find(row => row.name === 'Ana').cents, 4500);
  assert.deepEqual(totals, { sent: 0, GTQ: 4500, USD: 1500 });
});
