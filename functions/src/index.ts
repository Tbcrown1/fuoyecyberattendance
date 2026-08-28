import { onCall, HttpsError } from "firebase-functions/v2/https";
import { setGlobalOptions } from "firebase-functions/v2/options";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";

initializeApp();
const db = getFirestore();

setGlobalOptions({
  region: "europe-west1",
  maxInstances: 10
});

const DEFAULT_DURATION_SECONDS = 300;
const SCHOOL_RADIUS_METERS = 200;

const SCHOOL_LOCATIONS = [
  { lat: 7.7762796, lon: 5.3143227 },
  { lat: 7.7769051, lon: 5.3140270 },
  { lat: 7.7761371, lon: 5.3119554 },
  { lat: 7.916858, lon: 5.324075 }
];

function normalize(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

function required(value: unknown, label: string, maxLength = 120): string {
  const result = normalize(value);
  if (!result || result.length > maxLength) {
    throw new HttpsError("invalid-argument", `${label} is required.`);
  }
  return result;
}

function distanceMeters(
  lat1: number, lon1: number,
  lat2: number, lon2: number
): number {
  const radius = 6371000;
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180;
  const dl = (lon2 - lon1) * Math.PI / 180;

  const a = Math.sin(dp / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) *
    Math.sin(dl / 2) ** 2;

  return 2 * radius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function withinSchool(lat: number, lon: number): boolean {
  return SCHOOL_LOCATIONS.some(location =>
    distanceMeters(lat, lon, location.lat, location.lon) <= SCHOOL_RADIUS_METERS
  );
}

function adminOnly(uid: string | undefined) {
  if (!uid) {
    throw new HttpsError("unauthenticated", "Administrator login required.");
  }
  return db.doc(`admins/${uid}`).get().then(snapshot => {
    if (!snapshot.exists) {
      throw new HttpsError("permission-denied", "Administrator access required.");
    }
  });
}

function nigeriaDayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

export const getAdminStatus = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);
  return { admin: true };
});

export const resetAttendanceSession = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);

  const requested = Number(request.data?.durationSeconds ?? DEFAULT_DURATION_SECONDS);
  const durationSeconds = Math.min(
    Math.max(Number.isFinite(requested) ? Math.floor(requested) : DEFAULT_DURATION_SECONDS, 60),
    3600
  );

  const startedAt = Timestamp.now();
  const expiresAt = Timestamp.fromMillis(
    startedAt.toMillis() + durationSeconds * 1000
  );

  const sessionId =
    `${startedAt.toMillis()}-${Math.random().toString(36).slice(2, 10)}`;

  await db.doc("system/attendanceSession").set({
    active: true,
    sessionId,
    startedAt,
    expiresAt,
    durationSeconds,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  await db.doc(`system/adminAudit`).set({
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: request.auth!.uid,
    action: "RESET_ATTENDANCE_SESSION"
  }, { merge: true });

  return {
    ok: true,
    sessionId,
    expiresAt: expiresAt.toMillis(),
    message: "ATTENDANCE SYSTEM ACTIVATED"
  };
});

export const submitAttendance = onCall({ enforceAppCheck: true }, async request => {
  const data = request.data ?? {};

  const name = required(data.name, "Full name");
  const matric = required(data.matric, "Matric number", 50);
  const department = required(data.department, "Department");
  const faculty = required(data.faculty, "Faculty");
  const course = required(data.course, "Course code", 50);
  const deviceId = required(data.deviceId, "Device ID", 200);
  const requestId = required(data.requestId, "Request ID", 100);

  const latitude = Number(data.latitude);
  const longitude = Number(data.longitude);

  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 ||
      longitude < -180 || longitude > 180) {
    throw new HttpsError("invalid-argument", "Invalid location.");
  }

  // Authoritative server-side location check.
  if (!withinSchool(latitude, longitude)) {
    throw new HttpsError("permission-denied", "Outside School Range.");
  }

  const sessionRef = db.doc("system/attendanceSession");
  const sessionSnap = await sessionRef.get();

  if (!sessionSnap.exists) {
    throw new HttpsError("failed-precondition", "Attendance is not active.");
  }

  const session = sessionSnap.data()!;
  const expiresAt = session.expiresAt as Timestamp;

  if (
    !session.active ||
    !session.sessionId ||
    !expiresAt?.toMillis ||
    Timestamp.now().toMillis() >= expiresAt.toMillis()
  ) {
    throw new HttpsError("failed-precondition", "Attendance session has expired.");
  }

  const dayKey = nigeriaDayKey(new Date());
  const attendanceId =
    `${dayKey}__${matric}__${course}`.replace(/[^A-Z0-9_:-]/g, "_");

  const attendanceRef = db.doc(`attendance/${attendanceId}`);
  const requestRef = db.doc(`attendanceRequests/${requestId}`);

  await db.runTransaction(async transaction => {
    // The request ID makes retries from the same submission idempotent.
    const requestSnapshot = await transaction.get(requestRef);

    if (requestSnapshot.exists) {
      throw new HttpsError(
        "already-exists",
        "This attendance submission has already been processed."
      );
    }

    // Every read is completed before writes for a valid Firestore transaction.
    const existing = await transaction.get(attendanceRef);

    if (existing.exists) {
      throw new HttpsError(
        "already-exists",
        `Attendance already recorded for ${course} today.`
      );
    }

    const deviceQuery = db.collection("attendance")
      .where("deviceId", "==", deviceId)
      .limit(10);

    const deviceSnapshot = await transaction.get(deviceQuery);

    for (const record of deviceSnapshot.docs) {
      const old = record.data();
      if (normalize(old.matric) !== matric) {
        throw new HttpsError(
          "already-exists",
          "This device has already been used by another student."
        );
      }
    }

    const matricQuery = db.collection("attendance")
      .where("matricNormalized", "==", matric)
      .limit(20);

    const matricSnapshot = await transaction.get(matricQuery);

    if (matricSnapshot.docs.length > 0) {
      const established = matricSnapshot.docs[0].data();

      if (
        normalize(established.name) !== name ||
        normalize(established.department) !== department ||
        normalize(established.faculty) !== faculty
      ) {
        throw new HttpsError(
          "failed-precondition",
          "The submitted student details do not match the existing matriculation record."
        );
      }
    }

    transaction.set(requestRef, {
      requestId,
      attendanceId,
      matricNormalized: matric,
      courseNormalized: course,
      sessionId: session.sessionId,
      dayKey,
      createdAt: FieldValue.serverTimestamp()
    });

    transaction.set(attendanceRef, {
      name,
      matric,
      matricNormalized: matric,
      department,
      faculty,
      course,
      courseNormalized: course,
      latitude,
      longitude,
      deviceId,
      requestId,
      sessionId: session.sessionId,
      dayKey,
      createdAt: FieldValue.serverTimestamp(),
      time: new Intl.DateTimeFormat("en-NG", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "Africa/Lagos"
      }).format(new Date())
    });
  });

  return {
    ok: true,
    message: "ATTENDANCE SUBMITTED SUCCESSFULLY"
  };
});

export const deleteAttendance = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);

  const id = required(request.data?.attendanceId, "Attendance ID", 200);
  await db.doc(`attendance/${id}`).delete();

  return { ok: true };
});

export const deleteAllAttendance = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);

  const snapshot = await db.collection("attendance").get();

  // One admin action. Firestore commits are chunked internally because
  // Firestore imposes a per-batch write limit.
  let deletedCount = 0;
  let batch = db.batch();
  let batchSize = 0;

  for (const record of snapshot.docs) {
    batch.delete(record.ref);
    batchSize++;
    deletedCount++;

    if (batchSize === 450) {
      await batch.commit();
      batch = db.batch();
      batchSize = 0;
    }
  }

  if (batchSize > 0) {
    await batch.commit();
  }

  return { ok: true, deletedCount };
});
