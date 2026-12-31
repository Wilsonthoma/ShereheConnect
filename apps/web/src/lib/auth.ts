'use client';

export interface AuthUser {
  id: string;
  email: string;
  phone: string;
  fullName: string;
  role: 'ATTENDEE' | 'ORGANIZER' | 'ADMIN';
  status: 'ACTIVE' | 'SUSPENDED' | 'DELETED';
  emailVerified?: boolean;
  promoBalanceKes?: number;
  suspensionReason?: string | null;
}

const TOKEN_KEY = 'attendee_token';
const REFRESH_KEY = 'attendee_refresh_token';
const USER_KEY = 'attendee_user';

let refreshInFlight: Promise<string | null> | null = null;
let userSyncInFlight: Promise<AuthUser | null> | null = null;

function decodeJwtPayload(token: string): { exp?: number } | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2 && parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

function normalizePromoBalance(value: unknown): number {
  const num = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(num) && num > 0 ? num : 0;
}

function normalizeUser(raw: unknown): AuthUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const nested =
    obj.user && typeof obj.user === 'object'
      ? (obj.user as Record<string, unknown>)
      : obj;

  if (!nested.id || !nested.email) return null;

  return {
    ...(nested as unknown as AuthUser),
    promoBalanceKes: normalizePromoBalance(
      nested.promoBalanceKes ?? obj.promoBalanceKes ?? 0,
    ),
  };
}

export function getApiBaseUrl(): string {
  const raw = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001';
  return raw.replace(/\/$/, '');
}

export function setAuth(
  token: string,
  refreshToken: string | null,
  user: AuthUser,
) {
  if (typeof window === 'undefined') return;
  const normalizedUser: AuthUser = {
    ...user,
    promoBalanceKes: normalizePromoBalance(user.promoBalanceKes),
  };
  localStorage.setItem(TOKEN_KEY, token);
  if (refreshToken) {
    localStorage.setItem(REFRESH_KEY, refreshToken);
  } else {
    localStorage.removeItem(REFRESH_KEY);
  }
  localStorage.setItem(USER_KEY, JSON.stringify(normalizedUser));
  window.dispatchEvent(new Event('sherehe:auth-changed'));
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}

export function getRefreshToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(REFRESH_KEY);
}

export function getUser(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  const raw = localStorage.getItem(USER_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AuthUser;
    return {
      ...parsed,
      promoBalanceKes: normalizePromoBalance(parsed.promoBalanceKes),
    };
  } catch {
    return null;
  }
}

export function isLoggedIn(): boolean {
  return Boolean(getToken() && getUser());
}

export function clearAuth() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_KEY);
  localStorage.removeItem(USER_KEY);
  window.dispatchEvent(new Event('sherehe:auth-changed'));
}

export function isTokenExpired(token: string, skewMs = 30_000): boolean {
  if (!token) return true;
  const payload = decodeJwtPayload(token);
  if (!payload?.exp) return false;
  return payload.exp * 1000 < Date.now() + skewMs;
}

export async function refreshAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  const refreshToken = getRefreshToken();
  if (!refreshToken) return null;

  if (refreshInFlight) {
    return refreshInFlight;
  }

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });

      if (!res.ok) {
        clearAuth();
        return null;
      }

      const data = await res.json();
      if (!data?.accessToken) {
        clearAuth();
        return null;
      }

      localStorage.setItem(TOKEN_KEY, data.accessToken);
      if (data.refreshToken) {
        localStorage.setItem(REFRESH_KEY, data.refreshToken);
      }
      window.dispatchEvent(new Event('sherehe:auth-changed'));
      return data.accessToken as string;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function refreshCurrentUser(): Promise<AuthUser | null> {
  if (typeof window === 'undefined') return null;
  if (userSyncInFlight) {
    return userSyncInFlight;
  }

  userSyncInFlight = (async () => {
    try {
      let token = getToken();
      if (!token) return null;

      if (isTokenExpired(token)) {
        token = await refreshAccessToken();
        if (!token) return null;
      }

      const res = await fetch(`${getApiBaseUrl()}/auth/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        credentials: 'include',
      });

      if (!res.ok) {
        return getUser();
      }

      const data = await res.json();
      const nextUser = normalizeUser(data);
      const existing = getUser();
      if (!nextUser) return existing;

      const merged: AuthUser = {
        ...(existing ?? ({} as AuthUser)),
        ...nextUser,
        promoBalanceKes: normalizePromoBalance(nextUser.promoBalanceKes),
      };
      localStorage.setItem(USER_KEY, JSON.stringify(merged));
      window.dispatchEvent(new Event('sherehe:auth-changed'));
      return merged;
    } catch {
      return getUser();
    } finally {
      userSyncInFlight = null;
    }
  })();

  return userSyncInFlight;
}

export function getInitials(name: string): string {
  if (!name) return 'U';
  return name
    .trim()
    .split(/\s+/)
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

export function getHomeRoute(role: string): string {
  if (role === 'ADMIN') return '/admin/dashboard';
  if (role === 'ORGANIZER') return '/organizer/dashboard';
  return '/dashboard';
}