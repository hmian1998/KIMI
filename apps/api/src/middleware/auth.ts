import { NextFunction, Request, Response } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { prisma } from '../lib/prisma.js';
import type { AuthUser } from '../types/express.js';
import {
  resolveEffectiveAiAccess,
  resolveEffectiveApprovalAccess,
  resolveEffectiveFinanceAccess,
  resolveEffectiveModuleAccess,
  resolveEffectiveReportAccess
} from '../utils/control-suite.js';
import { HttpError } from '../utils/errors.js';

interface JwtPayload {
  sub: string;
  username: string;
  roles: string[];
  permissions: string[];
  shopIds: string[];
  moduleAccess?: string[];
  financeAccess?: string[];
  reportAccess?: string[];
  iat?: number;
  exp?: number;
}

function encodeBase64Url(input: string | Buffer) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function decodeBase64Url(input: string) {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(`${normalized}${padding}`, 'base64');
}

function parseExpiresInSeconds(value: string) {
  const trimmed = value.trim().toLowerCase();
  const match = trimmed.match(/^(\d+)([smhd])?$/);
  if (!match) {
    throw new HttpError(500, `Unsupported JWT_EXPIRES_IN value: ${value}`);
  }

  const amount = Number(match[1]);
  const unit = match[2] ?? 's';
  const multipliers: Record<string, number> = {
    s: 1,
    m: 60,
    h: 60 * 60,
    d: 60 * 60 * 24
  };

  return amount * (multipliers[unit] ?? 1);
}

function signJwt(payload: JwtPayload) {
  const nowSeconds = Math.floor(Date.now() / 1000);
  const expiresInSeconds = parseExpiresInSeconds(env.JWT_EXPIRES_IN);
  const header = { alg: 'HS256', typ: 'JWT' };
  const body: JwtPayload = {
    ...payload,
    iat: nowSeconds,
    exp: nowSeconds + expiresInSeconds
  };

  const encodedHeader = encodeBase64Url(JSON.stringify(header));
  const encodedBody = encodeBase64Url(JSON.stringify(body));
  const unsignedToken = `${encodedHeader}.${encodedBody}`;
  const signature = createHmac('sha256', env.JWT_SECRET).update(unsignedToken).digest();
  return `${unsignedToken}.${encodeBase64Url(signature)}`;
}

function verifyJwt(token: string): JwtPayload {
  const [encodedHeader, encodedBody, encodedSignature] = token.split('.');
  if (!encodedHeader || !encodedBody || !encodedSignature) {
    throw new HttpError(401, 'Invalid token');
  }

  const unsignedToken = `${encodedHeader}.${encodedBody}`;
  const expectedSignature = createHmac('sha256', env.JWT_SECRET).update(unsignedToken).digest();
  const receivedSignature = decodeBase64Url(encodedSignature);

  if (
    expectedSignature.length !== receivedSignature.length ||
    !timingSafeEqual(expectedSignature, receivedSignature)
  ) {
    throw new HttpError(401, 'Invalid token');
  }

  const parsed = JSON.parse(decodeBase64Url(encodedBody).toString('utf8')) as JwtPayload;
  if (!parsed?.sub || !Array.isArray(parsed.roles) || !Array.isArray(parsed.permissions) || !Array.isArray(parsed.shopIds)) {
    throw new HttpError(401, 'Invalid token');
  }

  const nowSeconds = Math.floor(Date.now() / 1000);
  if (typeof parsed.exp === 'number' && parsed.exp < nowSeconds) {
    throw new HttpError(401, 'Token expired');
  }

  return parsed;
}

export function signToken(user: AuthUser): string {
  return signJwt({
    sub: user.id,
    username: user.username,
    roles: user.roles,
    permissions: user.permissions,
    shopIds: user.shopIds,
    moduleAccess: user.moduleAccess,
    financeAccess: user.financeAccess,
    reportAccess: user.reportAccess
  });
}

async function loadLiveUserById(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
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
    }
  });

  if (!user) {
    throw new HttpError(401, 'User no longer exists');
  }

  if (user.status !== 'ACTIVE') {
    throw new HttpError(403, `User account is ${user.status}. Contact administrator.`);
  }

  return user;
}

async function buildAuthUserFromLiveUser(user: Awaited<ReturnType<typeof loadLiveUserById>>): Promise<AuthUser> {
  const roles = user.userRoles.map((userRole) => userRole.role.name);
  const permissions = Array.from(
    new Set(user.userRoles.flatMap((userRole) => userRole.role.rolePermissions.map((permission) => permission.permission.key)))
  );
  const shopIds = roles.includes('System Admin')
    ? (await prisma.shop.findMany({
        select: { id: true },
        orderBy: { createdAt: 'asc' }
      })).map((shop) => shop.id)
    : user.userShops.map((userShop) => userShop.shopId);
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

export async function buildLiveAuthUserById(userId: string): Promise<AuthUser> {
  const user = await loadLiveUserById(userId);
  return buildAuthUserFromLiveUser(user);
}

async function buildLiveAuthUser(decoded: JwtPayload): Promise<AuthUser> {
  const user = await loadLiveUserById(decoded.sub);
  return buildAuthUserFromLiveUser(user);
}

export function authRequired(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next(new HttpError(401, 'Missing Bearer token'));
    return;
  }

  const token = header.slice('Bearer '.length);
  (async () => {
    const decoded = verifyJwt(token);
    req.user = await buildLiveAuthUser(decoded);
    next();
  })().catch((error) => {
    next(error instanceof HttpError ? error : new HttpError(401, 'Invalid token'));
  });
}

export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    next();
    return;
  }

  const token = header.slice('Bearer '.length);
  (async () => {
    const decoded = verifyJwt(token);
    req.user = await buildLiveAuthUser(decoded);
    next();
  })().catch(() => {
    req.user = undefined;
    next();
  });
}

export function requirePermission(permission: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }
    if (req.user.permissions.includes(permission) || req.user.roles.includes('System Admin')) {
      next();
      return;
    }
    throw new HttpError(403, `Missing permission: ${permission}`);
  };
}

export function requireRole(allowedRoles: string[], customMessage?: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user) {
      throw new HttpError(401, 'Unauthorized');
    }

    const hasAllowedRole = allowedRoles.some((role) => req.user?.roles.includes(role));
    if (hasAllowedRole) {
      next();
      return;
    }

    throw new HttpError(403, customMessage ?? `Allowed roles: ${allowedRoles.join(', ')}`);
  };
}

export function assertShopAccess(req: Request, shopId: string): void {
  if (req.user?.roles.includes('System Admin')) {
    return;
  }
  if (!req.user?.shopIds.includes(shopId)) {
    throw new HttpError(403, 'No access to this shop');
  }
}
