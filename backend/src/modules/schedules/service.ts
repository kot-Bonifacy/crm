import {
  type Role,
  type ScheduleBlock,
  type WeeklySchedulePut,
  type WeeklyScheduleResponse,
} from '@crm/shared';
import { prisma } from '../../infra/prisma.js';
import { audit } from '../../utils/audit.js';
import { BadRequestError, NotFoundError } from '../../utils/errors.js';

type ActorCtx = {
  actorId: number;
  actorRole: Role;
  ip: string | null;
};

type ScheduleRow = {
  id: number;
  userId: number;
  weekday: number;
  startTime: string;
  endTime: string;
};

function toBlock(r: ScheduleRow): ScheduleBlock & { id: number } {
  return {
    id: r.id,
    weekday: r.weekday,
    startTime: r.startTime,
    endTime: r.endTime,
  };
}

/**
 * Sprawdza, że bloki w obrębie pojedynczego dnia tygodnia się nie nakładają.
 * Granice ekskluzywne — koniec jednego bloku może równać się początkowi drugiego
 * ("09:00–13:00" i "13:00–17:00" są legalne, choć rzadkie).
 */
function ensureNoOverlap(blocks: ScheduleBlock[]): void {
  const byDay = new Map<number, ScheduleBlock[]>();
  for (const b of blocks) {
    const arr = byDay.get(b.weekday) ?? [];
    arr.push(b);
    byDay.set(b.weekday, arr);
  }
  for (const [, arr] of byDay) {
    arr.sort((a, b) => a.startTime.localeCompare(b.startTime));
    for (let i = 1; i < arr.length; i++) {
      if (arr[i].startTime < arr[i - 1].endTime) {
        throw new BadRequestError('Bloki pracy w jednym dniu nakładają się.', {
          weekday: arr[i].weekday,
          a: { startTime: arr[i - 1].startTime, endTime: arr[i - 1].endTime },
          b: { startTime: arr[i].startTime, endTime: arr[i].endTime },
        });
      }
    }
  }
}

export async function getForUser(userId: number): Promise<WeeklyScheduleResponse> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('Pracownik nie istnieje.');

  const rows = await prisma.schedule.findMany({
    where: { userId, validTo: null },
    orderBy: [{ weekday: 'asc' }, { startTime: 'asc' }],
  });

  return { userId, blocks: rows.map(toBlock) };
}

/**
 * Zastępuje pełen tygodniowy grafik. MVP: jeden aktywny grafik, więc
 * stare wpisy fizycznie usuwamy i wstawiamy nowe. `validFrom`/`validTo`
 * zostają w schemie do wykorzystania w kolejnych fazach (historia).
 */
export async function replaceForUser(
  userId: number,
  input: WeeklySchedulePut,
  ctx: ActorCtx,
): Promise<WeeklyScheduleResponse> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new NotFoundError('Pracownik nie istnieje.');

  ensureNoOverlap(input.blocks);

  await prisma.$transaction([
    prisma.schedule.deleteMany({ where: { userId } }),
    ...(input.blocks.length > 0
      ? [
          prisma.schedule.createMany({
            data: input.blocks.map((b) => ({
              userId,
              weekday: b.weekday,
              startTime: b.startTime,
              endTime: b.endTime,
            })),
          }),
        ]
      : []),
  ]);

  await audit({
    userId: ctx.actorId,
    action: 'schedule.update',
    entity: 'User',
    entityId: String(userId),
    ip: ctx.ip,
    metadata: { blocksCount: input.blocks.length },
  });

  return getForUser(userId);
}
