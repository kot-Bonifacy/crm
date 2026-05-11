/**
 * Moduł raportów (Faza 13).
 *
 * Założenia (decyzje Fazy 13):
 *   - Do wszystkich raportów liczymy WYŁĄCZNIE wizyty `status=COMPLETED`,
 *     żeby przychód był spójny z przyszłą Fazą 14 (prowizje).
 *   - Top usługi i top pracowników rankujemy po przychodzie (suma cen).
 *   - No-show% = NO_SHOW / (NO_SHOW + COMPLETED) w przedziale, jako string
 *     "12.50" (2 miejsca po przecinku) lub `null` gdy mianownik = 0.
 *   - Eksport CSV (`type=appointments`) zwraca WSZYSTKIE wizyty z przedziału
 *     (COMPLETED, NO_SHOW, CANCELLED) z kolumną `status`, żeby księgowa
 *     filtrowała sobie sama. Pomijamy `BOOKED`/`CONFIRMED` z przyszłości
 *     (i tak nie są księgowe).
 *
 * Zakres dat (`from`/`to`): interpretowany jako [from 00:00, to 23:59:59.999]
 * w strefie procesu (Europe/Warsaw), zgodnie z konwencją z Fazy 7.
 */

import { Prisma } from '@prisma/client';
import {
  AppointmentStatusSchema,
  type ReportEmployeePerformanceItem,
  type ReportEmployeesPerformanceResponse,
  type ReportRevenueByDay,
  type ReportRevenueResponse,
  type ReportTopServiceItem,
  type ReportTopServicesResponse,
  type ReportsRangeQuery,
  type TopServicesQuery,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { BadRequestError } from '../../utils/errors.js';
import { combineDateAndTime, dateOnlyLocal } from '../../utils/time.js';

// ---------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------

type Range = { from: Date; to: Date; fromIso: string; toIso: string };

function rangeBoundaries(q: ReportsRangeQuery): Range {
  const from = combineDateAndTime(q.from, '00:00');
  const to = combineDateAndTime(q.to, '23:59');
  // Dorzucamy 59.999 s/ms, żeby cały dzień `to` był włącznie.
  to.setSeconds(59, 999);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    throw new BadRequestError('Nieprawidłowy zakres dat.');
  }
  if (from.getTime() > to.getTime()) {
    throw new BadRequestError('Zakres dat odwrócony — `from` po `to`.');
  }
  return { from, to, fromIso: q.from, toIso: q.to };
}

function decimalToFixed(d: Prisma.Decimal | number | string | null | undefined): string {
  if (d === null || d === undefined) return '0.00';
  // Prisma.Decimal ma metodę toFixed; number/string fallbackiem.
  if (typeof d === 'object' && 'toFixed' in d) return d.toFixed(2);
  return Number(d).toFixed(2);
}

function formatPercent(numerator: number, denominator: number): string | null {
  if (denominator === 0) return null;
  return ((numerator / denominator) * 100).toFixed(2);
}

function average(total: Prisma.Decimal | number, count: number): string {
  if (count === 0) return '0.00';
  const totalNum = typeof total === 'number' ? total : Number(total.toString());
  return (totalNum / count).toFixed(2);
}

/** Lista wszystkich dni w przedziale (włącznie z brzegami) jako "YYYY-MM-DD". */
function enumerateDays(fromIso: string, toIso: string): string[] {
  const out: string[] = [];
  const d = combineDateAndTime(fromIso, '00:00');
  const end = combineDateAndTime(toIso, '00:00');
  while (d.getTime() <= end.getTime()) {
    out.push(dateOnlyLocal(d));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

// ---------------------------------------------------------------------
// 1. Revenue
// ---------------------------------------------------------------------

export async function getRevenue(q: ReportsRangeQuery): Promise<ReportRevenueResponse> {
  const range = rangeBoundaries(q);

  // Pobieramy wszystkie wizyty z przedziału (COMPLETED + NO_SHOW), żeby
  // jednym zapytaniem policzyć przychód i no-show%.
  const rows = await prisma.appointment.findMany({
    where: {
      startAt: { gte: range.from, lte: range.to },
      status: { in: ['COMPLETED', 'NO_SHOW'] },
    },
    select: {
      startAt: true,
      status: true,
      totalPrice: true,
    },
    orderBy: { startAt: 'asc' },
  });

  let totalRevenue = new Prisma.Decimal(0);
  let completedCount = 0;
  let noShowCount = 0;
  const byDayMap = new Map<string, { revenue: Prisma.Decimal; count: number }>();

  for (const r of rows) {
    if (r.status === 'COMPLETED') {
      completedCount += 1;
      totalRevenue = totalRevenue.add(r.totalPrice);
      const key = dateOnlyLocal(r.startAt);
      const bucket = byDayMap.get(key) ?? { revenue: new Prisma.Decimal(0), count: 0 };
      bucket.revenue = bucket.revenue.add(r.totalPrice);
      bucket.count += 1;
      byDayMap.set(key, bucket);
    } else if (r.status === 'NO_SHOW') {
      noShowCount += 1;
    }
  }

  const byDay: ReportRevenueByDay[] = enumerateDays(range.fromIso, range.toIso).map((date) => {
    const bucket = byDayMap.get(date);
    return {
      date,
      revenue: bucket ? decimalToFixed(bucket.revenue) : '0.00',
      appointmentsCount: bucket ? bucket.count : 0,
    };
  });

  return {
    from: range.fromIso,
    to: range.toIso,
    totalRevenue: decimalToFixed(totalRevenue),
    appointmentsCount: completedCount,
    averageAppointmentValue: average(totalRevenue, completedCount),
    noShowCount,
    noShowRate: formatPercent(noShowCount, noShowCount + completedCount),
    byDay,
  };
}

// ---------------------------------------------------------------------
// 2. Top services
// ---------------------------------------------------------------------

export async function getTopServices(q: TopServicesQuery): Promise<ReportTopServicesResponse> {
  const range = rangeBoundaries(q);

  // Bierzemy wszystkie pozycje AppointmentService z wizyt COMPLETED,
  // sumujemy w Node — SQLite agreguje Decimal jako TEXT i Prisma
  // groupBy nie zsumuje tego nam czysto, więc liczymy ręcznie.
  const items = await prisma.appointmentService.findMany({
    where: {
      appointment: {
        status: 'COMPLETED',
        startAt: { gte: range.from, lte: range.to },
      },
    },
    select: {
      serviceId: true,
      price: true,
      service: { select: { name: true, category: true } },
    },
  });

  type Bucket = {
    serviceId: number;
    name: string;
    category: string | null;
    count: number;
    revenue: Prisma.Decimal;
  };
  const buckets = new Map<number, Bucket>();
  for (const it of items) {
    const b =
      buckets.get(it.serviceId) ??
      ({
        serviceId: it.serviceId,
        name: it.service.name,
        category: it.service.category,
        count: 0,
        revenue: new Prisma.Decimal(0),
      } satisfies Bucket);
    b.count += 1;
    b.revenue = b.revenue.add(it.price);
    buckets.set(it.serviceId, b);
  }

  const sorted = Array.from(buckets.values())
    .sort((a, b) => {
      // Sortuj malejąco po przychodzie. Tie-break po liczbie wykonań,
      // dalej po nazwie (deterministyczna kolejność dla testów).
      const cmp = b.revenue.comparedTo(a.revenue);
      if (cmp !== 0) return cmp;
      if (b.count !== a.count) return b.count - a.count;
      return a.name.localeCompare(b.name);
    })
    .slice(0, q.limit);

  const top: ReportTopServiceItem[] = sorted.map((b) => ({
    serviceId: b.serviceId,
    name: b.name,
    category: b.category,
    count: b.count,
    revenue: decimalToFixed(b.revenue),
  }));

  return { from: range.fromIso, to: range.toIso, items: top };
}

// ---------------------------------------------------------------------
// 3. Employees performance
// ---------------------------------------------------------------------

export async function getEmployeesPerformance(
  q: ReportsRangeQuery,
): Promise<ReportEmployeesPerformanceResponse> {
  const range = rangeBoundaries(q);

  const rows = await prisma.appointment.findMany({
    where: {
      startAt: { gte: range.from, lte: range.to },
      status: { in: ['COMPLETED', 'NO_SHOW'] },
    },
    select: {
      employeeId: true,
      status: true,
      totalPrice: true,
      employee: {
        select: { id: true, firstName: true, lastName: true, color: true },
      },
    },
  });

  type Bucket = {
    userId: number;
    firstName: string;
    lastName: string;
    color: string | null;
    completed: number;
    noShow: number;
    revenue: Prisma.Decimal;
  };
  const buckets = new Map<number, Bucket>();
  for (const r of rows) {
    const b =
      buckets.get(r.employeeId) ??
      ({
        userId: r.employeeId,
        firstName: r.employee.firstName,
        lastName: r.employee.lastName,
        color: r.employee.color,
        completed: 0,
        noShow: 0,
        revenue: new Prisma.Decimal(0),
      } satisfies Bucket);
    if (r.status === 'COMPLETED') {
      b.completed += 1;
      b.revenue = b.revenue.add(r.totalPrice);
    } else if (r.status === 'NO_SHOW') {
      b.noShow += 1;
    }
    buckets.set(r.employeeId, b);
  }

  const items: ReportEmployeePerformanceItem[] = Array.from(buckets.values())
    .map((b) => ({
      userId: b.userId,
      firstName: b.firstName,
      lastName: b.lastName,
      color: b.color,
      appointmentsCount: b.completed,
      revenue: decimalToFixed(b.revenue),
      averageAppointmentValue: average(b.revenue, b.completed),
      noShowCount: b.noShow,
      noShowRate: formatPercent(b.noShow, b.noShow + b.completed),
    }))
    .sort((a, b) => {
      const cmp = Number(b.revenue) - Number(a.revenue);
      if (cmp !== 0) return cmp;
      if (b.appointmentsCount !== a.appointmentsCount) {
        return b.appointmentsCount - a.appointmentsCount;
      }
      return `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`);
    });

  return { from: range.fromIso, to: range.toIso, items };
}

// ---------------------------------------------------------------------
// 4. Export CSV (lista wizyt z przedziału)
// ---------------------------------------------------------------------

const CSV_HEADERS = [
  'data',
  'godzina',
  'pracownik',
  'klient',
  'telefon',
  'usługi',
  'czas (min)',
  'cena',
  'status',
  'zrodlo',
] as const;

function csvEscape(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'number' ? String(v) : v;
  // Cudzysłowiacz tylko gdy potrzeba (przecinek, cudzysłów, nowa linia).
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function localDateTime(d: Date): { date: string; time: string } {
  return {
    date: dateOnlyLocal(d),
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
}

export async function exportAppointmentsCsv(q: ReportsRangeQuery): Promise<string> {
  const range = rangeBoundaries(q);

  const rows = await prisma.appointment.findMany({
    where: {
      startAt: { gte: range.from, lte: range.to },
      // Pomijamy BOOKED/CONFIRMED z przyszłości — to nie są dane księgowe.
      status: { in: ['COMPLETED', 'NO_SHOW', 'CANCELLED'] },
    },
    select: {
      startAt: true,
      totalPrice: true,
      totalDuration: true,
      status: true,
      source: true,
      client: {
        select: { firstName: true, lastName: true, phone: true, anonymizedAt: true },
      },
      employee: { select: { firstName: true, lastName: true } },
      services: {
        select: { service: { select: { name: true } }, order: true },
        orderBy: { order: 'asc' },
      },
    },
    orderBy: { startAt: 'asc' },
  });

  const lines: string[] = [];
  lines.push(CSV_HEADERS.map(csvEscape).join(','));

  for (const r of rows) {
    const dt = localDateTime(r.startAt);
    const clientName = r.client.anonymizedAt
      ? '[anonimizowany]'
      : `${r.client.firstName}${r.client.lastName ? ` ${r.client.lastName}` : ''}`;
    const phone = r.client.anonymizedAt ? '' : r.client.phone;
    const services = r.services.map((s) => s.service.name).join(' + ');
    const status = AppointmentStatusSchema.parse(r.status);

    lines.push(
      [
        csvEscape(dt.date),
        csvEscape(dt.time),
        csvEscape(`${r.employee.firstName} ${r.employee.lastName}`),
        csvEscape(clientName),
        csvEscape(phone),
        csvEscape(services),
        csvEscape(r.totalDuration),
        csvEscape(decimalToFixed(r.totalPrice)),
        csvEscape(status),
        csvEscape(r.source),
      ].join(','),
    );
  }

  // BOM ﻿, żeby Excel automatycznie wykrył UTF-8 i polskie znaki.
  // CRLF — domyślny separator CSV w Windowsie i kompatybilny z Linuxem.
  return '﻿' + lines.join('\r\n') + '\r\n';
}
