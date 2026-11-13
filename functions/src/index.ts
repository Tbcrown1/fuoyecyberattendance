import { onCall, HttpsError } from "firebase-functions/v2/https";
import { setGlobalOptions } from "firebase-functions/v2/options";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, FieldValue, Timestamp } from "firebase-admin/firestore";

initializeApp();
const db = getFirestore();

setGlobalOptions({ region: "europe-west1", maxInstances: 10 });

const DEFAULT_DURATION_MINUTES = 5;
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

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const radius = 6371000;
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180;
  const dl = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dp / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * radius * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function withinConfiguredLocation(lat: number, lon: number, config: any): boolean {
  if (config && Number.isFinite(config.lat) && Number.isFinite(config.lon) &&
      Number.isFinite(config.radiusMeters)) {
    return distanceMeters(lat, lon, config.lat, config.lon) <= config.radiusMeters;
  }

  // Backward compatibility for sessions created before configurable locations.
  return SCHOOL_LOCATIONS.some(location =>
    distanceMeters(lat, lon, location.lat, location.lon) <= SCHOOL_RADIUS_METERS
  );
}

function adminOnly(uid: string | undefined) {
  if (!uid) throw new HttpsError("unauthenticated", "Administrator login required.");
  return db.doc(`admins/${uid}`).get().then(snapshot => {
    if (!snapshot.exists) throw new HttpsError("permission-denied", "Administrator access required.");
  });
}

function nigeriaDayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(date);
}

export const getAdminStatus = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);
  return { admin: true };
});

// The browser uses this server timestamp to keep the countdown correct even
// when a student's device clock is inaccurate.
export const getAttendanceClock = onCall({ enforceAppCheck: true }, async () => {
  return { serverNow: Timestamp.now().toMillis() };
});

// Lecture coordinates are private to verified administrators.
export const getAttendanceAdminSettings = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);
  const snapshot = await db.doc("system/attendanceLocation").get();
  if (!snapshot.exists) return { location: null };
  const location = snapshot.data()!;
  return {
    location: {
      lat: location.lat,
      lon: location.lon,
      radiusMeters: location.radiusMeters,
      label: location.label ?? "Lecture location",
      updatedAt: location.updatedAt?.toMillis?.() ?? null
    }
  };
});

export const updateAttendanceLocation = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);
  const lat = Number(request.data?.lat);
  const lon = Number(request.data?.lon);
  const radiusMeters = Number(request.data?.radiusMeters);
  const label = String(request.data?.label ?? "Lecture location").trim().slice(0, 100);

  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new HttpsError("invalid-argument", "Enter valid latitude and longitude.");
  }
  if (!Number.isInteger(radiusMeters) || radiusMeters < 10 || radiusMeters > 5000) {
    throw new HttpsError("invalid-argument", "Radius must be between 10 and 5,000 metres.");
  }

  await db.doc("system/attendanceLocation").set({
    lat, lon, radiusMeters, label: label || "Lecture location",
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: request.auth!.uid
  });

  await db.doc("system/adminAudit").set({
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: request.auth!.uid,
    action: "UPDATE_ATTENDANCE_LOCATION"
  }, { merge: true });

  return { ok: true, message: "Attendance location saved." };
});

export const resetAttendanceSession = onCall({ enforceAppCheck: true }, async request => {
  await adminOnly(request.auth?.uid);

  const durationMinutes = Number(request.data?.durationMinutes ?? DEFAULT_DURATION_MINUTES);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 2 || durationMinutes > 10) {
    throw new HttpsError("invalid-argument", "Attendance duration must be between 2 and 10 minutes.");
  }

  const sessionRef = db.doc("system/attendanceSession");
  const locationRef = db.doc("system/attendanceLocation");

  const result = await db.runTransaction(async transaction => {
    const [currentSnap, locationSnap] = await Promise.all([
      transaction.get(sessionRef),
      transaction.get(locationRef)
    ]);

    const now = Timestamp.now();
    if (currentSnap.exists) {
      const current = currentSnap.data()!;
      const expiry = current.expiresAt as Timestamp | undefined;
      if (current.active === true && expiry?.toMillis && expiry.toMillis() > now.toMillis()) {
        throw new HttpsError(
          "failed-precondition",
          "Attendance is already running. A new timer can be deployed only after it expires."
        );
      }
    }

    const locationConfig = locationSnap.exists
      ? locationSnap.data()
      : { legacy: true, radiusMeters: SCHOOL_RADIUS_METERS, locations: SCHOOL_LOCATIONS };

    const expiresAt = Timestamp.fromMillis(now.toMillis() + durationMinutes * 60 * 1000);
    const sessionId = `${now.toMillis()}-${Math.random().toString(36).slice(2, 10)}`;

    transaction.set(sessionRef, {
      active: true,
      sessionId,
      startedAt: now,
      expiresAt,
      durationMinutes,
      durationSeconds: durationMinutes * 60,
      locationConfig,
      updatedAt: FieldValue.serverTimestamp()
    });

    transaction.set(db.doc("system/adminAudit"), {
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: request.auth!.uid,
      action: "DEPLOY_ATTENDANCE_SESSION",
      sessionId,
      durationMinutes
    }, { merge: true });

    return { sessionId, expiresAt: expiresAt.toMillis() };
  });

  return {
    ok: true,
    ...result,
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
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new HttpsError("invalid-argument", "Invalid location.");
  }

  const sessionRef = db.doc("system/attendanceSession");
  const sessionSnap = await sessionRef.get();
  if (!sessionSnap.exists) {
    throw new HttpsError("failed-precondition", "Attendance is not active.");
  }

  const session = sessionSnap.data()!;
  const expiresAt = session.expiresAt as Timestamp;
  if (!session.active || !session.sessionId || !expiresAt?.toMillis ||
      Timestamp.now().toMillis() >= expiresAt.toMillis()) {
    throw new HttpsError("failed-precondition", "Attendance session has expired.");
  }

  if (!withinConfiguredLocation(latitude, longitude, session.locationConfig)) {
    throw new HttpsError("permission-denied", "You are outside the authorised lecture location radius.");
  }

  const dayKey = nigeriaDayKey(new Date());
  // Length-prefixed components avoid collisions caused by replacing punctuation
  // in different matric/course values with the same underscore.
  const attendanceId = `${dayKey}__${encodeURIComponent(matric)}__${encodeURIComponent(course)}`;
  const attendanceRef = db.doc(`attendance/${attendanceId}`);
  const requestRef = db.doc(`attendanceRequests/${encodeURIComponent(requestId)}`);

  const outcome = await db.runTransaction(async transaction => {
    const requestSnapshot = await transaction.get(requestRef);
    const existing = await transaction.get(attendanceRef);
    const deviceQuery = db.collection("attendance").where("deviceId", "==", deviceId).limit(10);
    const matricQuery = db.collection("attendance").where("matricNormalized", "==", matric).limit(100);
    const duplicateQuery = db.collection("attendance")
      .where("matricNormalized", "==", matric)
      .where("courseNormalized", "==", course)
      .where("dayKey", "==", dayKey)
      .limit(1);
    const legacyAttendanceId = `${dayKey}__${matric}__${course}`.replace(/[^A-Z0-9_:-]/g, "_");
    const legacyAttendanceRef = db.doc(`attendance/${legacyAttendanceId}`);
    const [deviceSnapshot, matricSnapshot, duplicateSnapshot, legacySnapshot, liveSessionSnapshot] = await Promise.all([
      transaction.get(deviceQuery),
      transaction.get(matricQuery),
      transaction.get(duplicateQuery),
      transaction.get(legacyAttendanceRef),
      transaction.get(sessionRef)
    ]);

    const liveSession = liveSessionSnapshot.data();
    const liveExpiry = liveSession?.expiresAt as Timestamp | undefined;
    if (!liveSessionSnapshot.exists || liveSession?.active !== true ||
        liveSession?.sessionId !== session.sessionId ||
        !liveExpiry?.toMillis || Timestamp.now().toMillis() >= liveExpiry.toMillis()) {
      throw new HttpsError("failed-precondition", "Attendance session has expired.");
    }

    if (requestSnapshot.exists) {
      const previous = requestSnapshot.data()!;
      if (previous.matricNormalized !== matric || previous.courseNormalized !== course) {
        throw new HttpsError("already-exists", "This request ID has already been used.");
      }
      return { duplicate: true, message: "This submission was already received." };
    }

    for (const record of deviceSnapshot.docs) {
      if (normalize(record.data().matric) !== matric) {
        throw new HttpsError("already-exists", "This device has already been used by another student.");
      }
    }

    if (matricSnapshot.docs.length > 0) {
      const established = matricSnapshot.docs[0].data();
      if (normalize(established.name) !== name ||
          normalize(established.department) !== department ||
          normalize(established.faculty) !== faculty) {
        throw new HttpsError(
          "failed-precondition",
          "The submitted student details do not match the existing matriculation record."
        );
      }
    }

    // Exact indexed lookup catches an existing matric/course/day even when
    // the student has accumulated more than 100 historical attendance rows.
    // Also check the former sanitised document ID during the ID-format migration.
    if (existing.exists || legacySnapshot.exists || !duplicateSnapshot.empty) {
      transaction.set(requestRef, {
        requestId, attendanceId: existing.exists ? attendanceId :
          (duplicateSnapshot.docs[0]?.id ?? legacyAttendanceId),
        matricNormalized: matric, courseNormalized: course, dayKey,
        sessionId: session.sessionId, createdAt: FieldValue.serverTimestamp()
      });
      return { duplicate: true, message: "Attendance was already recorded for this course today." };
    }

    transaction.set(requestRef, {
      requestId, attendanceId, matricNormalized: matric, courseNormalized: course,
      sessionId: session.sessionId, dayKey, createdAt: FieldValue.serverTimestamp()
    });

    transaction.set(attendanceRef, {
      name, matric, matricNormalized: matric, department, faculty, course,
      courseNormalized: course, latitude, longitude, deviceId, requestId,
      sessionId: session.sessionId, dayKey,
      createdAt: FieldValue.serverTimestamp(),
      time: new Intl.DateTimeFormat("en-NG", {
        dateStyle: "medium", timeStyle: "medium", timeZone: "Africa/Lagos"
      }).format(new Date())
    });

    return { duplicate: false, message: "ATTENDANCE SUBMITTED SUCCESSFULLY" };
  });

  return { ok: true, ...outcome };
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
  if (batchSize > 0) await batch.commit();
  return { ok: true, deletedCount };
});
