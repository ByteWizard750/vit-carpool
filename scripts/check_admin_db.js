const { PrismaClient } = require('/app/packages/db/dist/index.js');
const prisma = new PrismaClient();

async function main() {
  console.log("=== CHECKING USER RECORD FOR admin.safety@vitstudent.ac.in ===");
  const targetUser = await prisma.user.findUnique({
    where: { email: 'admin.safety@vitstudent.ac.in' },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      isSuspended: true,
      verificationStatus: true,
      audience: true,
      createdAt: true,
      updatedAt: true,
    }
  });
  console.log('TARGET_USER:', JSON.stringify(targetUser, null, 2));

  console.log("\n=== CHECKING ALL SUPER_ADMIN, ADMIN, MODERATOR USERS ===");
  const adminUsers = await prisma.user.findMany({
    where: {
      role: { in: ['SUPER_ADMIN', 'ADMIN', 'MODERATOR'] }
    },
    select: {
      id: true,
      email: true,
      fullName: true,
      role: true,
      isSuspended: true,
      verificationStatus: true,
      createdAt: true,
    }
  });
  console.log('ADMIN_USERS_COUNT:', adminUsers.length);
  console.log('ADMIN_USERS:', JSON.stringify(adminUsers, null, 2));

  console.log("\n=== TOTAL USER COUNT IN DATABASE ===");
  const totalCount = await prisma.user.count();
  console.log('TOTAL_USERS_IN_DB:', totalCount);

  console.log("\n=== RECENT AUDIT LOGS ===");
  const recentAudits = await prisma.auditLog.findMany({
    take: 10,
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      action: true,
      actorId: true,
      actorRole: true,
      targetType: true,
      targetId: true,
      changes: true,
      createdAt: true,
    }
  });
  console.log('RECENT_AUDITS:', JSON.stringify(recentAudits, null, 2));
}

main()
  .catch((e) => {
    console.error('ERROR:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

