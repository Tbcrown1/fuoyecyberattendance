# FUOYE CyberAttendance

A Firebase-backed attendance application for Federal University Oye-Ekiti. The existing student and administrator workflows are retained while attendance submission, authorization, session timing and location validation are handled by trusted Cloud Functions.

## Core behaviour

- One global attendance session is shared by all students.
- The default session duration is 5 minutes; administrators can select 2–10 minutes.
- The backend is authoritative for session start and expiry. The browser countdown is display-only.
- Administrators capture and save the lecture location before starting a session.
- The default attendance radius is **20 metres**. Administrators may select **30m, 40m or 50m**.
- Each session receives a snapshot of the saved centre and radius. That snapshot remains fixed for the whole session. Location changes are used only by the next session.
- Exact coordinates are stored in backend-only Firestore documents. The public session document exposes countdown state, not the lecture coordinates.
- A student may submit different courses on the same Nigeria calendar day.
- Course codes accept any three letters followed by three digits, either compact (`CSC303`) or with exactly one space (`CSC 303`). Both forms normalize to the same uppercase compact code.
- The same matriculation number and normalized course cannot be recorded twice on the same Nigeria calendar day, even if the attendance row is later deleted.
- Student name, department and faculty must remain consistent with the established matriculation profile. The first profile is self-submitted; it is a consistency control, not verification against an official university registry.
- A browser installation ID is associated with one matriculation number. Its server-side registration survives attendance record deletion.
- Administrators can view records grouped by matriculation number, delete individual records, delete all attendance records, and export PDF/Excel reports.

## Lecturer workspaces (new multi-tenant workflow)

The lecturer workspace workflow is being introduced alongside the existing global administrator workflow. It is not a replacement for the legacy administrator dashboard.

- A lecturer signs up with their name, department, email and password, or signs in to an existing lecturer account.
- The backend provisions one workspace per Firebase Authentication UID. A lecturer cannot choose another user's workspace ID.
- Each lecturer has independent location settings, active session state, attendance records, duplicate keys, request references, device registrations and student identity profiles.
- The lecturer captures and saves their own lecture location, chooses a 2–10 minute session, then starts attendance.
- The workspace dashboard generates a QR code and student link containing that lecturer's workspace identifier. Student submissions on that link are routed to that lecturer's active session.
- The public QR page can read only the public session countdown document. Exact GPS coordinates, private session data, identity registries and duplicate keys are server-only.
- Lecturer attendance records are returned in pages of up to 50 records in the current dashboard, with a Load More control.
- A lecturer can delete only records belonging to their own workspace.

Workspace data layout:

```text
workspaces/{lecturerUid}
  members/{lecturerUid}
  private/settings
  private/session
  public/session
  attendance/{recordId}
  attendanceKeys/{recordId}
  requests/{requestHash}
  deviceRegistrations/{deviceHash}
  studentProfiles/{matricHash}
```

The owner UID is derived from the verified Firebase Authentication token on all lecturer-only callable operations. Student attendance is a public callable protected by App Check, an active session check, a server-side location-radius check, request idempotency and workspace-scoped duplicate/device/student consistency controls.

The existing `attendance`, `system/*` and `admins/*` paths remain for the legacy administrator workflow. The two workflows are deliberately kept separate while existing live data and student access are preserved. Do not merge or deploy this branch until the Firestore Rules emulator tests, staging tests, UI regression tests and migration/release review are complete.

## Firebase security model

### Administrator authorization

Administrators sign in with Firebase Authentication. Every administrator callable also checks for `admins/<UID>` using the Admin SDK. Do not put administrator passwords or service-account credentials in client code.

### Attendance submissions

Students submit through the `submitAttendance` callable only. The backend checks:

1. App Check token enforcement on the callable;
2. active session state and server-side expiry;
3. matching public/private session IDs;
4. the private session's saved centre and allowed radius;
5. same-day matriculation/course uniqueness;
6. request-ID idempotency;
7. persistent device-to-matriculation association;
8. persistent consistency of name, department and faculty.

### Firestore access

- Students may read the public `system/attendanceSession` countdown document.
- Exact coordinates in `system/attendanceLocation` and `system/attendanceSessionPrivate` are denied to browser clients.
- Attendance records are readable only by authorized administrators and cannot be written directly by clients.
- `admins`, `attendanceRequests`, `deviceRegistrations`, `studentProfiles` and `adminAuditEvents` are backend-only.
- Trusted Cloud Functions use the Firebase Admin SDK and are not restricted by client Firestore rules.

### App Check

The web app initializes Firebase App Check using the public reCAPTCHA Enterprise site key in `public/js/firebase.js`. All callable Functions use `enforceAppCheck: true`. Keep Firestore App Check in Monitoring until legitimate traffic and tests have been reviewed; enforce it only after validating production clients.

## Important location-security limitation

Browser geolocation coordinates can be spoofed on a compromised or modified device. App Check helps reject unauthorized app clients but does not attest that a person is physically standing at the reported coordinates. The radius check is a location control, not cryptographic proof of physical presence. Stronger assurance would require a native trusted-device solution or an additional in-person verification process.

The browser installation ID is also not a hardware identity: clearing or modifying browser storage can create a new ID. The server-side registry makes the association persistent against ordinary attendance deletion, but does not make the browser ID unforgeable.

## Session operations

1. An administrator signs in and is verified by `getAdminStatus`.
2. The administrator physically goes to the lecture location, captures the browser GPS position, and saves it with a 20m, 30m, 40m or 50m radius.
3. The administrator starts the global attendance session.
4. The backend copies the saved location and radius into a private session document and publishes only the session countdown fields.
5. Students submit during the active window; the backend checks the submitted coordinates against the private snapshot.
6. The session closes at expiry or when an administrator uses Stop Attendance Session.

A new session cannot replace an unexpired active session. Stop it or wait for expiry first.

## Data retention behaviour

Delete All removes attendance records. It deliberately retains device registrations, student profiles, request-idempotency records, per-matriculation/course/day duplicate keys and administrator audit events. Individual attendance deletion also retains the course duplicate key. This prevents deleting attendance rows from silently erasing the application's anti-abuse, duplicate-prevention and identity-consistency history. A future privacy/retention policy should define authorized administrative procedures for correcting or removing those records.

## Build and deployment

The Functions runtime is Node.js 22. From the repository root:

```powershell
npm.cmd ci
npm.cmd ci --prefix functions
npm.cmd run functions:build
npm.cmd run lint --prefix functions
```

Deploy only after local tests, emulator/staging checks and explicit release approval:

```powershell
.\node_modules\.bin\firebase.cmd deploy --only functions,firestore
```

Do not deploy from an unreviewed working tree. Confirm the selected Firebase project before deployment.

## Netlify

Netlify publishes the `public/` directory as configured in `netlify.toml`.

## Repository hygiene

Never commit:

- Firebase service-account JSON files;
- private API credentials or passwords;
- App Check secret keys;
- `.env` files containing secrets;
- `node_modules` or generated `functions/lib` output.
