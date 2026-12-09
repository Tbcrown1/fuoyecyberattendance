# FUOYE CyberAttendance verification checklist

Do not mark a test as passed until it has been executed against the intended environment and its result recorded.

## Session lifecycle
- [ ] Admin must be authenticated and present in `admins/<UID>` to start or stop a session.
- [ ] Starting without a saved valid lecture location is rejected.
- [ ] The default radius is 20m; only 30m, 40m and 50m alternatives are accepted.
- [ ] Invalid radii (including 10m, 25m, 200m and 5000m) are rejected by the backend.
- [ ] All students see the same global session and server-based remaining time.
- [ ] A third phone joining after 2 minutes sees the remaining time, not a new timer.
- [ ] An unexpired active session cannot be replaced by another start request.
- [ ] Admin Stop Attendance Session immediately closes submissions.
- [ ] Session automatically expires at the backend expiry time.
- [ ] Location/radius changes during an active session do not change that session's private snapshot.
- [ ] The next session uses the newly saved location/radius.

## GPS and privacy
- [ ] A student inside the saved session radius is accepted.
- [ ] A student outside the saved session radius is rejected.
- [ ] Location permission denied is handled clearly in the browser.
- [ ] Invalid latitude/longitude values are rejected by the backend.
- [ ] Public `system/attendanceSession` contains no latitude, longitude or location configuration.
- [ ] Unauthenticated clients cannot read `system/attendanceLocation`.
- [ ] Unauthenticated clients cannot read `system/attendanceSessionPrivate`.
- [ ] Student attendance coordinates are readable only by admins.
- [ ] Document the limitation that browser GPS can be spoofed; do not claim it proves physical presence.

## Duplicate and identity rules
- [ ] `abc123` and `ABC123` are treated as the same matric number.
- [ ] Course codes accept any three letters plus three digits, either compact (`CSC301`) or with exactly one space (`CSC 301`).
- [ ] Compact and one-space course forms normalize to the same uppercase compact course code.
- [ ] Malformed course codes (`CSC-301`, `CSC  301`, `CS301`, `CSC3001`) are rejected by both frontend and backend.
- [ ] `CSC301` and `CSC 301` are treated as the same course.
- [ ] Same matric + same course on the same Nigeria calendar day is rejected.
- [ ] Same matric + different course on the same day is accepted.
- [ ] Same matric can submit multiple different courses on a day.
- [ ] Same matric + same course remains rejected after individual attendance deletion.
- [ ] Same matric + same course remains rejected after Delete All.
- [ ] Course duplicate keys are retained independently from attendance rows.
- [ ] Changing name, department or faculty for an established matric is rejected.
- [ ] Concurrent duplicate submissions create only one attendance record.
- [ ] Retrying the same request ID is idempotent.

## Device association
- [ ] One browser installation can submit multiple courses for the same matric.
- [ ] The same device ID cannot be registered to a different matric.
- [ ] Device registration survives Delete All.
- [ ] Clearing or changing browser storage is documented as a limitation, not treated as proof of a new physical device.
- [ ] Existing device history migration rejects conflicting historical associations.

## Administrator and data operations
- [ ] Non-admin Firebase users cannot access the admin dashboard data.
- [ ] Admin records are grouped and sorted by matric.
- [ ] Admin can delete one attendance record.
- [ ] Delete All deletes attendance rows in pages and reports the deleted count.
- [ ] Delete All retains device registrations, student profiles, request history, course duplicate keys and audit events.
- [ ] Admin start, stop, location update, delete-one and Delete All actions create separate audit events.
- [ ] PDF export works.
- [ ] Excel export works.
- [ ] Export library load failure is reported without breaking the dashboard.

## App Check and Firestore security
- [ ] All deployed callable functions enforce App Check.
- [ ] App Check valid web client requests succeed.
- [ ] Requests without valid App Check are rejected by callable Functions.
- [ ] Firestore direct student writes to attendance are denied.
- [ ] Firestore direct student reads of attendance are denied.
- [ ] Public session read works without exposing private location data.
- [ ] Backend-only collections are not readable/writable by browser clients.
- [ ] No service-account key or private secret is committed to Git.

## Operational and regression checks
- [ ] Student form and review flow work on desktop and mobile.
- [ ] QR code opens the attendance page; it is understood to be a navigation shortcut, not proof of attendance.
- [ ] Countdown remains consistent across devices with different local clocks.
- [ ] Network interruption and retry behaviour is tested.
- [ ] Admin login, logout and re-login work.
- [ ] Existing attendance records remain readable after deployment.
- [ ] Functions build and type-check pass.
- [ ] Firestore rules and required indexes are deployed to staging and verified.
- [ ] Production deployment is approved explicitly before execution.
