/* eslint-disable no-console */
import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  const empServices = await prisma.employeeService.findMany({
    include: {
      user: { select: { firstName: true, lastName: true } },
      service: { select: { name: true } },
    },
    orderBy: [{ userId: 'asc' }, { serviceId: 'asc' }],
  });
  const gallery = await prisma.galleryItem.findMany({
    include: {
      user: { select: { firstName: true, lastName: true } },
      service: { select: { name: true } },
    },
    orderBy: [{ userId: 'asc' }, { order: 'asc' }],
  });

  console.log('===== EmployeeService (' + empServices.length + ') =====');
  console.table(
    empServices.map((es) => ({
      userId: es.userId,
      who: `${es.user.firstName} ${es.user.lastName}`,
      serviceId: es.serviceId,
      service: es.service.name,
      customDuration: es.customDurationMinutes,
      customPrice: es.customPrice?.toString() ?? null,
    })),
  );

  console.log('\n===== GalleryItem (' + gallery.length + ') =====');
  console.table(
    gallery.map((g) => ({
      id: g.id,
      userId: g.userId,
      who: `${g.user.firstName} ${g.user.lastName}`,
      service: g.service?.name ?? null,
      order: g.order,
      caption: g.caption?.slice(0, 30) ?? null,
      url: g.imageUrl,
      createdAt: g.createdAt.toISOString(),
    })),
  );
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
