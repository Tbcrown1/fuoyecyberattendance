import { onCall, HttpsError } from "firebase-functions/v2/https";
import type { CallableRequest } from "firebase-functions/v2/https";
import { getFirestore, FieldValue } from "firebase-admin/firestore";

function firestore() { return getFirestore(); }

function requireLecturer(request: CallableRequest<Record<string, unknown>>): string {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Please sign in with your lecturer account.");
  return uid;
}

function cleanText(value: unknown, label: string, maxLength = 120): string {
  const result = String(value ?? "").trim().replace(/\s+/g, " ");
  if (!result || result.length > maxLength) {
    throw new HttpsError("invalid-argument", `${label} is required and must be ${maxLength} characters or fewer.`);
  }
  return result;
}

/**
 * Provisions exactly one private workspace per Firebase Auth UID.
 * Repeated calls are idempotent; clients cannot choose another user's workspace ID.
 */
export const createLecturerWorkspace = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  const email = String(request.auth?.token.email ?? "").trim().toLowerCase();
  if (!email) throw new HttpsError("failed-precondition", "Your account must have an email address.");

  const displayName = cleanText(request.data?.displayName, "Lecturer name");
  const department = cleanText(request.data?.department, "Department");
  const workspaceRef = firestore().doc(`workspaces/${uid}`);
  const ownerRef = firestore().doc(`workspaces/${uid}/members/${uid}`);

  const created = await firestore().runTransaction(async transaction => {
    const [existing, ownerMembership] = await Promise.all([
      transaction.get(workspaceRef),
      transaction.get(ownerRef)
    ]);
    if (existing.exists) {
      if (existing.data()?.ownerUid !== uid) {
        throw new HttpsError("permission-denied", "This workspace is not owned by your account.");
      }
      // Repair a missing owner membership without changing an existing workspace profile.
      if (!ownerMembership.exists) {
        transaction.create(ownerRef, {
          uid,
          role: "owner",
          status: "active",
          createdAt: FieldValue.serverTimestamp()
        });
      } else if (ownerMembership.data()?.uid !== uid ||
          ownerMembership.data()?.role !== "owner" ||
          ownerMembership.data()?.status !== "active") {
        throw new HttpsError("permission-denied", "Your lecturer workspace membership is not valid.");
      }
      return false;
    }

    if (ownerMembership.exists) {
      throw new HttpsError("failed-precondition", "An incomplete lecturer membership exists. Please contact the system administrator.");
    }
    transaction.create(workspaceRef, {
      ownerUid: uid,
      ownerEmail: email,
      displayName,
      department,
      status: "active",
      schemaVersion: 1,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    transaction.create(ownerRef, {
      uid,
      role: "owner",
      status: "active",
      createdAt: FieldValue.serverTimestamp()
    });
    return true;
  });

  return { ok: true, workspaceId: uid, created, message: created ? "Lecturer workspace created." : "Lecturer workspace already exists." };
});

/** Returns only the signed-in lecturer's workspace profile. */
export const getLecturerWorkspace = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  const [workspace, membership] = await Promise.all([
    firestore().doc(`workspaces/${uid}`).get(),
    firestore().doc(`workspaces/${uid}/members/${uid}`).get()
  ]);

  if (!workspace.exists || workspace.data()?.ownerUid !== uid ||
      !membership.exists || membership.data()?.role !== "owner" ||
      membership.data()?.status !== "active") {
    throw new HttpsError("permission-denied", "No active lecturer workspace is associated with this account.");
  }

  const data = workspace.data()!;
  return {
    workspaceId: uid,
    displayName: data.displayName,
    department: data.department,
    status: data.status,
    schemaVersion: data.schemaVersion
  };
});


import { createHash, randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";

const ALLOWED_RADII = new Set([20, 30, 40, 50]);
const DEFAULT_SESSION_MINUTES = 5;
const workspaceRef = (uid: string) => firestore().doc(`workspaces/${uid}`);
const settingsRef = (uid: string) => workspaceRef(uid).collection("private").doc("settings");
const privateSessionRef = (uid: string) => workspaceRef(uid).collection("private").doc("session");
const publicSessionRef = (uid: string) => workspaceRef(uid).collection("public").doc("session");

async function requireOwner(uid: string) {
  const [workspace, member] = await Promise.all([
    workspaceRef(uid).get(),
    workspaceRef(uid).collection("members").doc(uid).get()
  ]);
  if (!workspace.exists || workspace.data()?.ownerUid !== uid ||
      workspace.data()?.status !== "active" || !member.exists ||
      member.data()?.role !== "owner" || member.data()?.status !== "active") {
    throw new HttpsError("permission-denied", "Your lecturer workspace is unavailable.");
  }
  return workspace;
}

function normalizeCourse(value: unknown): string {
  const raw = String(value ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3} ?[0-9]{3}$/.test(raw)) {
    throw new HttpsError("invalid-argument", "Enter a course code such as CSC303.");
  }
  return raw.replace(" ", "");
}

function nigeriaDay(date = new Date()) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos", year: "numeric", month: "2-digit", day: "2-digit"
  }).format(date);
}

function hash(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function validCoordinates(lat: number, lon: number) {
  return Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
    Number.isFinite(lon) && lon >= -180 && lon <= 180;
}

function distance(lat1: number, lon1: number, lat2: number, lon2: number) {
  const rad = Math.PI / 180, earth = 6371000;
  const a = Math.sin((lat2-lat1)*rad/2)**2 +
    Math.cos(lat1*rad)*Math.cos(lat2*rad)*Math.sin((lon2-lon1)*rad/2)**2;
  return 2 * earth * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

export const saveLecturerLocation = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  await requireOwner(uid);
  const lat = Number(request.data?.lat), lon = Number(request.data?.lon);
  const radiusMeters = Number(request.data?.radiusMeters);
  const label = cleanText(request.data?.label ?? "Lecture location", "Location name", 100);
  if (!validCoordinates(lat, lon)) throw new HttpsError("invalid-argument", "Enter valid lecture coordinates.");
  if (!Number.isInteger(radiusMeters) || !ALLOWED_RADII.has(radiusMeters)) {
    throw new HttpsError("invalid-argument", "Choose a radius of 20, 30, 40 or 50 metres.");
  }
  await settingsRef(uid).set({ location: { lat, lon, radiusMeters, label }, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return { ok: true, message: "Lecture location saved." };
});

export const getLecturerSettings = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  await requireOwner(uid);
  const snapshot = await settingsRef(uid).get();
  return { location: snapshot.data()?.location ?? null };
});

export const startLecturerAttendance = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  await requireOwner(uid);
  const durationMinutes = Number(request.data?.durationMinutes ?? DEFAULT_SESSION_MINUTES);
  if (!Number.isInteger(durationMinutes) || durationMinutes < 2 || durationMinutes > 10) {
    throw new HttpsError("invalid-argument", "Choose a session duration from 2 to 10 minutes.");
  }
  const result = await firestore().runTransaction(async tx => {
    const [settings, current] = await Promise.all([tx.get(settingsRef(uid)), tx.get(publicSessionRef(uid))]);
    const location = settings.data()?.location;
    if (!location || !validCoordinates(Number(location.lat), Number(location.lon)) ||
        !ALLOWED_RADII.has(Number(location.radiusMeters))) {
      throw new HttpsError("failed-precondition", "Save a valid lecture location before starting attendance.");
    }
    const now = Timestamp.now(), active = current.data();
    if (active?.active === true && active.expiresAt?.toMillis?.() > now.toMillis()) {
      throw new HttpsError("failed-precondition", "Your attendance session is already active.");
    }
    const sessionId = randomUUID();
    const expiresAt = Timestamp.fromMillis(now.toMillis() + durationMinutes * 60000);
    tx.set(privateSessionRef(uid), { sessionId, location: {
      lat: Number(location.lat), lon: Number(location.lon),
      radiusMeters: Number(location.radiusMeters), label: String(location.label ?? "Lecture location")
    }, createdAt: FieldValue.serverTimestamp() });
    tx.set(publicSessionRef(uid), {
      active: true, sessionId, startedAt: now, expiresAt,
      durationMinutes, updatedAt: FieldValue.serverTimestamp()
    });
    return { sessionId, expiresAt: expiresAt.toMillis() };
  });
  return { ok: true, ...result, workspaceId: uid };
});

export const stopLecturerAttendance = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  await requireOwner(uid);
  await firestore().runTransaction(async tx => {
    const session = await tx.get(publicSessionRef(uid));
    if (session.exists) tx.set(publicSessionRef(uid), {
      active: false, stoppedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.delete(privateSessionRef(uid));
  });
  return { ok: true, message: "Your attendance session is closed." };
});

/** Public student submission is constrained to the selected lecturer's active workspace session. */
export const submitLecturerAttendance = onCall({ enforceAppCheck: true }, async request => {
  const uid = cleanText(request.data?.workspaceId, "Workspace", 128);
  const workspace = await workspaceRef(uid).get();
  if (!workspace.exists || workspace.data()?.status !== "active" || workspace.data()?.ownerUid !== uid) {
    throw new HttpsError("not-found", "This lecturer attendance page is unavailable.");
  }
  const name = cleanText(request.data?.name, "Full name");
  const matric = cleanText(request.data?.matric, "Matric number", 50).toUpperCase();
  const department = cleanText(request.data?.department, "Department");
  const faculty = cleanText(request.data?.faculty, "Faculty");
  const course = normalizeCourse(request.data?.course);
  const requestId = cleanText(request.data?.requestId, "Submission reference", 100);
  const deviceId = cleanText(request.data?.deviceId, "Device reference", 200);
  const lat = Number(request.data?.latitude), lon = Number(request.data?.longitude);
  if (!validCoordinates(lat, lon)) throw new HttpsError("invalid-argument", "Your current location could not be verified.");

  const dayKey = nigeriaDay();
  const recordId = hash(`${dayKey}|${matric}|${course}`);
  const recordRef = workspaceRef(uid).collection("attendance").doc(recordId);
  const keyRef = workspaceRef(uid).collection("attendanceKeys").doc(recordId);
  const requestRef = workspaceRef(uid).collection("requests").doc(hash(requestId));
  const deviceRef = workspaceRef(uid).collection("deviceRegistrations").doc(hash(deviceId));
  const studentRef = workspaceRef(uid).collection("studentProfiles").doc(hash(matric));
  const outcome = await firestore().runTransaction(async tx => {
    const [pub, priv, existing, key, priorRequest, device, student] = await Promise.all([
      tx.get(publicSessionRef(uid)), tx.get(privateSessionRef(uid)),
      tx.get(recordRef), tx.get(keyRef), tx.get(requestRef), tx.get(deviceRef), tx.get(studentRef)
    ]);
    const session = pub.data(), expires = session?.expiresAt;
    if (!pub.exists || session?.active !== true || !expires?.toMillis ||
        expires.toMillis() <= Timestamp.now().toMillis() ||
        !priv.exists || priv.data()?.sessionId !== session.sessionId) {
      throw new HttpsError("failed-precondition", "This lecturer's attendance session is closed.");
    }
    const location = priv.data()?.location;
    if (!location || distance(lat, lon, Number(location.lat), Number(location.lon)) > Number(location.radiusMeters)) {
      throw new HttpsError("permission-denied", "You are outside this lecture's authorised attendance area.");
    }
    if (priorRequest.exists) return { duplicate: true, message: "Your submission has already been received." };
    if (device.exists && device.data()?.matricNormalized !== matric) {
      throw new HttpsError("already-exists", "This device has already been associated with another student in this lecturer's workspace.");
    }
    if (student.exists) {
      const profile = student.data()!;
      if (String(profile.name).trim().toUpperCase() !== name.toUpperCase() ||
          String(profile.department).trim().toUpperCase() !== department.toUpperCase() ||
          String(profile.faculty).trim().toUpperCase() !== faculty.toUpperCase()) {
        throw new HttpsError("failed-precondition", "These student details do not match the existing matriculation profile.");
      }
    }
    if (key.exists || existing.exists) {
      tx.create(requestRef, { requestIdHash: hash(requestId), createdAt: FieldValue.serverTimestamp() });
      return { duplicate: true, message: "Attendance has already been recorded for this course today." };
    }
    if (!device.exists) tx.create(deviceRef, {
      matricNormalized: matric, createdAt: FieldValue.serverTimestamp()
    });
    if (!student.exists) tx.create(studentRef, {
      matricNormalized: matric, name, department, faculty,
      createdAt: FieldValue.serverTimestamp()
    });
    tx.create(recordRef, {
      name, matric, department, faculty, course, dayKey,
      sessionId: session.sessionId, latitude: lat, longitude: lon,
      createdAt: FieldValue.serverTimestamp(),
      time: new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "medium", timeZone: "Africa/Lagos" }).format(new Date())
    });
    tx.create(keyRef, { matric, course, dayKey, createdAt: FieldValue.serverTimestamp() });
    tx.create(requestRef, { requestIdHash: hash(requestId), recordId, createdAt: FieldValue.serverTimestamp() });
    return { duplicate: false, message: "Attendance submitted successfully." };
  });
  return { ok: true, ...outcome };
});

export const listLecturerAttendance = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  await requireOwner(uid);
  const requestedPageSize = Number(request.data?.pageSize ?? 50);
  const pageSize = Number.isInteger(requestedPageSize) && requestedPageSize >= 1
    ? Math.min(100, requestedPageSize) : 50;
  const cursor = request.data?.cursor;
  let q = workspaceRef(uid).collection("attendance").orderBy("createdAt", "desc").limit(pageSize + 1);
  if (cursor !== undefined && cursor !== null) {
    if (typeof cursor !== "string" || !cursor.trim() || cursor.length > 1500) {
      throw new HttpsError("invalid-argument", "Invalid attendance page cursor.");
    }
    const cursorDoc = await workspaceRef(uid).collection("attendance").doc(cursor).get();
    if (!cursorDoc.exists) throw new HttpsError("invalid-argument", "The attendance page cursor has expired. Refresh the records and try again.");
    q = q.startAfter(cursorDoc);
  }
  const page = await q.get();
  const hasMore = page.docs.length > pageSize;
  const docs = page.docs.slice(0, pageSize);
  return {
    records: docs.map(d => ({ id: d.id, ...d.data(), createdAt: d.data().createdAt?.toMillis?.() ?? null })),
    nextCursor: hasMore ? docs[docs.length - 1].id : null
  };
});

export const deleteLecturerAttendance = onCall({ enforceAppCheck: true }, async request => {
  const uid = requireLecturer(request);
  await requireOwner(uid);
  const id = cleanText(request.data?.attendanceId, "Attendance record", 200);
  const ref = workspaceRef(uid).collection("attendance").doc(id);
  await ref.delete();
  return { ok: true };
});
