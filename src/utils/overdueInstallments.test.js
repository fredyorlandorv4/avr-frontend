import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignDebtColumns, currentMonthBuildingInstallments, groupOverdueInstallments, matchesPaymentStatus, overdueInstallmentTotal, overdueMonthCount } from './overdueInstallments.js';

test('cuenta noviembre una vez aunque cambien fecha y lote, separando periodos anuales', () => {
  const rows = [1, 7, 15, 21, 30].map(day => ({
    fecha_compromiso: '2026-11-' + String(day).padStart(2, '0'), saldo: 10,
  }));
  const installments = groupOverdueInstallments(rows);
  assert.equal(overdueMonthCount(installments, '2026-12-15'), 1);
  assert.equal(installments[0].total, 50);
  const more = groupOverdueInstallments([
    { fecha_compromiso: '2025-11-30', saldo: 45 },
    { fecha_compromiso: '2026-11-30', saldo: 50 },
    { fecha_compromiso: '2026-12-15', saldo: 25 },
  ]);
  assert.equal(overdueMonthCount([...installments, ...more], '2026-12-15'), 2);
});

test('Edificios conserva cuotas vencidas y del mes actual, excluyendo meses posteriores incluso al cambiar de año', () => {
  const rows = ['2026-11-30', '2026-12-31', '2027-01-01'].map(fecha_compromiso => ({ fecha_compromiso, saldo: 100 }));
  const groups = groupOverdueInstallments(rows);
  assert.deepEqual(currentMonthBuildingInstallments(groups, '2026-12-15').map(item => item.dueDate), ['2026-11-30', '2026-12-31']);
  assert.deepEqual(currentMonthBuildingInstallments(groups, '2026-10-31'), []);
  assert.equal(currentMonthBuildingInstallments(groups, '2027-01-01').length, 3);
});

test('Lotes muestra meses anteriores y actual, pero suma únicamente cuotas vencidas por fecha', () => {
  const rows = [
    { fecha_compromiso: '2025-12-31', total_a_pagar: 100.10 },
    { fecha_compromiso: '2026-01-03', total_a_pagar: 20.25 },
    { fecha_compromiso: '2026-01-15', total_a_pagar: 30 },
    { fecha_compromiso: '2026-01-31', total_a_pagar: 40 },
    { fecha_compromiso: '2026-02-01', total_a_pagar: 50 },
  ];
  const visible = currentMonthBuildingInstallments(groupOverdueInstallments(rows), '2026-01-15');
  assert.deepEqual(visible.map(item => item.dueDate), ['2025-12-31', '2026-01-03']);
  assert.equal(visible[1].total, 90.25);
  assert.equal(overdueInstallmentTotal(rows, '2026-01-15'), 120.35);
  assert.equal(overdueInstallmentTotal(rows, '2026-01-01'), 100.1);
});

test('combina saldos del mismo mes y numera las cuotas desde uno', () => {
  const rows = [
    { numero_cuota: 3, concepto: 'Gastos Administrativos', fecha_compromiso: '2026-09-30', antiguedad: '1-30 días', total_a_pagar: 816.67 },
    { numero_cuota: 0, concepto: 'Anticipo', fecha_compromiso: '2026-08-31', antiguedad: '31-60 días', total_a_pagar: 633.33 },
    { numero_cuota: 2, concepto: 'Anticipo', fecha_compromiso: '2026-09-30', antiguedad: '1-30 días', total_a_pagar: 816.66 },
  ];

  assert.deepEqual(groupOverdueInstallments(rows).map(({ number, concept, dueDate, total }) => ({ number, concept, dueDate, total })), [
    { number: 1, concept: 'Cuota agosto', dueDate: '2026-08-31', total: 633.33 },
    { number: 2, concept: 'Cuota septiembre', dueDate: '2026-09-30', total: 1633.33 },
  ]);
});

test('no mezcla el mismo mes de años diferentes y conserva la fecha más antigua del mes', () => {
  const rows = [
    { fecha_compromiso: '2026-09-30', antiguedad: '1-30 días', total_a_pagar: 1 },
    { fecha_compromiso: '2025-09-30', antiguedad: 'Más de 360 días', total_a_pagar: 2 },
    { fecha_compromiso: '2026-09-15', antiguedad: '31-60 días', total_a_pagar: 3 },
  ];

  const groups = groupOverdueInstallments(rows);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups.map(({ number, dueDate, age, total }) => ({ number, dueDate, age, total })), [
    { number: 1, dueDate: '2025-09-30', age: 'Más de 360 días', total: 2 },
    { number: 2, dueDate: '2026-09-15', age: '31-60 días', total: 4 },
  ]);
});

test('usa fecha_compromiso para distinguir cuotas vencidas y futuras del mismo mes', () => {
  const groups = groupOverdueInstallments([
    { fecha_pago: '2026-10-01', fecha_compromiso: '2026-10-28', saldo: 100 },
    { fecha_pago: '2026-10-02', fecha_compromiso: '2026-10-31', saldo: 200 },
  ]);
  assert.equal(groups[0].dueDate, '2026-10-28');
  assert.deepEqual(groups[0].dueDates, ['2026-10-28', '2026-10-31']);
});

test('detecta cuotas por vencer y vencidas aunque estén agrupadas en el mismo mes', () => {
  const groups = groupOverdueInstallments([
    { fecha_compromiso: '2026-11-03', saldo: 100 },
    { fecha_compromiso: '2026-11-07T00:00:00', saldo: 200 },
  ]);
  const daysUntilPayment = (date) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse('2026-11-05T00:00:00Z')) / 86400000);
  assert.deepEqual(groups[0].dueDates, ['2026-11-03', '2026-11-07']);
  assert.equal(matchesPaymentStatus(groups, 'upcoming', daysUntilPayment), true);
  assert.equal(matchesPaymentStatus(groups, 'overdue', daysUntilPayment), true);
  assert.equal(matchesPaymentStatus(groups, 'upcoming', () => 4), false);
});

test('clasifica recordatorios con más de tres días y respeta los límites de los demás estados', () => {
  const installments = [{ dueDates: ['fecha'] }];
  for (const [days, expected] of [[-1, 'overdue'], [0, 'upcoming'], [3, 'upcoming'], [4, 'reminder']]) {
    for (const status of ['overdue', 'upcoming', 'reminder']) {
      assert.equal(matchesPaymentStatus(installments, status, () => days), status === expected);
    }
  }
  assert.equal(matchesPaymentStatus(installments, 'reminder', () => null), false);
});

test('la carga de cobros omite vencimientos futuros incluso en un mes con deuda', () => {
  const installments = groupOverdueInstallments([
    { fecha_compromiso: '2026-11-01', saldo: 25 },
    { fecha_compromiso: '2026-11-12', saldo: 75 },
    { fecha_compromiso: '2026-11-30', saldo: 15 },
    { fecha_compromiso: '2026-12-01', saldo: 45 },
  ], '2026-11-20');
  assert.deepEqual(campaignDebtColumns({ installments, pendingTotal: 100 }), {
    'Mes 1': 100, 'Mes 2': 0, 'Mes 3': 0, TOTAL: 100,
  });
});

test('genera las columnas requeridas por la campaña de cobros desde Consulta SAP', () => {
  assert.deepEqual(campaignDebtColumns({
    pendingTotal: 1000,
    installments: [
      { total: 100 },
      { total: 200 },
      { total: 300 },
      { total: 400 },
    ],
  }), {
    'Mes 1': 100,
    'Mes 2': 200,
    'Mes 3': 300,
    TOTAL: 1000,
  });
});

test('completa con cero los meses inexistentes sin alterar el total del lote', () => {
  assert.deepEqual(campaignDebtColumns({
    pendingTotal: 250,
    installments: [{ total: 250 }],
  }), {
    'Mes 1': 250,
    'Mes 2': 0,
    'Mes 3': 0,
    TOTAL: 250,
  });
});
