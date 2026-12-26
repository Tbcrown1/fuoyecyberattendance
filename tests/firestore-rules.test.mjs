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
  deleteDoc,
  collection,
  getDocs,
  query,
  where
} from "firebase/firestore";

const projectId = "demo-fuoye-cyberattendance";
const rules = readFileSync(
  new URL("../firestore.rules", import.meta.url),
  "utf8"
);

let env;
const verified = { email_verified: true, firebase: { sign_in_provider: "password" } };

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
    await setDoc(doc(db, "attendance/record-1"), { name: "Test Student", lecturerId: "admin-1" });
    await setDoc(doc(db, "sessions/admin-1"), { active: true });
    await setDoc(doc(db, "lecturerLocations/admin-1"), { latitude: 6.5 });
    await setDoc(doc(db, "sessionPrivate/admin-1"), { latitude: 6.5 });
  });
});

after(async () => {
  if (env) await env.cleanup();
});

test("Public countdown document can be read without authentication", async () => {
  const db = env.unauthenticatedContext().firestore();

  await assertSucceeds(
    getDoc(doc(db, "sessions/admin-1"))
  );
});

test("Public countdown document cannot be written by clients", async () => {
  const db = env.unauthenticatedContext().firestore();

  await assertFails(
    setDoc(doc(db, "sessions/admin-1"), { active: false })
  );
});

test("Only the owning lecturer can read attendance records", async () => {
  const adminDb = env.authenticatedContext("admin-1", verified).firestore();
  const userDb = env.authenticatedContext("ordinary-user", verified).firestore();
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
  const db = env.authenticatedContext("admin-1", verified).firestore();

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
      getDoc(doc(db, "lecturerLocations/admin-1"))
    );

    await assertFails(
      getDoc(doc(db, "sessionPrivate/admin-1"))
    );

    await assertFails(
      setDoc(doc(db, "lecturerLocations/admin-1"), { latitude: 1 })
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

test("Unverified accounts cannot read records, even their own", async () => {
  const db = env.authenticatedContext("admin-1", { email_verified: false, firebase: { sign_in_provider: "password" } }).firestore();

  await assertFails(getDoc(doc(db, "attendance/record-1")));
});

test("Nobody can list sessions to discover lecturers", async () => {
  for (const db of [env.unauthenticatedContext().firestore(), env.authenticatedContext("admin-1", verified).firestore()]) {
    await assertFails(getDocs(collection(db, "sessions")));
  }
});

test("A lecturer can list only their own records", async () => {
  const owner = env.authenticatedContext("admin-1", verified).firestore();
  const other = env.authenticatedContext("lecturer-2", verified).firestore();
  const mine = db => query(collection(db, "attendance"), where("lecturerId", "==", "admin-1"));

  await assertSucceeds(getDocs(mine(owner)));
  await assertFails(getDocs(mine(other)));
  await assertFails(getDocs(collection(owner, "attendance")));
});
