import { prisma } from '../db.js';

export async function deleteUserAccount(userId, database = prisma) {
  return database.$transaction(async (tx) => {
    const sessions = await tx.session.findMany();
    const sessionIds = sessions
      .filter((row) => row.data && typeof row.data === 'object' && row.data.userId === userId)
      .map((row) => row.sid);

    if (sessionIds.length) {
      await tx.authRequest.deleteMany({ where: { sessionId: { in: sessionIds } } });
      await tx.session.deleteMany({ where: { sid: { in: sessionIds } } });
    }

    return tx.user.delete({ where: { id: userId } });
  });
}
