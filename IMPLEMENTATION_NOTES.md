# Implementation notes — secure attendance update

## What changed in this update

- Replaced fixed 200m/hard-coded school coordinates with administrator-saved per-session GPS settings.
- Enforced only 20m, 30m, 40m and 50m radii; 20m is the default.
- Split the public countdown document from the private session location snapshot.
- Added an administrator-only stop-session callable and UI control.
- Added persistent hashed device registrations and persistent matriculation profiles.
- Validated course codes as exactly three letters plus three digits, allowing either no space or exactly one space (for example, CSC303 or CSC 303); all accepted codes normalize to the compact uppercase form.
- Added durable per-matriculation/course/Nigeria-day duplicate keys that survive individual attendance deletion and Delete All, while allowing the same matriculation to submit different courses on the same day.
- Added append-only administrator audit events.
- Changed Delete All to page through attendance documents in batches and deliberately retain anti-abuse/idempotency history.
- Made the captured latitude/longitude fields read-only so administrators set the session centre using the browser location capture control rather than manually typing coordinates.
- Updated Firestore rules, README and manual verification checklist.
- Corrected the admin button labels and hardened export-library loading.

## Required migration actions before the first new session

1. Deploy to a staging Firebase project first.
2. Any session created by the previous backend has no private session-location snapshot. After the updated Functions are deployed, stop/allow the old session to expire, then start a new session.
3. Existing saved location settings may contain the old 200m radius. The admin page will show a warning and select 20m as the new choice. The administrator must save the location again with 20m, 30m, 40m or 50m before starting a session.
4. The first submission after the update seeds the persistent device/profile registries from existing attendance history (up to 100 matching records). If the matching history exceeds that safety limit, the callable rejects the submission for administrator review rather than silently accepting an incomplete history check.
5. Delete All now retains device registrations, student profiles, request-idempotency records and audit events. This is intentional; it prevents the deletion of attendance rows from erasing security history.

## Security limitations that remain

- Browser GPS is user/device supplied and can be spoofed. This workflow is a location restriction, not cryptographic proof of physical presence.
- The browser installation ID can be cleared or changed. Hashing and server-side storage protect the association from ordinary attendance deletion but do not create a hardware identity.
- A student's first submitted name/department/faculty profile is self-asserted. It is a consistency record, not verification against an official university registry.
- Firestore App Check should remain in Monitoring until staging and production traffic are verified. Callable Functions enforce App Check in code.
- The administrator dashboard currently subscribes to the full attendance collection. For very large deployments, a separate paginated dashboard/export design will be needed.

## Verification status

Static checks performed on this package:

- JavaScript syntax checks passed.
- JSON configuration parsing passed.
- Frontend DOM ID references matched the HTML.
- All nine frontend/backend callable names matched, and all nine backend callables enable App Check.
- Static check confirmed the public session write contains no GPS coordinates/configuration.
- TypeScript transpilation syntax check passed; a strict structural check with temporary API stubs also passed, but this is not a substitute for compiling against the real Firebase SDK packages.

A full TypeScript type-check, Firebase Emulator test, Firestore Rules test and live staging test have **not** been performed in this isolated workspace because the ZIP did not include installed dependencies, lockfiles or emulator credentials. Run the project's normal build/type-check on the existing development machine before deployment. No Firebase deployment has been performed.
