# Production test checklist

## Student concurrency
- [ ] Open the site on two phones before activation.
- [ ] Admin activates once.
- [ ] Both phones receive the same global session.
- [ ] Open a third phone after 2 minutes; it sees the remaining session, not a fresh 5 minutes.
- [ ] Admin resets; all connected phones receive the new session.
- [ ] Submit simultaneously from multiple phones and verify each valid student/course is recorded exactly once.

## Duplicate rules
- [ ] `abc123` and `ABC123` are treated as the same matric.
- [ ] `CSC301` and `csc301` are treated as the same course.
- [ ] Same matric + same course on the same day is rejected.
- [ ] Same matric + different course on the same day is accepted.
- [ ] Same matric can submit 2–3 different courses in a day.
- [ ] Changing name/department/faculty for an existing matric is rejected.

## Device
- [ ] Same browser installation + same matric can submit multiple courses.
- [ ] Same browser installation + different matric is rejected.
- [ ] Clearing browser storage is recognized as a limitation; App Check remains enabled.

## Location
- [ ] Inside radius accepted.
- [ ] Outside radius rejected.
- [ ] Location permission denied handled cleanly.

## Admin
- [ ] Non-admin Firebase user cannot open attendance dashboard.
- [ ] Admin can view records grouped/sorted by matric.
- [ ] Admin can delete one record.
- [ ] Admin can Delete All with one confirmation and all records disappear.
- [ ] PDF export works.
- [ ] Excel export works.

## Security
- [ ] No admin password appears in source.
- [ ] Firestore direct student write is denied.
- [ ] Firestore direct student attendance read is denied.
- [ ] App Check monitored, then enforced.
- [ ] No service-account key is in Git.
