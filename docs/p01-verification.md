# P01 integration verification — local candidate

## Scope and identity

Integrated owner-control `7994d82` with readiness/UX `ef8e9c2`; common base `4326e76149326471012c76ed918abdd81226be33`. Branch `integrate/moto-owner-readiness`. Claude Code session `0cae1754-0f74-4b87-9793-86adbd655cd5` authored merge resolutions and review fixes; Friday performed host verification; Codex independently reviewed source and returned CLEAN for findings 1–5 after corrections. This is local source integration, not remote-main adoption or deployment approval.

Frozen working-tree content map digest before this evidence-only file: `e98a48542b74802b468a72c17ede02729792d46a23d4f9989c7246ae8f64dc22`. This is a relative-path/content-digest map, not a commit or artifact hash. File content was checked unchanged after DB/API/browser runs. Dependencies installed privately in this worktree with `pnpm install --frozen-lockfile --ignore-scripts`; no shared writable node_modules. Node v22.23.3 / pnpm10.34.5.

## Fresh executed results

- `bash -n infra/vps/deploy.sh`: PASS.
- `node --test infra/vps/test/deploy-safety.test.mjs infra/vps/test/isolation.test.mjs infra/vps/test/render.test.mjs scripts/audit/test/target.test.mjs`: 81 PASS, zero failures/skips/cancellations/todos. Deploy-safety behavioral RED before corrections: 8 FAIL / 7 PASS; GREEN after corrections: 15/15.
- `pnpm --filter @rental/web test`: 39/39 PASS.
- `pnpm --filter @rental/core test`: 32/32 PASS.
- `pnpm typecheck`: all workspace packages PASS.
- `pnpm --filter @rental/api build`: PASS.
- `pnpm --filter @rental/web build`: PASS.
- Fresh isolated PostgreSQL18/Valkey9 fixtures: all current migrations and API role setup PASS. `pnpm --filter @rental/db test`: 68/68 PASS; `pnpm --filter @rental/api test`: 175/175 PASS.
- Chrome, production frontend build, widths390 and1440: 16/16 scoped integration assertions PASS across both widths. No pageerror events. Real frontend checkout draft/passport/cash/none gating, navigation to photo release, UI return and availability readback; real API uploads for five release photo slots, release and exact600-satang usage. Owner view rendered. No mocked business API responses.
- Browser test photo bytes were fictional test fixtures uploaded via API. Physical camera capture, real passport/cash custody, exhaustive browser coverage, offline retry and full-day shift UAT were NOT tested by this browser pass. API tests are distinct evidence, not a replacement for those UI gates.

## Verification safety and failures retained

Fixtures used a new dedicated Docker bridge with only the new test DB/cache, no bind mounts, capped CPU/memory and loopback-only ephemeral published ports. API subprocess environment was explicitly pinned to those ports; no `.env` loading. Browser test loopback proxy sent `/api/*` only to that API, avoiding the production build's default development rewrite. Fixtures and owned server processes were removed/stopped after each run; final fixture-label query returned empty.

Initial DB setup attempt FAILED before migrations because Docker internal-network port publication produced no host mapping. A bounded probe reproduced this and a dedicated bridge loopback PING passed; attempt2 then passed. First browser attempt FAILED on a harness selector targeting desktop-only hidden button on mobile; source confirmed distinct mobile label. Only harness selectors were corrected; second attempt passed without application changes. Keep both failed attempts as evidence, not passes.

All work was local Motorcycle source/testing. No SSH, VPS deployment, Friday repository edits, shared Caddy reloads, or Friday data/service mutations were performed. Read-only local Docker enumeration was used for fixture isolation discovery. Shared-host/proxy changes remain separately authorized operations.

## Remaining gates / known observations

- Real target-host Docker/Caddy integration, reboot, backups and isolated restore rehearsal: NOT_RUN.
- Existing-data migration/backfill rehearsal and compatibility with older images: NOT_RUN; fresh-schema migration PASS does not establish upgrade/rollback compatibility.
- API tests emit a pg deprecation warning about overlapping client.query calls; tests passed, but future pg9 compatibility needs a separate diagnosis, not an unrelated integration change.
- New deploy-safety test defaults to an author-machine scratch path; other machines must explicitly set `AUDIT_SCRATCH` to an existing approved scratch directory. This is a test-runner portability limitation, not host acceptance.
- Screenshots were visually inspected for checkout at both widths; full-page captures contain fixed/sticky chrome, so those images alone do not prove overlap during ordinary viewport use. No whole-system aesthetic or usability acceptance is claimed.
- Historical `scripts/audit/flow.mjs` was not executed as a current owner-control acceptance journey: it predates required release/photo behavior. Its guard unit tests passed; historical flow PASS files are not fresh candidate evidence.

## Local evidence layout

Raw reports are stored outside the repository in the sibling directory `moto-p01-verification/`: guard logs, per-command ledger, source map, `db-api-attempt-2/` DB/API logs, `browser-attempt-1/` failure and `browser-attempt-2/` passing results/screenshots. Independent verdicts are sibling `moto-p01-codex-review.txt` and `moto-p01-codex-delta-review.txt`. This document is a current summary; inherited evidence under docs/evidence remains historical.
