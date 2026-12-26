import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { store, Timestamp } from "./support/fake-firebase.mjs";
import * as api from "../functions/src/index.ts";

const lecturer = (uid, verified = true, provider = "password") =>
  ({ uid, token: { email: `${uid}@example.com`, email_verified: verified, firebase: { sign_in_provider: provider } } });
const A = lecturer("LecturerA");
const B = lecturer("LecturerB");

let requests = 0;
const student = (overrides = {}) => api.submitAttendance({ data: {
  lecturerId: "LecturerA", name: "Ada", matric: "M1", department: "CS", faculty: "Science",
  course: "CSC303", latitude: 7, longitude: 5, deviceId: "device-1", requestId: `request-${++requests}`, ...overrides
} });
const keys = prefix => [...store.keys()].filter(key => key.startsWith(`${prefix}/`));
const start = (auth, data = {}) => api.resetAttendanceSession({ auth, data: { durationMinutes: 5, courseCode: "CSC303", ...data } });

beforeEach(async () => {
  store.clear();
  for (const auth of [A, B]) {
    await api.getAdminStatus({ auth });
    await api.updateAttendanceLocation({ auth, data: { lat: 7, lon: 5, radiusMeters: 20 } });
    await start(auth);
  }
});

test("only verified email/password lecturers get a workspace", async () => {
  await assert.rejects(api.getAdminStatus({}), /login required/);
  await assert.rejects(api.getAdminStatus({ auth: lecturer("x", false) }), /Verify/);
  await assert.rejects(api.getAdminStatus({ auth: lecturer("x", true, "anonymous") }), /Verify/);
});

test("course codes are normalised and the public session holds no coordinates", async () => {
  await api.stopAttendanceSession({ auth: A });
  await start(A, { courseCode: "cyb\u00a0 303", courseTitle: "  Network   Security " });
  const session = store.get("sessions/LecturerA");
  assert.equal(session.courseCode, "CYB303");
  assert.equal(session.courseTitle, "Network Security");
  assert.ok(!("locationConfig" in session));
});

test("bad session settings are rejected", async () => {
  await api.stopAttendanceSession({ auth: A });
  await assert.rejects(start(A, { courseCode: "CS303" }), /course code/i);
  await assert.rejects(start(A, { durationMinutes: 1 }), /between 2 and 10/);
  await assert.rejects(api.updateAttendanceLocation({ auth: A, data: { lat: 7, lon: 5, radiusMeters: 500 } }), /Radius/);
});

test("a running session cannot be replaced", async () => {
  await assert.rejects(start(A), /already running/);
});

test("wrong course, distance, link and closed session are rejected", async () => {
  await assert.rejects(student({ course: "MTH101" }), /does not match/);
  await assert.rejects(student({ latitude: 7.001 }), /outside/);
  await assert.rejects(student({ lecturerId: "../x" }), /invalid/);
  await assert.rejects(student({ lecturerId: "Nobody" }), /closed/);
  await api.stopAttendanceSession({ auth: A });
  await assert.rejects(student(), /closed/);
  assert.equal(keys("attendance").length, 0);
});

test("one record per student per course per day, for each lecturer separately", async () => {
  assert.equal((await student()).duplicate, false);
  assert.equal((await student()).duplicate, true);
  assert.equal((await student({ lecturerId: "LecturerB" })).duplicate, false);
  assert.equal(keys("attendance").length, 2);
});

test("a device or matric number cannot change identity", async () => {
  await student();
  await assert.rejects(student({ matric: "M2", name: "Bo" }), /another student/);
  await assert.rejects(student({ name: "Eve", deviceId: "device-2" }), /do not match/);
});

test("one lecturer's student details never block another lecturer's class", async () => {
  await student({ lecturerId: "LecturerB", name: "Wrong Name" });
  assert.equal((await student()).duplicate, false);
});

test("a lecturer can reset a student, but only in their own workspace", async () => {
  await student({ name: "Adda" });
  await api.stopAttendanceSession({ auth: A });
  await start(A, { courseCode: "MTH101" });
  const corrected = { course: "MTH101", name: "Ada" };
  await assert.rejects(student(corrected), /do not match/);

  assert.equal((await api.resetStudent({ auth: B, data: { matric: "M1" } })).removed, false);
  await assert.rejects(student(corrected), /do not match/);

  assert.equal((await api.resetStudent({ auth: A, data: { matric: " m1 " } })).removed, true);
  assert.equal((await student(corrected)).duplicate, false);
  await assert.rejects(api.resetStudent({ data: { matric: "M1" } }), /login required/);
});

test("resetting frees the phone but does not allow a second record that day", async () => {
  await student();
  await api.resetStudent({ auth: A, data: { matric: "M1" } });
  assert.equal((await student({ matric: "M2", name: "Bo" })).duplicate, false);
  assert.equal((await student({ deviceId: "device-9" })).duplicate, true);
});

test("a retry after a lost reply succeeds even once the session has closed", async () => {
  const same = { requestId: "lost-reply" };
  assert.equal((await student(same)).duplicate, false);
  await api.stopAttendanceSession({ auth: A });
  assert.equal((await student(same)).duplicate, true);
  assert.equal(keys("attendance").length, 1);
});

test("lecturers cannot delete each other's records", async () => {
  await student();
  await student({ lecturerId: "LecturerB" });
  const [mine] = keys("attendance").filter(key => key.includes("LecturerA"));
  const attendanceId = mine.slice("attendance/".length);
  await assert.rejects(api.deleteAttendance({ auth: B, data: { attendanceId } }), /another lecturer/);
  assert.equal((await api.deleteAllAttendance({ auth: A })).deletedCount, 1);
  assert.equal(keys("attendance").length, 1);
  assert.equal((await student()).duplicate, true, "a deleted record stays blocked that day");
});

test("clean-up removes data older than 14 days and keeps student profiles", async () => {
  const daysAgo = days => Timestamp.fromMillis(Date.now() - days * 86_400_000);
  await student();
  for (const name of ["attendance", "attendanceRequests", "courseAttendanceKeys"]) {
    store.set(`${name}/old`, { createdAt: daysAgo(15) });
    store.set(`${name}/recent`, { createdAt: daysAgo(13) });
  }
  const profiles = keys("studentProfiles").length;
  await api.purgeOldAttendance();
  for (const name of ["attendance", "attendanceRequests", "courseAttendanceKeys"]) {
    assert.ok(!store.has(`${name}/old`), name);
    assert.ok(store.has(`${name}/recent`), name);
  }
  assert.equal(keys("studentProfiles").length, profiles);
});
