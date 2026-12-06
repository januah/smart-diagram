/**
 * API path prefixes (PRD §8: "All endpoints prefixed /api/v1").
 *
 * Routers here spell out their FULL paths rather than relative ones because
 * Express strips the mount prefix before a router sees the URL — a router
 * mounted at `/api/projects` with a `"/"` route cannot also serve
 * `/api/v1/projects`. Both prefixes are registered on the same router so the
 * legacy unprefixed form keeps working during the transition.
 */

export const API_PREFIX = "/api/v1";
export const LEGACY_PREFIX = "/api";