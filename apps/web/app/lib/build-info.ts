// Build-time identity. Injected by Vite from VITE_BUILD_SHA / VITE_DEPLOY_AT
// in CI (see .github/workflows/ci.yml). Locally these are unset; defaults
// keep things sensible. The SHA is the contract between a commit and what's
// running in prod — the smoke test asserts `/health.sha === github.sha`.

const RAW_SHA = (import.meta.env.VITE_BUILD_SHA as string | undefined) ?? "dev";
const RAW_DEPLOY_AT =
  (import.meta.env.VITE_DEPLOY_AT as string | undefined) ?? new Date().toISOString();

export const BUILD_SHA = RAW_SHA;
export const SHORT_SHA = RAW_SHA.length >= 7 ? RAW_SHA.slice(0, 7) : RAW_SHA;
export const DEPLOY_AT = RAW_DEPLOY_AT;
