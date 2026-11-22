# VPS isolation and Friday production-data safety — Zo-approved

Zo requires one VPS shared by exactly two separate systems: Friday and Motocycle. Do NOT introduce a separate Friday staging deployment as part of this decision. Friday already has real operational data: never reset/reseed/drop/restore over it, delete its volumes, run down -v, or prune its data. A Motocycle operation must never migrate or modify Friday DB/cache/uploads/secrets.

Verified VPS configuration (2026-11-21):
- Friday app/data network: friday_default. Existing persistent volumes remain unchanged: friday_pgdata, friday_valkeydata, friday_uploads.
- Motocycle networks: moto_edge for web/API ingress and moto_internal for its API/DB/cache. Separate volumes: moto_pgdata, moto_valkeydata, moto_uploads.
- Only shared HTTPS ingress friday-caddy-1 joins both friday_default and moto_edge. App containers must not share networks across projects. A unique alias alone does NOT remove Compose service aliases web/api; shared app networks previously caused Friday requests to hit Motocycle and return intermittent 404s.
- /opt/friday/compose.override.yml persists Caddy default+moto_edge attachments; /opt/moto/compose.override.yml persists edge.name=moto_edge, external=true. Preserve both overrides during deploy; default docker compose loads them automatically. Custom -f deployments must explicitly include them.
- /opt/friday/Caddyfile now targets friday-web-1:3000 and friday-api-1:3001 for Friday. Preserve unique upstream names; ops unchanged. Motocycle site uses moto-web:3000 and moto-api:4100.
- Motocycle OWNER_TOTP_REQUIRED=false is a temporary test-deployment setting approved by Zo; it allows owners without configured TOTP to log in on new devices. Do not propagate this to Friday or treat it as a production auth policy.

Verification completed: no app-network or data-volume overlap; TCP connections from Motocycle API to Friday Postgres (5432) and Valkey (6379) timed out; Friday containers and mounts were unchanged; both login URLs returned HTTP 200 on six requests each; the exact Friday KLF-916 board URL returned expected unauthenticated 307 on six requests. This was not an authenticated Friday issue workflow test.

Before changes, Friday DB and uploads were backed up to /opt/friday/backups/isolation-20261121-151828 and copied to /Users/mickitang/Documents/Friday-Safety-Backups/isolation-20261121-151828. Archive/list checks passed, but a full isolated restore rehearsal was NOT performed. Backups contain sensitive production data: never commit/upload them publicly.

Future deployment work: inspect live overrides and current source before making changes; source-controlled deploy configuration may not yet capture these host-side overrides. Preserve isolation on every rollout and verify both systems. No broad shared-server cleanup/restart. Ask Zo before operations risking Friday data. The two systems still share host resource/failure risk and HTTPS proxy; this is logical separation, not separate hosts.
