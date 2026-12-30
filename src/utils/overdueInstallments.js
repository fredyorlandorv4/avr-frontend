const monthNames = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

const field = (source, keys, fallback = '') => {
  for (const key of keys) {
    if (source?.[key] !== undefined && source[key] !== null && source[key] !== '') return source[key];
  }
  return fallback;
};

function validDate(value) {
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const [, year, month, day] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? { year, month } : null;
}

export function groupOverdueInstallments(installments, today) {
  if (!Array.isArray(installments)) return [];
  const groups = new Map();

  installments.forEach((installment, index) => {
    const rawDate = field(installment, ['fecha_compromiso', 'fecha_vencimiento', 'fecha_pago']);
    const dueDate = /^\d{4}-\d{2}-\d{2}(?:$|[T ])/.test(String(rawDate))
      ? String(rawDate).slice(0, 10) : rawDate;
    const date = validDate(dueDate);
    const key = date ? `${date.year}-${String(date.month).padStart(2, '0')}` : `sin-fecha-${index}`;
    const balance = Number(field(installment, ['total_a_pagar', 'saldo', 'monto_pendiente'], 0)) || 0;
    const overdueCents = date && today && dueDate < today && balance > 0 ? Math.round(balance * 100) : 0;
    const group = groups.get(key);

    if (group) {
      group.totalCents += Math.round(balance * 100);
      if (today) group.overdueCents += overdueCents;
      if (date && balance > 0) group.dueDates.add(dueDate);
      // Ante varias fechas del mismo mes se muestra la primera que vence.
      if (String(dueDate) < String(group.dueDate)) {
        group.dueDate = dueDate;
        group.age = field(installment, ['antiguedad'], '—');
      }
    } else {
      groups.set(key, {
        key,
        dueDate,
        age: field(installment, ['antiguedad'], '—'),
        concept: date ? `Cuota ${monthNames[date.month - 1]}` : field(installment, ['concepto', 'description'], '—'),
        totalCents: Math.round(balance * 100),
        ...(today ? { overdueCents } : {}),
        dueDates: new Set(date && balance > 0 ? [dueDate] : []),
      });
    }
  });

  return [...groups.values()]
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .map((group, index) => ({
      ...group,
      dueDates: [...group.dueDates].sort(),
      number: index + 1,
      total: group.totalCents / 100,
    }));
}

export function overdueMonthCount(installments, today) {
  const months = new Set();
  for (const installment of installments) {
    for (const date of installment.dueDates) {
      if (date < today) months.add(date.slice(0, 7));
    }
  }
  return months.size;
}

// Conserva deudas anteriores y del mes actual; las cuotas posteriores no son
// recordatorios del mes. Las cuotas sin fecha siguen visibles para revisión.
export function currentMonthBuildingInstallments(installments, today) {
  const currentMonth = String(today).slice(0, 7);
  return installments.filter((installment) => {
    const dueDate = String(installment.dueDate || '').slice(0, 10);
    return !validDate(dueDate) || dueDate.slice(0, 7) <= currentMonth;
  });
}

// Calcula antes de agrupar por mes: dentro de un mismo mes puede haber
// cuotas vencidas y otras que todavía no vencen.
export function overdueInstallmentTotal(installments, today) {
  if (!validDate(today) || !Array.isArray(installments)) return 0;
  const cents = installments.reduce((sum, installment) => {
    const rawDate = field(installment, ['fecha_compromiso', 'fecha_vencimiento', 'fecha_pago']);
    const dueDate = String(rawDate).slice(0, 10);
    if (!validDate(dueDate) || dueDate >= today) return sum;
    const balance = Number(field(installment, ['total_a_pagar', 'saldo', 'monto_pendiente'], 0)) || 0;
    return sum + Math.round(balance * 100);
  }, 0);
  return cents / 100;
}

export function matchesPaymentStatus(installments, status, daysUntilPayment) {
  if (status === 'all') return true;
  return installments.some((installment) =>
    (installment.dueDates || [installment.dueDate]).some((date) => {
      const days = daysUntilPayment(date);
      if (days === null) return false;
      if (status === 'upcoming') return days >= 0 && days <= 3;
      if (status === 'reminder') return days > 3;
      return status === 'overdue' && days < 0;
    }),
  );
}

export function campaignDebtColumns(lot) {
  const installments = Array.isArray(lot?.installments) ? lot.installments : [];
  const monthAmounts = installments
    .map(item => item?.overdueCents == null ? Number(item?.total) : item.overdueCents / 100)
    .filter(amount => amount > 0)
    .slice(0, 3);

  return {
    'Mes 1': monthAmounts[0] || 0,
    'Mes 2': monthAmounts[1] || 0,
    'Mes 3': monthAmounts[2] || 0,
    TOTAL: Number(lot?.pendingTotal) || 0,
  };
}
