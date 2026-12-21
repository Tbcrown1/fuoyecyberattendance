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
  const result = String(value ?? "").trim().replace(/\\s+/g, " ");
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
    const existing = await transaction.get(workspaceRef);
    if (existing.exists) {
      if (existing.data()?.ownerUid !== uid) {
        throw new HttpsError("permission-denied", "This workspace is not owned by your account.");
      }
      return false;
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
