// In-memory stand-ins for the parts of firebase-admin and firebase-functions the backend uses.
// Fast and offline; they do not replace the Firestore emulator (see test:rules).
export const store = new Map();

export class HttpsError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}
export const onCall = (options, handler) => handler ?? options;
export const onSchedule = (options, handler) => handler;
export const setGlobalOptions = () => {};
export const initializeApp = () => {};

export class Timestamp {
  constructor(millis) { this.millis = millis; }
  static now() { return new Timestamp(Date.now()); }
  static fromMillis(millis) { return new Timestamp(millis); }
  toMillis() { return this.millis; }
}
export const FieldValue = { serverTimestamp: () => Timestamp.now() };
export const FieldPath = { documentId: () => "__name__" };

let counter = 0;
const snapshot = path => ({
  id: path.split("/").pop(), ref: ref(path), exists: store.has(path), data: () => store.get(path)
});
const ref = path => ({ path, get: async () => snapshot(path) });

const matches = (data, [field, op, value]) =>
  op === "<" ? data[field]?.toMillis() < value.toMillis() : data[field] === value;

function query(collection, filters = [], limit = Infinity, after = null) {
  return {
    where: (field, op, value) => query(collection, [...filters, [field, op, value]], limit, after),
    orderBy() { return this; },
    limit: n => query(collection, filters, n, after),
    startAfter: cursor => query(collection, filters, limit, cursor.id),
    get: async () => {
      const docs = [...store.keys()]
        .filter(key => key.startsWith(`${collection}/`)).sort()
        .filter(key => filters.every(f => matches(store.get(key), f)) && (!after || key.split("/").pop() > after))
        .slice(0, limit).map(snapshot);
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
    add: async data => { store.set(`${collection}/auto${++counter}`, data); }
  };
}

const transaction = {
  get: target => target.get(),
  set: (target, data, options) => store.set(target.path, options?.merge ? { ...store.get(target.path), ...data } : data),
  create: (target, data) => {
    if (store.has(target.path)) throw new Error(`Already exists: ${target.path}`);
    store.set(target.path, data);
  },
  delete: target => store.delete(target.path)
};

export const getFirestore = () => ({
  doc: ref,
  collection: name => ({ ...query(name), doc: () => ref(`${name}/auto${++counter}`) }),
  runTransaction: run => run(transaction),
  batch: () => ({ delete: target => store.delete(target.path), commit: async () => {} })
});
