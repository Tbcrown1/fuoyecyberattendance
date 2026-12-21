import { readFileSync } from "node:fs";
import { before, after, test } from "node:test";
import assert from "node:assert/strict";

import {
  initializeTestEnvironment,
  assertSucceeds,
  assertFails
} from "@firebase/rules-unit-testing";

import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  deleteDoc
} from "firebase/firestore";

const projectId = "demo-fuoye-cyberattendance";
const rules = readFileSync(
  new URL("../firestore.rules", import.meta.url),
  "utf8"
);

let env;

before(async () => {
  env = await initializeTestEnvironment({
    projectId,
    firestore: {
      rules,
      host: "127.0.0.1",
      port: 8080
    }
  });

  await env.clearFirestore();

  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();

    await setDoc(doc(db, "admins/admin-1"), { enabled: true });
    await setDoc(doc(db, "attendance/record-1"), { name: "Test Student" });
    await setDoc(doc(db, "system/attendanceSession"), { active: true });
    await setDoc(doc(db, "system/attendanceLocation"), { latitude: 6.5 });
    await setDoc(doc(db, "system/attendanceSessionPrivate"), { latitude: 6.5 });
    await setDoc(doc(db, "workspaces/lecturer-1"), { ownerUid: "lecturer-1", status: "active" });
    await setDoc(doc(db, "workspaces/lecturer-1/attendance/record-1"), { name: "Lecturer One Student" });
    await setDoc(doc(db, "workspaces/lecturer-2"), { ownerUid: "lecturer-2", status: "active" });
    await setDoc(doc(db, "workspaces/lecturer-2/attendance/record-2"), { name: "Lecturer Two Student" });
    await setDoc(doc(db, "workspaces/lecturer-1/public/session"), { active: true, sessionId: "public-session" });
    await setDoc(doc(db, "workspaces/lecturer-1/private/settings"), { location: { lat: 6.5, lon: 4.5 } });
  });
});

after(async () => {
  if (env) await env.cleanup();
});

test("Public countdown document can be read without authentication", async () => {
  const db = env.unauthenticatedContext().firestore();

  await assertSucceeds(
    getDoc(doc(db, "system/attendanceSession"))
  );
});

test("Public countdown document cannot be written by clients", async () => {
  const db = env.unauthenticatedContext().firestore();

  await assertFails(
    setDoc(doc(db, "system/attendanceSession"), { active: false })
  );
});

test("Only an administrator can read attendance records", async () => {
  const adminDb = env.authenticatedContext("admin-1").firestore();
  const userDb = env.authenticatedContext("ordinary-user").firestore();
  const publicDb = env.unauthenticatedContext().firestore();

  await assertSucceeds(
    getDoc(doc(adminDb, "attendance/record-1"))
  );

  await assertFails(
    getDoc(doc(userDb, "attendance/record-1"))
  );

  await assertFails(
    getDoc(doc(publicDb, "attendance/record-1"))
  );
});

test("Even administrators cannot write attendance records directly", async () => {
  const db = env.authenticatedContext("admin-1").firestore();

  await assertFails(
    setDoc(doc(db, "attendance/new-record"), { name: "Student" })
  );

  await assertFails(
    updateDoc(doc(db, "attendance/record-1"), { name: "Changed" })
  );

  await assertFails(
    deleteDoc(doc(db, "attendance/record-1"))
  );
});

test("Private GPS documents are inaccessible to clients", async () => {
  const adminDb = env.authenticatedContext("admin-1").firestore();
  const userDb = env.authenticatedContext("ordinary-user").firestore();
  const publicDb = env.unauthenticatedContext().firestore();

  for (const db of [adminDb, userDb, publicDb]) {
    await assertFails(
      getDoc(doc(db, "system/attendanceLocation"))
    );

    await assertFails(
      getDoc(doc(db, "system/attendanceSessionPrivate"))
    );

    await assertFails(
      setDoc(doc(db, "system/attendanceLocation"), { latitude: 1 })
    );
  }
});

test("Server-side security and audit collections are inaccessible", async () => {
  const db = env.authenticatedContext("admin-1").firestore();

  const protectedPaths = [
    "admins/admin-1",
    "deviceRegistrations/device-1",
    "studentProfiles/student-1",
    "attendanceRequests/request-1",
    "courseAttendanceKeys/key-1",
    "adminAuditEvents/event-1"
  ];

  for (const path of protectedPaths) {
    await assertFails(getDoc(doc(db, path)));
    await assertFails(setDoc(doc(db, path), { test: true }));
  }
});

test("Lecturer workspace data is isolated by authenticated UID", async () => {
  const lecturerOne = env.authenticatedContext("lecturer-1").firestore();
  const lecturerTwo = env.authenticatedContext("lecturer-2").firestore();
  const outsider = env.authenticatedContext("ordinary-user").firestore();

  await assertSucceeds(getDoc(doc(lecturerOne, "workspaces/lecturer-1")));
  await assertFails(getDoc(doc(lecturerOne, "workspaces/lecturer-2")));
  await assertFails(getDoc(doc(outsider, "workspaces/lecturer-1")));

  await assertSucceeds(getDoc(doc(lecturerOne, "workspaces/lecturer-1/attendance/record-1")));
  await assertFails(getDoc(doc(lecturerOne, "workspaces/lecturer-2/attendance/record-2")));
  await assertSucceeds(getDoc(doc(lecturerTwo, "workspaces/lecturer-2/attendance/record-2")));
});

test("Lecturers cannot create or modify workspace data directly", async () => {
  const db = env.authenticatedContext("lecturer-1").firestore();

  await assertFails(setDoc(doc(db, "workspaces/lecturer-1"), { ownerUid: "attacker" }));
  await assertFails(setDoc(doc(db, "workspaces/lecturer-1/attendance/fake"), { name: "Injected" }));
  await assertFails(deleteDoc(doc(db, "workspaces/lecturer-1/attendance/record-1")));
});

test("Only the public lecturer session is readable by student QR visitors", async () => {
  const publicDb = env.unauthenticatedContext().firestore();
  const lecturerDb = env.authenticatedContext("lecturer-1").firestore();

  await assertSucceeds(getDoc(doc(publicDb, "workspaces/lecturer-1/public/session")));
  await assertSucceeds(getDoc(doc(lecturerDb, "workspaces/lecturer-1/public/session")));
  await assertFails(getDoc(doc(publicDb, "workspaces/lecturer-1/private/settings")));
  await assertFails(getDoc(doc(lecturerDb, "workspaces/lecturer-2/private/settings")));
});
