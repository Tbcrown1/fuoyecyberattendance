import { createHash, randomUUID } from "node:crypto";
import { onCall, HttpsError } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { setGlobalOptions } from "firebase-functions/v2/options";
import { initializeApp } from "firebase-admin/app";
import {
  getFirestore,
  FieldValue,
  FieldPath,
  Timestamp
} from "firebase-admin/firestore";
import type { Transaction, QueryDocumentSnapshot } from "firebase-admin/firestore";

initializeApp();
const db = getFirestore();

setGlobalOptions({ region: "europe-west1", maxInstances: 10 });

const DEFAULT_DURATION_MINUTES = 5;
const ALLOWED_RADII_METERS = new Set([20, 30, 40, 50]);
const MAX_HISTORY_CHECK = 100;

// Each lecturer (keyed by Firebase Auth UID) owns an isolated set of documents.
const sessionDoc = (lecturerId: string) => db.doc(`sessions/${lecturerId}`);
const privateSessionDoc = (lecturerId: string) => db.doc(`sessionPrivate/${lecturerId}`);
const locationDoc = (lecturerId: string) => db.doc(`lecturerLocations/${lecturerId}`);
const maintenanceDoc = (lecturerId: string) => db.doc(`maintenance/${lecturerId}`);

function requireLecturerId(value: unknown): string {
  // UIDs are case-sensitive, so they are validated but never normalized.
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new HttpsError("invalid-argument", "This attendance link is invalid. Ask your lecturer for a new one.");
  }
  return value;
}

function normalize(value: unknown): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
}

function required(value: unknown, label: string, maxLength = 120): string {
  const result = normalize(value);
  if (!result || result.length > maxLength) {
    throw new HttpsError("invalid-argument", `${label} is required or too long.`);
  }
  return result;
}

function normalizeCourseCode(value: unknown): string {
  if (typeof value !== "string") {
    throw new HttpsError("invalid-argument", "Course code must be three letters followed by three digits, with an optional single space.");
  }
  // Tolerate what phone keyboards add: full-width characters, invisible marks, extra spaces.
  const input = value.normalize("NFKC").replace(/[\u200B-\u200D\u2060\uFEFF]/g, "")
    .trim().replace(/\s+/g, " ").toUpperCase();
  if (!/^[A-Z]{3}(?: ?)[0-9]{3}$/.test(input)) {
    throw new HttpsError("invalid-argument", "Invalid course code. Use a format such as CSC303 or CSC 303.");
  }
  return input.replace(" ", "");
}

function hashIdentifier(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const earthRadiusMeters = 6371000;
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const deltaLat = (lat2 - lat1) * Math.PI / 180;
  const deltaLon = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(deltaLat / 2) ** 2 +
    Math.cos(p1) * Math.cos(p2) * Math.sin(deltaLon / 2) ** 2;
  return 2 * earthRadiusMeters * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function isValidLocationConfig(config: unknown): config is {
  lat: number;
  lon: number;
  radiusMeters: number;
  label?: string;
} {
  if (!config || typeof config !== "object") return false;
  const candidate = config as Record<string, unknown>;
  return Number.isFinite(candidate.lat) && Number(candidate.lat) >= -90 && Number(candidate.lat) <= 90 &&
    Number.isFinite(candidate.lon) && Number(candidate.lon) >= -180 && Number(candidate.lon) <= 180 &&
    Number.isInteger(candidate.radiusMeters) && ALLOWED_RADII_METERS.has(Number(candidate.radiusMeters));
}

function isWithinSessionRadius(
  latitude: number,
  longitude: number,
  config: { lat: number; lon: number; radiusMeters: number }
): boolean {
  return distanceMeters(latitude, longitude, config.lat, config.lon) <= config.radiusMeters;
}

// Any signed-in lecturer with a verified email may manage their own workspace only.
function lecturerOnly(auth: { uid: string; token: Record<string, any> } | undefined): string {
  if (!auth) throw new HttpsError("unauthenticated", "Lecturer login required.");
  if (auth.token.email_verified !== true || auth.token.firebase?.sign_in_provider !== "password") {
    throw new HttpsError("permission-denied", "Verify your email address before using your workspace.");
  }
  return auth.uid;
}

function nigeriaDayKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(date);
}

function addAdminAudit(
  transaction: Transaction,
  uid: string,
  action: string,
  details: Record<string, unknown> = {}
): void {
  const auditRef = db.collection("adminAuditEvents").doc();
  transaction.set(auditRef, {
    adminUid: uid,
    action,
    details,
    createdAt: FieldValue.serverTimestamp()
  });
}

// Verifies the lecturer and creates their workspace record on first sign-in.
export const getAdminStatus = onCall({ enforceAppCheck: true }, async request => {
  const uid = lecturerOnly(request.auth);
  const ref = db.doc(`lecturers/${uid}`);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) {
      transaction.create(ref, {
        email: request.auth!.token.email ?? null,
        createdAt: FieldValue.serverTimestamp()
      });
    }
  });
  return { admin: true };
});

// Public server clock used only to improve client countdown accuracy.
export const getAttendanceClock = onCall({ enforceAppCheck: true, maxInstances: 20 }, async () => {
  return { serverNow: Timestamp.now().toMillis() };
});

// Exact lecture coordinates are returned only to a verified administrator.
export const getAttendanceAdminSettings = onCall({ enforceAppCheck: true }, async request => {
  const uid = lecturerOnly(request.auth);
  const snapshot = await locationDoc(uid).get();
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
  const uid = lecturerOnly(request.auth);

  const lat = Number(request.data?.lat);
  const lon = Number(request.data?.lon);
  const radiusMeters = Number(request.data?.radiusMeters);
  const label = String(request.data?.label ?? "Lecture location").trim().slice(0, 100) || "Lecture location";

  if (!Number.isFinite(lat) || lat < -90 || lat > 90 ||
      !Number.isFinite(lon) || lon < -180 || lon > 180) {
    throw new HttpsError("invalid-argument", "Enter valid latitude and longitude.");
  }
  if (!Number.isInteger(radiusMeters) || !ALLOWED_RADII_METERS.has(radiusMeters)) {
    throw new HttpsError("invalid-argument", "Radius must be 20, 30, 40 or 50 metres.");
  }

  await db.runTransaction(async transaction => {
    await transaction.get(locationDoc(uid));
    transaction.set(locationDoc(uid), {
      lat,
      lon,
      radiusMeters,
      label,
      updatedAt: FieldValue.serverTimestamp(),
      updatedBy: uid
    });
    addAdminAudit(transaction, uid, "UPDATE_ATTENDANCE_LOCATION", {
      label,
      radiusMeters
    });
  });

  return { ok: true, message: "Lecture location saved for the next attendance session." };
});

export const resetAttendanceSession = onCall({ enforceAppCheck: true }, async request => {
  const uid = lecturerOnly(request.auth);

  const durationMinutes = Number(request.data?.durationMinutes ?? DEFAULT_DURATION_MINUTES);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 2 || durationMinutes > 10) {
    throw new HttpsError("invalid-argument", "Attendance duration must be between 2 and 10 minutes.");
  }

  const courseCode = normalizeCourseCode(request.data?.courseCode);
  const courseTitle = String(request.data?.courseTitle ?? "").trim().replace(/\s+/g, " ").slice(0, 100);
  const sessionRef = sessionDoc(uid);
  const privateSessionRef = privateSessionDoc(uid);

  const result = await db.runTransaction(async transaction => {
    const [currentSessionSnapshot, locationSnapshot] = await Promise.all([
      transaction.get(sessionRef),
      transaction.get(locationDoc(uid))
    ]);

    const now = Timestamp.now();
    if (currentSessionSnapshot.exists) {
      const current = currentSessionSnapshot.data()!;
      const currentExpiry = current.expiresAt as Timestamp | undefined;
      if (current.active === true && currentExpiry?.toMillis && currentExpiry.toMillis() > now.toMillis()) {
        throw new HttpsError(
          "failed-precondition",
          "Attendance is already running. Stop it or wait for it to expire before starting another session."
        );
      }
    }

    if (!locationSnapshot.exists || !isValidLocationConfig(locationSnapshot.data())) {
      throw new HttpsError(
        "failed-precondition",
        "Capture and save a valid lecture location with a 20m, 30m, 40m or 50m radius before starting attendance."
      );
    }

    const savedLocation = locationSnapshot.data()!;
    const sessionId = randomUUID();
    const expiresAt = Timestamp.fromMillis(now.toMillis() + durationMinutes * 60 * 1000);
    const locationConfig = {
      lat: Number(savedLocation.lat),
      lon: Number(savedLocation.lon),
      radiusMeters: Number(savedLocation.radiusMeters),
      label: String(savedLocation.label ?? "Lecture location")
    };

    // Public document contains countdown state only. Private document is backend-only.
    transaction.set(sessionRef, {
      active: true,
      sessionId,
      courseCode,
      courseTitle,
      startedAt: now,
      expiresAt,
      durationMinutes,
      durationSeconds: durationMinutes * 60,
      updatedAt: FieldValue.serverTimestamp()
    });
    transaction.set(privateSessionRef, {
      sessionId,
      courseCode,
      courseTitle,
      locationConfig,
      createdAt: FieldValue.serverTimestamp()
    });

    addAdminAudit(transaction, uid, "START_ATTENDANCE_SESSION", {
      sessionId,
      courseCode,
      durationMinutes,
      locationLabel: locationConfig.label,
      radiusMeters: locationConfig.radiusMeters
    });

    return { sessionId, expiresAt: expiresAt.toMillis(), radiusMeters: locationConfig.radiusMeters };
  });

  return { ok: true, ...result, message: "ATTENDANCE SYSTEM ACTIVATED" };
});

export const stopAttendanceSession = onCall({ enforceAppCheck: true }, async request => {
  const uid = lecturerOnly(request.auth);

  const sessionRef = sessionDoc(uid);
  const privateSessionRef = privateSessionDoc(uid);

  const result = await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(sessionRef);
    if (!snapshot.exists) {
      return { stopped: false, message: "There is no attendance session to stop." };
    }

    const current = snapshot.data()!;
    if (current.active !== true) {
      return { stopped: false, message: "Attendance is already closed." };
    }

    const now = Timestamp.now();
    transaction.set(sessionRef, {
      active: false,
      stoppedAt: now,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    transaction.delete(privateSessionRef);
    addAdminAudit(transaction, uid, "STOP_ATTENDANCE_SESSION", {
      sessionId: current.sessionId ?? null
    });

    return { stopped: true, message: "Attendance session stopped." };
  });

  return { ok: true, ...result };
});

// Higher ceiling than the other functions: many classes submit at the same moment.
export const submitAttendance = onCall({ enforceAppCheck: true, maxInstances: 20 }, async request => {
  const data = request.data ?? {};
  const lecturerId = requireLecturerId(data.lecturerId);
  const sessionRef = sessionDoc(lecturerId);
  const privateSessionRef = privateSessionDoc(lecturerId);
  const attendanceMaintenanceRef = maintenanceDoc(lecturerId);
  const name = required(data.name, "Full name");
  const matric = required(data.matric, "Matric number", 50);
  const department = required(data.department, "Department");
  const faculty = required(data.faculty, "Faculty");
  const course = normalizeCourseCode(data.course);
  const deviceId = required(data.deviceId, "Device ID", 200);
  const requestId = required(data.requestId, "Request ID", 100);

  const latitude = Number(data.latitude);
  const longitude = Number(data.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new HttpsError("invalid-argument", "Invalid location.");
  }

  const dayKey = nigeriaDayKey(new Date());
  const attendanceId = `${lecturerId}__${dayKey}__${encodeURIComponent(matric)}__${encodeURIComponent(course)}`;
  const attendanceRef = db.doc(`attendance/${attendanceId}`);
  const requestRef = db.doc(`attendanceRequests/${encodeURIComponent(requestId)}`);
  // This durable key is intentionally independent of attendance records so
  // Delete All and individual record deletion cannot reopen a same-day course.
  const courseKeyId = hashIdentifier(`${lecturerId}\n${dayKey}\n${matric}\n${course}`);
  const courseKeyRef = db.doc(`courseAttendanceKeys/${courseKeyId}`);
  const deviceHash = hashIdentifier(deviceId);
  const matricHash = hashIdentifier(matric);
  const deviceRegistrationRef = db.doc(`deviceRegistrations/${deviceHash}`);
  const studentProfileRef = db.doc(`studentProfiles/${matricHash}`);
  const deviceHistoryQuery = db.collection("attendance").where("deviceId", "==", deviceId).limit(MAX_HISTORY_CHECK + 1);
  const matricHistoryQuery = db.collection("attendance")
    .where("matricNormalized", "==", matric)
    .limit(MAX_HISTORY_CHECK + 1);
  const duplicateQuery = db.collection("attendance")
    .where("lecturerId", "==", lecturerId)
    .where("matricNormalized", "==", matric)
    .where("courseNormalized", "==", course)
    .where("dayKey", "==", dayKey)
    .limit(1);
  // Also inspect same-day records so older entries saved as "CSC 303" are
  // treated as duplicates of the canonical "CSC303" code.
  const sameDayMatricQuery = db.collection("attendance")
    .where("lecturerId", "==", lecturerId)
    .where("matricNormalized", "==", matric)
    .where("dayKey", "==", dayKey);

  const outcome = await db.runTransaction(async transaction => {
    const [
      requestSnapshot,
      courseKeySnapshot,
      existingAttendanceSnapshot,
      publicSessionSnapshot,
      privateSessionSnapshot,
      deviceRegistrationSnapshot,
      studentProfileSnapshot,
      deviceHistorySnapshot,
           matricHistorySnapshot,
      duplicateSnapshot,
      sameDayMatricSnapshot,
      maintenanceSnapshot
    ] = await Promise.all([
      transaction.get(requestRef),
      transaction.get(courseKeyRef),
      transaction.get(attendanceRef),
      transaction.get(sessionRef),
      transaction.get(privateSessionRef),
      transaction.get(deviceRegistrationRef),
      transaction.get(studentProfileRef),
      transaction.get(deviceHistoryQuery),
      transaction.get(matricHistoryQuery),
      transaction.get(duplicateQuery),
           transaction.get(sameDayMatricQuery),
      transaction.get(attendanceMaintenanceRef)
    ]);

    if (maintenanceSnapshot.exists) {
      throw new HttpsError(
        "failed-precondition",
        "Attendance records are being cleared. Please try again shortly."
      );
    }

    const legacySameCourseSnapshot = sameDayMatricSnapshot.docs.find(record => {
      const savedCourse = record.data().courseNormalized ?? record.data().course;
      try {
        return normalizeCourseCode(savedCourse) === course;
      } catch {
        return false;
      }
    });

    // A retry with the same request ID is idempotent and cannot create another record.
    // Answered first, so a student whose reply was lost on a weak network is not told the
    // submission failed just because the session has since closed or they have walked away.
    if (requestSnapshot.exists) {
      const previous = requestSnapshot.data()!;
      if (previous.lecturerId !== lecturerId || previous.matricNormalized !== matric || previous.courseNormalized !== course) {
        throw new HttpsError("already-exists", "This request ID has already been used.");
      }
      // Backfill the durable course key for requests created before this update.
      if (!courseKeySnapshot.exists) {
        transaction.create(courseKeyRef, {
          lecturerId,
          matricNormalized: matric,
          courseNormalized: course,
          dayKey,
          attendanceId: previous.attendanceId ?? attendanceId,
          createdAt: FieldValue.serverTimestamp()
        });
      }
      return { duplicate: true, message: "This submission was already received." };
    }

    const publicSession = publicSessionSnapshot.data();
    const privateSession = privateSessionSnapshot.data();
    const expiresAt = publicSession?.expiresAt as Timestamp | undefined;
    if (!publicSessionSnapshot.exists || publicSession?.active !== true ||
        !publicSession?.sessionId || !expiresAt?.toMillis ||
        Timestamp.now().toMillis() >= expiresAt.toMillis()) {
      throw new HttpsError("failed-precondition", "Attendance session has expired or is closed.");
    }

    if (!privateSessionSnapshot.exists || privateSession?.sessionId !== publicSession.sessionId ||
        !isValidLocationConfig(privateSession?.locationConfig)) {
      throw new HttpsError("failed-precondition", "The active session has no valid private location configuration. Please contact the administrator.");
    }

    // The course is fixed by the lecturer; students cannot submit a different one.
    if (privateSession.courseCode !== course) {
      throw new HttpsError("failed-precondition", "The course code does not match this attendance session. Reload the page.");
    }

    const locationConfig = privateSession.locationConfig;
    if (!isWithinSessionRadius(latitude, longitude, locationConfig)) {
      throw new HttpsError("permission-denied", "You are outside the authorised lecture location radius.");
    }

    // Persistent device mapping survives attendance deletion. Legacy attendance rows
    // are consulted once to seed the registry for devices already in use.
    if (deviceRegistrationSnapshot.exists) {
      if (deviceRegistrationSnapshot.data()?.matricNormalized !== matric) {
        throw new HttpsError("already-exists", "This device has already been associated with another student.");
      }
    } else {
      if (deviceHistorySnapshot.docs.length > MAX_HISTORY_CHECK) {
        throw new HttpsError("failed-precondition", "Device history needs administrator review before this device can be registered.");
      }
      for (const record of deviceHistorySnapshot.docs) {
        const previousMatric = normalize(record.data().matricNormalized ?? record.data().matric);
        if (previousMatric && previousMatric !== matric) {
          throw new HttpsError("already-exists", "This device has already been used by another student.");
        }
      }
    }

    // A persistent student profile preserves identity consistency after Delete All.
    if (studentProfileSnapshot.exists) {
      const profile = studentProfileSnapshot.data()!;
      if (normalize(profile.name) !== name ||
          normalize(profile.department) !== department ||
          normalize(profile.faculty) !== faculty) {
        throw new HttpsError("failed-precondition", "The submitted student details do not match the established matriculation profile.");
      }
    } else {
      if (matricHistorySnapshot.docs.length > MAX_HISTORY_CHECK) {
        throw new HttpsError("failed-precondition", "Student history needs administrator review before this profile can be registered.");
      }
      for (const record of matricHistorySnapshot.docs) {
        const previous = record.data();
        if (normalize(previous.name) !== name ||
            normalize(previous.department) !== department ||
            normalize(previous.faculty) !== faculty) {
          throw new HttpsError("failed-precondition", "The submitted student details do not match the existing matriculation record.");
        }
      }
    }

    transaction.set(deviceRegistrationRef, {
      matricNormalized: matric,
      createdAt: deviceRegistrationSnapshot.data()?.createdAt ?? FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp()
    }, { merge: true });
    transaction.set(studentProfileRef, {
      matricNormalized: matric,
      name,
      department,
      faculty,
      createdAt: studentProfileSnapshot.data()?.createdAt ?? FieldValue.serverTimestamp(),
      lastSeenAt: FieldValue.serverTimestamp()
    }, { merge: true });

    if (courseKeySnapshot.exists || existingAttendanceSnapshot.exists || !duplicateSnapshot.empty || legacySameCourseSnapshot) {
      const duplicateId = existingAttendanceSnapshot.exists
        ? attendanceId
        : (duplicateSnapshot.docs[0]?.id ?? legacySameCourseSnapshot?.id ?? attendanceId);
      transaction.set(requestRef, {
        lecturerId,
        requestId,
        attendanceId: duplicateId,
        matricNormalized: matric,
        courseNormalized: course,
        dayKey,
        sessionId: publicSession.sessionId,
        createdAt: FieldValue.serverTimestamp()
      });
      if (!courseKeySnapshot.exists) {
        transaction.create(courseKeyRef, {
          lecturerId,
          matricNormalized: matric,
          courseNormalized: course,
          dayKey,
          attendanceId: duplicateId,
          createdAt: FieldValue.serverTimestamp()
        });
      }
      return { duplicate: true, message: "Attendance was already recorded for this course today." };
    }

    transaction.set(requestRef, {
      lecturerId,
      requestId,
      attendanceId,
      matricNormalized: matric,
      courseNormalized: course,
      sessionId: publicSession.sessionId,
      dayKey,
      createdAt: FieldValue.serverTimestamp()
    });
    transaction.create(courseKeyRef, {
      lecturerId,
      matricNormalized: matric,
      courseNormalized: course,
      dayKey,
      attendanceId,
      createdAt: FieldValue.serverTimestamp()
    });

    transaction.set(attendanceRef, {
      lecturerId,
      name,
      matric,
      matricNormalized: matric,
      department,
      faculty,
      course,
      courseNormalized: course,
      courseTitle: privateSession.courseTitle ?? "",
      latitude,
      longitude,
      deviceIdHash: deviceHash,
      requestId,
      sessionId: publicSession.sessionId,
      dayKey,
      createdAt: FieldValue.serverTimestamp(),
      time: new Intl.DateTimeFormat("en-NG", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "Africa/Lagos"
      }).format(new Date())
    });

    return { duplicate: false, message: "ATTENDANCE SUBMITTED SUCCESSFULLY" };
  });

  return { ok: true, ...outcome };
});

export const deleteAttendance = onCall({ enforceAppCheck: true }, async request => {
  const uid = lecturerOnly(request.auth);
  const id = String(request.data?.attendanceId ?? "").trim();
  if (!id || id.length > 1000 || id.includes("/")) {
    throw new HttpsError("invalid-argument", "Attendance ID is required.");
  }
  const recordRef = db.doc(`attendance/${id}`);

  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(recordRef);
    if (snapshot.exists) {
      if (snapshot.data()?.lecturerId !== uid) {
        throw new HttpsError("permission-denied", "This record belongs to another lecturer.");
      }
      transaction.delete(recordRef);
    }
    addAdminAudit(transaction, uid, "DELETE_ATTENDANCE_RECORD", { attendanceId: id });
  });

  return { ok: true };
});

export const deleteAllAttendance = onCall(
  { enforceAppCheck: true, timeoutSeconds: 540 },
  async request => {
    const uid = lecturerOnly(request.auth);

    const lockToken = randomUUID();
    const attendanceMaintenanceRef = maintenanceDoc(uid);

    await db.runTransaction(async transaction => {
      const lockSnapshot = await transaction.get(attendanceMaintenanceRef);

      if (lockSnapshot.exists) {
        throw new HttpsError(
          "failed-precondition",
          "Another attendance maintenance operation is active."
        );
      }

      transaction.create(attendanceMaintenanceRef, {
        active: true,
        ownerToken: lockToken,
        adminUid: uid,
        startedAt: FieldValue.serverTimestamp()
      });
    });

    let deletedCount = 0;
    let cursor: QueryDocumentSnapshot | undefined;

    try {
      while (true) {
        let query = db.collection("attendance")
          .where("lecturerId", "==", uid)
          .orderBy(FieldPath.documentId())
          .limit(450);

        if (cursor) query = query.startAfter(cursor);

        const page = await query.get();
        if (page.empty) break;

        const batch = db.batch();

        for (const record of page.docs) {
          batch.delete(record.ref);
        }

        await batch.commit();

        deletedCount += page.size;
        cursor = page.docs[page.docs.length - 1];

        if (page.size < 450) break;
      }

      await db.collection("adminAuditEvents").add({
        adminUid: uid,
        action: "DELETE_ALL_ATTENDANCE_RECORDS",
        details: { deletedCount },
        createdAt: FieldValue.serverTimestamp()
      });

      return { ok: true, deletedCount };

    } finally {
      await db.runTransaction(async transaction => {
        const lockSnapshot = await transaction.get(attendanceMaintenanceRef);

        if (lockSnapshot.exists &&
            lockSnapshot.data()?.ownerToken === lockToken) {
          transaction.delete(attendanceMaintenanceRef);
        }
      });
    }
  }
);
// Keep in step with RETENTION_DAYS in public/js/admin.js and the text in public/js/legal.js.
const RETENTION_DAYS = 14;

// Permanently removes attendance data older than the retention period, once a day.
// Student profiles and device links are kept: they are what prevents proxy submissions.
export const purgeOldAttendance = onSchedule(
  { schedule: "every day 02:00", timeZone: "Africa/Lagos", timeoutSeconds: 540, maxInstances: 1 },
  async () => {
    const cutoff = Timestamp.fromMillis(Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000);
    const deleted: Record<string, number> = {};

    for (const name of ["attendance", "attendanceRequests", "courseAttendanceKeys"]) {
      deleted[name] = 0;
      while (true) {
        const page = await db.collection(name).where("createdAt", "<", cutoff).limit(450).get();
        if (page.empty) break;
        const batch = db.batch();
        for (const record of page.docs) batch.delete(record.ref);
        await batch.commit();
        deleted[name] += page.size;
      }
    }

    console.log("Automatic retention clean-up", deleted);
  }
);
