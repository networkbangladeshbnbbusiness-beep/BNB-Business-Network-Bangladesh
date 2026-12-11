import { isStrictNative } from '../config/api';

/**
 * Route and Variant Isolation between User Software, Standalone Admin Software,
 * and AI Studio PIN-Locked Admin Preview.
 *
 * CRITICAL SECURITY POLICY:
 * - Standard Web production (businessnetworkbangladesh.com) & User Play Store AAB/APK
 *   ALWAYS compile with VITE_APP_VARIANT=user and NEVER match AI Studio preview hosts.
 * - The User Software contains ZERO admin routes, buttons, menus, or preview switches.
 * - Dedicated Standalone Admin Software (APK workflow) compiles strictly with VITE_APP_VARIANT=admin.
 * - Inside AI Studio Preview ONLY (ais-dev-*.run.app / ais-pre-*.run.app in non-native browser),
 *   a PIN-locked Admin Panel preview is enabled so the owner can inspect admin features safely.
 */
export function isAdminBuildVariant(): boolean {
  try {
    const variant = typeof import.meta !== 'undefined' ? (import.meta as any).env?.VITE_APP_VARIANT : undefined;
    if (variant === 'admin') return true;
  } catch {}
  return false;
}

/**
 * Strictly true ONLY when running inside the hosted AI Studio Preview web iframe
 * (never in Android/Capacitor native APKs and never on businessnetworkbangladesh.com).
 */
export function isAiStudioPreviewHost(): boolean {
  if (typeof window === 'undefined') return false;
  if (isStrictNative()) return false;
  const host = (window.location.hostname || '').toLowerCase();
  return /^ais-(dev|pre)-[a-z0-9-]+\.run\.app$/i.test(host);
}

/**
 * True ONLY when running the PIN-locked Admin preview inside AI Studio (not the standalone Admin APK).
 */
export function isStudioAdminPreviewOnly(): boolean {
  return !isAdminBuildVariant() && isAiStudioPreviewHost();
}

/**
 * True in Standalone Admin APK builds (VITE_APP_VARIANT=admin) OR inside AI Studio Preview host.
 * Always false on businessnetworkbangladesh.com and in User Play Store APK/AAB builds.
 */
export function isStandaloneAdminRoute(): boolean {
  return isAdminBuildVariant() || isAiStudioPreviewHost();
}

/**
 * Detects direct attempts to open an admin URL (/admin, /admin-panel, ?app=admin, #admin, admin.*)
 * inside the User Software so the router/guard immediately blocks access and displays 403 Denied.
 */
export function isAdminAccessBlockedUrl(): boolean {
  if (isStandaloneAdminRoute()) return false;
  if (typeof window === 'undefined') return false;

  const path = window.location.pathname.toLowerCase();
  const search = window.location.search.toLowerCase();
  const hash = window.location.hash.toLowerCase();
  const host = window.location.hostname.toLowerCase();

  let hasAdminQuery = false;
  try {
    const params = new URLSearchParams(search);
    hasAdminQuery = params.get('app') === 'admin' || params.get('admin') === 'true';
  } catch {
    hasAdminQuery = search.includes('app=admin') || search.includes('admin=true');
  }

  return (
    path === '/admin' ||
    path.startsWith('/admin/') ||
    path.startsWith('/admin-panel') ||
    path.startsWith('/admin-software') ||
    hasAdminQuery ||
    hash === '#admin' ||
    hash.startsWith('#/admin') ||
    host.startsWith('admin.')
  );
}
