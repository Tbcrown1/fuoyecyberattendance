# Cyber Attendance

Web attendance for lecture classes. Static site on Netlify (`public/`), Firebase Authentication, Firestore and Cloud Functions (`functions/`, region `europe-west1`).

## How it works

1. A lecturer registers with email and password, verifies the email and signs in to a private workspace.
2. The lecturer saves the lecture location with a 20, 30, 40 or 50 m radius, then starts a 2 to 10 minute session for a course (title optional).
3. Students open `/?l=<lecturer id>` (link or QR code). The course is fixed; they submit name, matric number, department, faculty and location.
4. The lecturer searches, deletes and exports records (PDF, Word, Excel).
5. Records are deleted automatically 14 days after submission.

## Rules enforced by the server

- App Check (reCAPTCHA Enterprise) on every callable function.
- Active, unexpired session, matching course, and position within the session's radius.
- One record per lecturer, matric number, course and day; retries of a request are not duplicated.
- Within each lecturer's workspace: one browser installation per matric number, and consistent name, department and faculty. The lecturer can reset a student.
- Lecturers can read and delete only their own records. Lecture coordinates are not readable by browsers.

## Data

| Collection | Holds | Removed |
|---|---|---|
| `lecturers`, `lecturerLocations` | account and saved location | manually |
| `sessions`, `sessionPrivate` | current session (public fields / location snapshot) | replaced by the next session |
| `attendance`, `attendanceRequests`, `courseAttendanceKeys` | records and duplicate control | after 14 days |
| `studentProfiles`, `deviceRegistrations` | anti-proxy checks, one set per lecturer | by the lecturer's "Reset a Student" |
| `adminAuditEvents` | lecturer actions | manually |

## Known limitations

- Browser GPS can be faked, and clearing browser data resets the device check.
- The attendance link and QR code do not change between sessions.
- Anyone can register as a lecturer.

See [MAINTENANCE.md](MAINTENANCE.md) for testing, deployment and troubleshooting.
