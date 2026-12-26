// One-off: give pre-multi-lecturer attendance records to one lecturer account.
// Usage (from functions/, with admin credentials): node scripts/assign-legacy-records.mjs <LECTURER_UID>
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const uid = process.argv[2];
if (!uid) throw new Error("Pass the lecturer UID (Firebase Console > Authentication).");

initializeApp({ projectId: "fuoyecyberattendance" });
const db = getFirestore();

const snapshot = await db.collection("attendance").get();
const legacy = snapshot.docs.filter(record => !record.data().lecturerId);
for (let i = 0; i < legacy.length; i += 450) {
  const batch = db.batch();
  for (const record of legacy.slice(i, i + 450)) batch.update(record.ref, { lecturerId: uid });
  await batch.commit();
}
console.log(`Assigned ${legacy.length} record(s) to ${uid}.`);
