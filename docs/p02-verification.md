# P02 — current implementation acceptance checkpoint

> **Superseded in part (2026-11-23):** Zo chose public self-signup; browser signup now exists (`/signup`, commits `b43a500`, `6d521f2`, `861ad24`). See the update at the top of [p02-shop-readiness.md](p02-shop-readiness.md) for scope and fresh results. Owner-recovery policy is still unanswered. The checkpoint below is kept as recorded.

## Scope/status

Base local P01 merge `78adaa1`, branch `feat/moto-shop-readiness`. No application/test source changes were needed or made in this P02 checkpoint. Claude Code session `68de6de5-214b-4742-95d8-f1590dc2841a` authored source discovery `p02-shop-readiness.md`; Friday independently inspected key source and executed external synthetic QA harnesses. This checkpoint is acceptance of selected existing behavior, NOT completion of all P02 goals, not independent approval of a new implementation and not remote adoption/deployment.

## Fresh runtime evidence

API and production frontend built from this worktree successfully with private frozen-lock dependencies. `git diff --name-only 78adaa1` was empty after verification. Four fresh local fixture attempts were preserved outside the repository. Latest `moto-p02-verification/browser-attempt-4/browser-results.json` contains 20/20 grouped checks across Chrome widths390/1440.

For each width, verified:
1. Shop API fixture creates defaults Asia/Bangkok and public booking disabled. This does not prove browser-based shop signup exists.
2. Browser shop settings saves name, timezone UTC and contact phone; API readback and browser reload retain values, and public booking stays disabled. Timezone save is NOT a date-boundary calculation test.
3. API-created vehicle inherits type price, has expected code prefix and QR token resolves the same vehicle. This is not UI asset creation coverage.
4. Generated QR SVG exists, print button enables, and actual PDF generation succeeds. Physical printing and camera scanning remain NOT_RUN.
5. Sticker screen renders; screenshots taken after actual finite animations finish. Initial capture before settling was visually blank despite DOM assertions; it is not retained as visual PASS.
6. Owner staff/device screen renders without pageerror events across the owner setup navigation.
7. API rejects invitations before TOTP; enables TOTP on the synthetic owner, creates invitation, accepts it from a new context, holds staff session unauthorized pending device approval; wrong approval code denied, correct owner approval succeeds.
8. Staff is denied device/settings/type creation/asset price/QR rotation authority; actual browser owner-only settings route displays denial.
9. Second synthetic shop cannot resolve first-shop QR or update first-shop vehicle; original price readback remains unchanged.
10. Device revocation invalidates staff session immediately and blocks relogin on that revoked device.

Invitation creation/acceptance, 2FA enable and device approval were performed through real API requests using isolated browser contexts, NOT by clicking all those UI forms. Do not call this full browser onboarding acceptance.

Attempt3 stopped because the QA harness expected HTTP200 on still-pending device polling. Source auth.controller.ts responds202 for device_pending, matching the observed behavior. The harness was corrected to assert202 AND status=device_pending; no application contract/assertion was weakened. Attempt4 passed. Earlier attempts1/2 passed narrower setup/QR checks but were superseded by the expanded acceptance run, not pooled into the latest total.

## Isolation and cleanup

All DB/cache fixtures were new and label-verified, attached solely to a dedicated bridge, with loopback-only ephemeral ports and no bind mounts. Test API subprocess DB/cache URLs were explicit and no application `.env` was loaded. The loopback proxy pinned all `/api` requests to this new API instead of the frontend's baked rewrite. Cleanup targeted only owned exact container names and owned server process groups. Final fixture-label query was empty. No Friday repository/config/data/service changes, no SSH/VPS/proxy writes or production deployment occurred.

## Decisions still unanswered — not inferred

Owner choice requested but not received:
- New-shop creation policy: platform provisioning versus public self-signup versus invite-only signup. Current API exists but browser signup does not.
- Sole-owner all-devices-lost recovery policy: platform identity-verification process versus verified-email recovery versus explicitly designed co-owner recovery.

The current manager authority and TOTP requirement are retained; no new manager grant or production TOTP bypass was approved. The discovery's other speculative questions are not additional owner blockers for this checkpoint.

## Remaining acceptance

> **Update 2026-11-23 (Claude Code, source `6c7cc5f`).** The browser acceptance for A1–A15 has now been run in Chrome at 390 and 1440, on a fresh isolated fixture.
>
> - The current status is in the A1–A15 matrix in [p02-shop-readiness.md](p02-shop-readiness.md), section "สรุปปัจจุบัน".
> - Evidence: `/Users/mickitang/Documents/Project-Me/Motocycle-review-evidence/20261123-claude-p02-acceptance/`.
> - **Result:**
>   - **PASS:** A1, A2, A4–A15, the timezone day boundary for "today" and for shift close, the role menus, and invite-link reuse/expiry.
>   - **FAIL:** A3. The "half-day < grace" error is shown at the bottom of the card, not at the field. A mock is waiting for Zo's approval.
>   - **Defect fixed:** the billing page overflowed on a 390px screen. Fixed in commit `6c7cc5f`.
>   - **NOT_RUN:** real camera, printer, mobile network and phone.
>   - **BLOCKED:** owner recovery and terms/PDPA.
>
> The paragraph below is the earlier checkpoint and is kept for history.

Browser-only invitation/device approval/reset flows, manager-specific matrix, reset/closed-account UI, timezone boundary behavior, UI vehicle/type creation, physical camera/printing and owner recovery require further scoped evidence or approved design. Existing P01 API/RLS regression results are inherited source-matched evidence, not fresh P02 execution of every scenario A1–A15. No new defect has been proven by this checkpoint; product gaps remain explicitly unimplemented pending policy/mock approval.

Work is currently stopped after this local checkpoint; no workers or test services are intended to remain running. Continue after owner decisions by recording accepted policy and producing a consolidated mock/story plus scoped app/Ops/security contract before implementation. Selecting a policy is not permission to deploy or modify Friday Manage.
