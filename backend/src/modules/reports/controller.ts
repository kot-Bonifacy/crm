import type { Request, Response } from 'express';
import type {
  ReportEmployeesPerformanceResponse,
  ReportRevenueResponse,
  ReportTopServicesResponse,
  ReportsExportQuery,
  ReportsRangeQuery,
  TopServicesQuery,
} from '@crm/shared';
import * as service from './service.js';

export async function getRevenue(
  req: Request,
  res: Response<ReportRevenueResponse>,
): Promise<void> {
  const result = await service.getRevenue(req.query as unknown as ReportsRangeQuery);
  res.json(result);
}

export async function getTopServices(
  req: Request,
  res: Response<ReportTopServicesResponse>,
): Promise<void> {
  const result = await service.getTopServices(req.query as unknown as TopServicesQuery);
  res.json(result);
}

export async function getEmployeesPerformance(
  req: Request,
  res: Response<ReportEmployeesPerformanceResponse>,
): Promise<void> {
  const result = await service.getEmployeesPerformance(
    req.query as unknown as ReportsRangeQuery,
  );
  res.json(result);
}

export async function getExport(req: Request, res: Response): Promise<void> {
  const q = req.query as unknown as ReportsExportQuery;
  const csv = await service.exportAppointmentsCsv(q);
  const filename = `wizyty_${q.from}_${q.to}.csv`;
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(csv);
}
