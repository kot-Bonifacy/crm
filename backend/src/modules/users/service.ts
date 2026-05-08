import bcrypt from 'bcrypt';
import { Prisma } from '@prisma/client';
import {
  RoleSchema,
  type Role,
  type UserCreateRequest,
  type UserDetail,
  type UserDirectoryItem,
  type UserDirectoryQuery,
  type UserListItem,
  type UserListQuery,
  type UserServicesUpdateRequest,
  type UserUpdateRequest,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors.js';

const BCRYPT_COST = 12;

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

type UserRow = {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  role: string;
  active: boolean;
  bookable: boolean;
  color: string | null;
  bio: string | null;
  createdAt: Date;
  updatedAt: Date;
};

function toListItem(u: UserRow, servicesCount: number): UserListItem {
  return {
    id: u.id,
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    role: RoleSchema.parse(u.role),
    active: u.active,
    bookable: u.bookable,
    color: u.color,
    bio: u.bio,
    servicesCount,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}

function toDetail(u: UserRow, serviceIds: number[]): UserDetail {
  return {
    id: u.id,
    email: u.email,
    firstName: u.firstName,
    lastName: u.lastName,
    role: RoleSchema.parse(u.role),
    active: u.active,
    bookable: u.bookable,
    color: u.color,
    bio: u.bio,
    serviceIds,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString(),
  };
}

export async function list(query: UserListQuery): Promise<UserListItem[]> {
  const where: Prisma.UserWhereInput = {};
  if (query.active === 'true') where.active = true;
  else if (query.active === 'false') where.active = false;
  if (query.role) where.role = query.role;
  if (query.search) {
    where.OR = [
      { firstName: { contains: query.search } },
      { lastName: { contains: query.search } },
      { email: { contains: query.search } },
    ];
  }

  const rows = await prisma.user.findMany({
    where,
    include: { _count: { select: { services: true } } },
    orderBy: [{ active: 'desc' }, { lastName: 'asc' }, { firstName: 'asc' }],
  });

  return rows.map((r) => toListItem(r, r._count.services));
}

/**
 * Skrócony katalog — bez emaila, bio, daty utworzenia. Używane przez moduły,
 * które tylko muszą "wybrać kogoś" (grafik, wizyty). Dostępne dla każdego
 * zalogowanego, w przeciwieństwie do pełnego `list()` ograniczonego do admina.
 *
 * Filtr `bookable=true` ogranicza do pracowników wykonujących usługi
 * (kalendarz wizyt, portal publiczny). Bez filtra zwraca wszystkich aktywnych
 * — np. grafik recepcji też trzeba móc edytować.
 */
export async function directory(query: UserDirectoryQuery = {}): Promise<UserDirectoryItem[]> {
  const where: Prisma.UserWhereInput = { active: true };
  if (query.bookable === 'true') where.bookable = true;
  else if (query.bookable === 'false') where.bookable = false;

  const rows = await prisma.user.findMany({
    where,
    select: {
      id: true,
      firstName: true,
      lastName: true,
      role: true,
      bookable: true,
      color: true,
      active: true,
    },
    orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    firstName: r.firstName,
    lastName: r.lastName,
    role: RoleSchema.parse(r.role),
    bookable: r.bookable,
    color: r.color,
    active: r.active,
  }));
}

export async function get(id: number): Promise<UserDetail> {
  const row = await prisma.user.findUnique({
    where: { id },
    include: { services: { select: { serviceId: true } } },
  });
  if (!row) throw new NotFoundError('Pracownik nie istnieje.');
  return toDetail(
    row,
    row.services.map((s) => s.serviceId),
  );
}

export async function create(input: UserCreateRequest, ctx: ActorCtx): Promise<UserDetail> {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) throw new ConflictError('Użytkownik o tym e-mailu już istnieje.');

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);

  const row = await prisma.user.create({
    data: {
      email: input.email,
      passwordHash,
      firstName: input.firstName,
      lastName: input.lastName,
      role: input.role,
      bookable: input.bookable ?? false,
      color: input.color ?? null,
      bio: input.bio ?? null,
      active: true,
    },
  });

  await audit({
    userId: ctx.actorId,
    action: 'user.create',
    entity: 'User',
    entityId: String(row.id),
    ip: ctx.ip,
    metadata: { role: row.role, email: row.email },
  });

  return toDetail(row, []);
}

export async function update(
  id: number,
  input: UserUpdateRequest,
  ctx: ActorCtx,
): Promise<UserDetail> {
  const current = await prisma.user.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Pracownik nie istnieje.');

  // Anti-samosabotaż: admin nie może odebrać sobie roli ADMIN ani się dezaktywować.
  if (ctx.actorId === id) {
    if (input.role !== undefined && input.role !== 'ADMIN') {
      throw new BadRequestError('Nie możesz odebrać sobie roli administratora.');
    }
    if (input.active === false) {
      throw new BadRequestError('Nie możesz dezaktywować własnego konta.');
    }
  }

  // Nie można zostawić systemu bez ADMIN-a.
  const willLoseAdmin =
    current.role === 'ADMIN' && input.role !== undefined && input.role !== 'ADMIN';
  const willBeDeactivated = current.role === 'ADMIN' && input.active === false;
  if (willLoseAdmin || willBeDeactivated) {
    const otherActiveAdmins = await prisma.user.count({
      where: { role: 'ADMIN', active: true, NOT: { id } },
    });
    if (otherActiveAdmins === 0) {
      throw new BadRequestError(
        'To jedyny aktywny administrator — nie można zmienić roli ani dezaktywować.',
      );
    }
  }

  if (input.email && input.email !== current.email) {
    const dup = await prisma.user.findUnique({ where: { email: input.email } });
    if (dup) throw new ConflictError('Użytkownik o tym e-mailu już istnieje.');
  }

  // bookable=false dozwolone tylko gdy pracownik nie ma jeszcze przypisanych usług —
  // inaczej cichy kasaż specjalizacji. Wymuszamy najpierw wyczyszczenie usług.
  if (input.bookable === false && current.bookable) {
    const servicesCount = await prisma.employeeService.count({ where: { userId: id } });
    if (servicesCount > 0) {
      throw new BadRequestError(
        'Nie można odznaczyć "Wykonuje usługi" — pracownik ma przypisane specjalizacje. ' +
          'Najpierw je usuń.',
      );
    }
  }

  const data: Prisma.UserUpdateInput = {};
  if (input.email !== undefined) data.email = input.email;
  if (input.firstName !== undefined) data.firstName = input.firstName;
  if (input.lastName !== undefined) data.lastName = input.lastName;
  if (input.role !== undefined) data.role = input.role;
  if (input.active !== undefined) data.active = input.active;
  if (input.bookable !== undefined) data.bookable = input.bookable;
  if (input.color !== undefined) data.color = input.color ?? null;
  if (input.bio !== undefined) data.bio = input.bio ?? null;

  await prisma.user.update({ where: { id }, data });

  // Jeśli dezaktywowano — unieważnij wszystkie aktywne refresh tokeny (wyloguj sesje).
  if (input.active === false && current.active) {
    await prisma.refreshToken.updateMany({
      where: { userId: id, revoked: false },
      data: { revoked: true },
    });
  }

  await audit({
    userId: ctx.actorId,
    action: 'user.update',
    entity: 'User',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { fields: Object.keys(data) },
  });

  return get(id);
}

export async function deactivate(id: number, ctx: ActorCtx): Promise<UserDetail> {
  const current = await prisma.user.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Pracownik nie istnieje.');
  if (ctx.actorId === id) {
    throw new BadRequestError('Nie możesz dezaktywować własnego konta.');
  }
  if (current.role === 'ADMIN' && current.active) {
    const others = await prisma.user.count({
      where: { role: 'ADMIN', active: true, NOT: { id } },
    });
    if (others === 0) {
      throw new BadRequestError('To jedyny aktywny administrator — nie można dezaktywować.');
    }
  }
  if (!current.active) return get(id);

  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { active: false } }),
    prisma.refreshToken.updateMany({
      where: { userId: id, revoked: false },
      data: { revoked: true },
    }),
  ]);

  await audit({
    userId: ctx.actorId,
    action: 'user.deactivate',
    entity: 'User',
    entityId: String(id),
    ip: ctx.ip,
  });

  return get(id);
}

export async function activate(id: number, ctx: ActorCtx): Promise<UserDetail> {
  const current = await prisma.user.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Pracownik nie istnieje.');
  if (current.active) return get(id);
  await prisma.user.update({ where: { id }, data: { active: true } });
  await audit({
    userId: ctx.actorId,
    action: 'user.activate',
    entity: 'User',
    entityId: String(id),
    ip: ctx.ip,
  });
  return get(id);
}

export async function resetPassword(
  id: number,
  password: string,
  ctx: ActorCtx,
): Promise<void> {
  const current = await prisma.user.findUnique({ where: { id } });
  if (!current) throw new NotFoundError('Pracownik nie istnieje.');
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { passwordHash } }),
    // Reset hasła = wyloguj wszystkie istniejące sesje.
    prisma.refreshToken.updateMany({
      where: { userId: id, revoked: false },
      data: { revoked: true },
    }),
  ]);
  await audit({
    userId: ctx.actorId,
    action: 'user.password_reset',
    entity: 'User',
    entityId: String(id),
    ip: ctx.ip,
  });
}

export async function setServices(
  id: number,
  input: UserServicesUpdateRequest,
  ctx: ActorCtx,
): Promise<UserDetail> {
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw new NotFoundError('Pracownik nie istnieje.');

  const uniqueIds = Array.from(new Set(input.serviceIds));

  // Specjalizacje można nadać tylko pracownikowi oznaczonemu jako bookable
  // (= wykonuje usługi). Czyszczenie listy (uniqueIds = []) jest dozwolone
  // niezależnie — pozwala uporządkować dane przed odznaczeniem flagi.
  if (uniqueIds.length > 0 && !user.bookable) {
    throw new BadRequestError(
      'Pracownik nie jest oznaczony jako wykonujący usługi. ' +
        'Najpierw zaznacz "Wykonuje usługi" w profilu pracownika.',
    );
  }

  if (uniqueIds.length > 0) {
    const found = await prisma.service.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, active: true },
    });
    if (found.length !== uniqueIds.length) {
      throw new BadRequestError('Co najmniej jedna z usług nie istnieje.');
    }
    const inactive = found.filter((f) => !f.active).map((f) => f.id);
    if (inactive.length > 0) {
      throw new BadRequestError(
        `Nie można przypisać nieaktywnych usług: ${inactive.join(', ')}.`,
      );
    }
  }

  await prisma.$transaction([
    prisma.employeeService.deleteMany({ where: { userId: id } }),
    ...(uniqueIds.length > 0
      ? [
          prisma.employeeService.createMany({
            data: uniqueIds.map((serviceId) => ({ userId: id, serviceId })),
          }),
        ]
      : []),
  ]);

  await audit({
    userId: ctx.actorId,
    action: 'user.services.set',
    entity: 'User',
    entityId: String(id),
    ip: ctx.ip,
    metadata: { serviceIds: uniqueIds },
  });

  return get(id);
}
