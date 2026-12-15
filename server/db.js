import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis;
export const prisma = globalForPrisma.__accountlyPrisma || new PrismaClient();
if (process.env.NODE_ENV !== 'production') globalForPrisma.__accountlyPrisma = prisma;

export function connectDB() {
  return prisma.$connect();
}

export function disconnectDB() {
  return prisma.$disconnect();
}
