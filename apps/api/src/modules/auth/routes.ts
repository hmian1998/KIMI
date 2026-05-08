import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/async-handler.js';
import { authRequired, signToken } from '../../middleware/auth.js';
import { validateBody } from '../../middleware/validate.js';
import {
  resolveEffectiveAiAccess,
  resolveEffectiveApprovalAccess,
  resolveEffectiveFinanceAccess,
  resolveEffectiveModuleAccess,
  resolveEffectiveReportAccess
} from '../../utils/control-suite.js';
import { HttpError } from '../../utils/errors.js';

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1)
});

const resetSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(8)
});

const profileSchema = z.object({
  username: z.string().min(3)
});

export const authRouter = Router();

const authUserInclude = {
  userRoles: {
    include: {
      role: {
        include: {
          rolePermissions: {
            include: { permission: true }
          }
        }
      }
    }
  },
  userShops: true,
  roleProfile: true,
  employeeProfile: {
    select: {
      id: true,
      shopId: true,
      employeeNo: true,
      fullName: true,
      department: true,
      designation: true,
      isActive: true
    }
  }
} as const;

function normalizeUsername(value: string) {
  return value.trim().toLowerCase();
}

async function resolveAuthShopIds(user: any, roles: string[]) {
  if (roles.includes('System Admin')) {
    const shops = await prisma.shop.findMany({
      select: { id: true },
      orderBy: { createdAt: 'asc' }
    });
    return shops.map((entry) => String(entry.id));
  }

  return user.userShops.map((entry: any) => String(entry.shopId));
}

async function buildAuthUserPayload(user: any) {
  const roles: string[] = user.userRoles.map((entry: any) => String(entry.role.name));
  const permissions: string[] = Array.from(
    new Set(user.userRoles.flatMap((entry: any) => entry.role.rolePermissions.map((permission: any) => permission.permission.key)))
  ) as string[];
  const shopIds = await resolveAuthShopIds(user, roles);
  const moduleAccess = resolveEffectiveModuleAccess({
    roles,
    permissions,
    roleProfileAccess: user.roleProfile?.moduleAccess,
    customAccess: user.moduleAccessCustom,
    employeeDesignation: user.employeeProfile?.designation
  });
  const aiAccess = resolveEffectiveAiAccess({
    roles,
    permissions,
    roleProfileAccess: user.roleProfile?.aiAccess,
    customAccess: user.aiAccessCustom
  });
  const approvalAccess = resolveEffectiveApprovalAccess({
    roles,
    permissions,
    roleProfileAccess: user.roleProfile?.approvalAccess,
    customAccess: user.approvalAccessCustom
  });
  const reportAccess = resolveEffectiveReportAccess({
    roles,
    permissions,
    roleProfileAccess: user.roleProfile?.reportAccess,
    customAccess: user.reportAccessCustom
  });
  const financeAccess = resolveEffectiveFinanceAccess({
    roles,
    permissions,
    roleProfileAccess: user.roleProfile?.financeAccess,
    customAccess: user.financeAccessCustom
  });

  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    roles,
    permissions,
    shopIds,
    aiAccess,
    moduleAccess,
    approvalAccess,
    reportAccess,
    financeAccess,
    aiAccessCustom: user.aiAccessCustom,
    moduleAccessCustom: user.moduleAccessCustom,
    approvalAccessCustom: user.approvalAccessCustom,
    reportAccessCustom: user.reportAccessCustom,
    financeAccessCustom: user.financeAccessCustom,
    roleProfileId: user.roleProfileId,
    roleProfileName: user.roleProfile?.name ?? null,
    employeeProfile: user.employeeProfile
  };
}

authRouter.post(
  '/login',
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { username, password } = req.body;
    const normalizedUsername = username.trim();

    const user = await prisma.user.findFirst({
      where: {
        username: {
          equals: normalizedUsername,
          mode: 'insensitive'
        }
      },
      include: authUserInclude
    });

    if (!user) {
      throw new HttpError(401, 'Username not found');
    }

    if (user.status !== 'ACTIVE') {
      throw new HttpError(403, `User account is ${user.status}. Contact administrator.`);
    }

    const ok = await bcrypt.compare(password, user.passwordHash);
    if (!ok) {
      throw new HttpError(401, 'Incorrect password');
    }

    const authUser = await buildAuthUserPayload(user);
    const token = signToken(authUser);

    res.json({
      token,
      user: authUser
    });
  })
);

authRouter.get(
  '/me',
  authRequired,
  asyncHandler(async (req, res) => {
    const user = await prisma.user.findUnique({
      where: { id: req.user!.id },
      include: authUserInclude
    });

    if (!user) {
      throw new HttpError(404, 'User not found');
    }

    res.json(await buildAuthUserPayload(user));
  })
);

authRouter.patch(
  '/profile',
  authRequired,
  validateBody(profileSchema),
  asyncHandler(async (req, res) => {
    const normalizedUsername = normalizeUsername(req.body.username);

    const conflictingUser = await prisma.user.findFirst({
      where: {
        id: { not: req.user!.id },
        username: {
          equals: normalizedUsername,
          mode: 'insensitive'
        }
      },
      select: { id: true }
    });

    if (conflictingUser) {
      throw new HttpError(409, 'This username already exists.');
    }

    const updatedUser = await prisma.user.update({
      where: { id: req.user!.id },
      data: { username: normalizedUsername },
      include: authUserInclude
    });

    res.json(await buildAuthUserPayload(updatedUser));
  })
);

authRouter.post('/logout', authRequired, (_req, res) => {
  res.json({ message: 'Logged out' });
});

authRouter.post(
  '/reset-password',
  authRequired,
  validateBody(resetSchema),
  asyncHandler(async (req, res) => {
    const { oldPassword, newPassword } = req.body;

    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (!user) {
      throw new HttpError(404, 'User not found');
    }

    const ok = await bcrypt.compare(oldPassword, user.passwordHash);
    if (!ok) {
      throw new HttpError(400, 'Current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });

    res.json({ message: 'Password reset successfully' });
  })
);
