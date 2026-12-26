# Maintenance

## Tests

| Command | Covers | Needs |
|---|---|---|
| `npm test` | backend rules (in-memory Firebase), page/function consistency, reports, course codes | Node 22 or newer |
| `npm run test:rules` | Firestore security rules in the emulator | Java 21, `firebase-tools`, `@firebase/rules-unit-testing`, `firebase` |
| `npm run test:e2e` | sign-in, workspace, student and search flows in a browser | `npm install --no-save playwright`, `npx playwright install chromium` |
| `npm --prefix functions run build` | TypeScript type check | `npm --prefix functions install` |

GitHub runs all four on every push (`.github/workflows/ci.yml`). Do not merge a change with a failed run.

Not covered: real Firebase services, App Check, email delivery, load. Check these by hand with `tests/AUDIT_CHECKLIST.md`.

## Releasing

1. Make the change on a branch and push it. Wait for the GitHub tests to pass.
2. Outside class hours: merge into `master` locally.
3. `firebase deploy --only functions,firestore` (the backend is built first automatically).
4. After "Deploy complete!", `git push`. Netlify publishes `master`.

Deploy the backend before pushing whenever both changed.

## Rolling back

- Website: in Netlify, open Deploys, pick the last good one and publish it.
- Backend: `git revert <commit>`, deploy, then push.
- Deleted data cannot be restored.

## Troubleshooting

- Errors: Firebase Console > Functions > Logs, or `firebase functions:log`.
- "Details do not match the established matriculation profile": confirm the student's identity, then in Firestore delete their document in `studentProfiles` (filter `matricNormalized`).
- "Device already associated": delete the matching document in `deviceRegistrations`.
- Deploy fails on CPU quota: lower `maxInstances` in `functions/src/index.ts` (the current limit is 20 per function).
- Clean-up: Google Cloud > Cloud Scheduler shows the daily job; its result is in the function logs.

## Monthly

- Review Google Cloud spend and the budget alert.
- Review Dependabot pull requests; merge only when tests pass.
- Check reCAPTCHA usage against the free monthly allowance.

Changing the retention period: update `RETENTION_DAYS` in `functions/src/index.ts` and `public/js/admin.js`, and the text in `public/js/legal.js` and `public/index.html`. `npm test` fails if they disagree.
