# FUOYE Cyber Attendance — Production Master

This repository is a production reconstruction of the existing FUOYE Cyber Attendance application. The visible student/admin design and workflow are intentionally retained while the security/data flow is moved to trusted Firebase backend functions.

## Required behavior

- One global attendance session for all students.
- Default global session: 5 minutes.
- Admin "Toggle ON Attendance" starts/resets the global session.
- Resetting creates a new session for every connected student.
- The browser timer is only a display; the backend is authoritative.
- A student can submit multiple different courses on the same day.
- Same matric + same course cannot be submitted twice on the same day.
- Matric, name, department, faculty and course are normalized to uppercase.
- Existing student identity details must remain consistent across courses.
- One browser installation/device ID is associated with one matric number.
- GPS remains a 200m FUOYE radius check and is repeated on the server.
- Admin records are sorted/grouped by matric number.
- Delete one and Delete All are server-side admin operations.
- PDF and Excel export are available.
- Footer is 2027.

## Security model

### Admin
Firebase Authentication + `admins/<UID>` authorization document.

There is **no admin password in client JavaScript**.

### Attendance
Students never write directly to Firestore. They call the trusted `submitAttendance` Cloud Function.

The function checks:
1. active global session;
2. authoritative session expiry;
3. valid coordinates;
4. FUOYE 200m radius;
5. same-day matric/course uniqueness;
6. one-device-to-one-matric policy;
7. consistency of name/department/faculty across a matriculation number.

### Firestore
The rules deny all direct browser writes to attendance. Only admins can read attendance.

### App Check
Configure Firebase App Check with reCAPTCHA Enterprise and place the **public site key** in `public/js/firebase.js`. Then monitor traffic and enable enforcement. Do not put an App Check secret key in the repository.

## Firebase setup

1. Create/verify the Firebase Authentication administrator.
2. Copy the admin user's UID.
3. In Firestore, create `admins/<ADMIN_UID>` with any harmless field such as:
   `role: "admin"`
   The public client cannot create this document.
4. Configure App Check for the web app.
5. Replace `REPLACE_WITH_RECAPTCHA_ENTERPRISE_SITE_KEY` in `public/js/firebase.js`.
6. Build and deploy Cloud Functions and Firestore rules.
7. Test before replacing the live Netlify deployment.

## Termux

Firebase Cloud Functions currently support Node.js 20 and 22. This project deploys functions on Node.js 22.

```bash
cd fuoyecyberattendance
npm install
npm run functions:install
npm run functions:build
npx firebase login
npx firebase use fuoyecyberattendance
npm run firebase:deploy
```

Local emulator:

```bash
npx firebase emulators:start --only functions,firestore
```

## Netlify

Netlify should publish:

```text
public/
```

The included `netlify.toml` already specifies this.

## GitHub

```bash
git init
git add .
git commit -m "Build production FUOYE Cyber Attendance"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/fuoyecyberattendance.git
git push -u origin main
```

Never commit:
- Firebase service-account JSON
- private API credentials
- passwords
- App Check secret keys
- `.env` files containing secrets

## Important limitation: device identity

A normal browser cannot prove an unforgeable physical handset identity. The installation ID is therefore an anti-sharing control, not a hardware security boundary. Clearing browser storage can create a new ID. Stronger controls are the server-side checks, Firebase Auth for admins, Firestore rules, App Check, session enforcement and transaction-based uniqueness.
