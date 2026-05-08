import { Prisma } from '@prisma/client';
import type {
  ServiceCreateRequest,
  ServiceItem,
  ServiceListQuery,
  ServiceUpdateRequest,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { ConflictError, NotFoundError } from '../../utils/errors.js';

type ActorCtx = {
  actorId: number;
  ip: string | null;
};

type ServiceRow = {
  id: number;
  name: string;
  description: string | null;
  durationMinutes: number;
  price: Prisma.Decimal;
  category: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};

function toItem(s: ServiceRow): ServiceItem {
  return {
    id: s.id,
    name: s.name,
    description: s.description,
    durationMinutes: s.durationMinutes,
    price: s.price.toFixed(2),
    category: s.category,
    active: s.active,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}

export async function list(query: ServiceListQuery): Promise<ServiceItem[]> {
  const where: Prisma.ServiceWhereInput = {};
  if (query.active === 'true') where.active = true;
  else if (query.active === 'false') where.active = false;
  if (query.category) where.category = query.category;
  if (query.search) {
    where.OR = [
      { name: { contains: query.search } },
      { description: { contains: query.search } },
    ];
  }
  const rows = await prisma.service.findMany({
    where,
    orderBy: [{ active: 'desc' }, { category: 'asc' }, { name: 'asc' }],
  });
  return rows.map(toItem);
}

export async function get(id: number): Promise<ServiceItem> {
  const row = await prisma.service.findUnique({ where: { id } });
  if (!row) throw new NotFoundError('Usługa nie istnieje.');
  return toItem(row);
}

export async function create(input: ServiceCreateRequest, ctx: ActorCtx): Promise<ServiceItem> {
  // SQLite jest case-insensitive dla LIKE z domyślnym collation, ale sprawdzamy duplikaty
  // tylko exact match w obrębie aktywnych — dwa salony usług o tej samej nazwie są podejrzane.
  const existing = await prisma.service.findFirst({
    where: { name: input.name, active: true },
  });
  if (existing) {
    throw new ConflictError('Aktywna usługa o tej nazwie już istnieje.');
  }
  const row = await prisma.service.create({
    data: {
      name: input.name,
      description: input.description ?? null,
      durationMinutes: input.durationMinutes,
      price: new Prisma.Decimal(input.price),
      category: input.category ?? null,
      active: true,
    },
  });
  await audit({
    userId: ctx.actorId,
    action: 'service.create',
    entity: 'Service',
    entityId: String(row.id),
    ip: ctx.ip,
    metadata: { name: row.name },
  });
  return toItem(row);
}

export async function update(
  id: number,
  input: ServiceUpdateRequest,
  ctx: ActorCtx,
): Promise<ServiceItem> {
  const current = await prisma.service.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Usługa nie istnieje.');

  if (input.name && input.name !== current.name) {
    const dup = await prisma.service.findFirst({
      where: { name: input.name, active: true, NOT: { id } },
    });
    if (dup) throw new ConflictError('Aktywna usługa o tej nazwie już istnieje.');
  }

  const data: Prisma.ServiceUpdateInput = {};
  if (input.name !== undefined) data.name = input.name;
  if (input.description !== undefined) data.description = input.description ?? null;
  if (input.durationMinutes !== undefined) data.durationMinutes = input.durationMinutes;
  if (input.price !== undefined) data.price = new Prisma.Decimal(input.price);
  if (input.category !== undefined) data.category = input.category ?? null;
  if (input.active !== undefined) data.active = input.active;

  const row = await prisma.service.update({ where: { id }, data });
  await audit({
    userId: ctx.actorId,
    action: 'service.update',
    entity: 'Service',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { fields: Object.keys(data) },
  });
  return toItem(row);
}

export async function deactivate(id: number, ctx: ActorCtx): Promise<ServiceItem> {
  const current = await prisma.service.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Usługa nie istnieje.');
  if (!current.active) return toItem(current);
  const row = await prisma.service.update({ where: { id }, data: { active: false } });
  await audit({
    userId: ctx.actorId,
    action: 'service.deactivate',
    entity: 'Service',
    entityId: String(id),
    ip: ctx.ip,
  });
  return toItem(row);
}

export async function activate(id: number, ctx: ActorCtx): Promise<ServiceItem> {
  const current = await prisma.service.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Usługa nie istnieje.');
  if (current.active) return toItem(current);
  // Aktywując sprawdź konflikt nazwy z inną aktywną.
  const dup = await prisma.service.findFirst({
    where: { name: current.name, active: true, NOT: { id } },
  });
  if (dup) throw new ConflictError('Inna aktywna usługa ma już tę nazwę.');
  const row = await prisma.service.update({ where: { id }, data: { active: true } });
  await audit({
    userId: ctx.actorId,
    action: 'service.activate',
    entity: 'Service',
    entityId: String(id),
    ip: ctx.ip,
  });
  return toItem(row);
}
