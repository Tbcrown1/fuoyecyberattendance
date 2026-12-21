import { initializeApp } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js";
import { getFirestore, doc, collection, query, orderBy, onSnapshot } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-functions.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "https://www.gstatic.com/firebasejs/10.7.1/firebase-app-check.js";

const firebaseConfig = {
  apiKey: "AIzaSyBfyD_mlBn4mCRB4nJr-XK0r0WWdNS-fok",
  authDomain: "fuoyecyberattendance.firebaseapp.com",
  projectId: "fuoyecyberattendance",
  storageBucket: "fuoyecyberattendance.firebasestorage.app",
  messagingSenderId: "976351486622",
  appId: "1:976351486622:web:2f24b452631083bc01d18f"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);
const functions = getFunctions(app, "europe-west1");

// Set this after registering the web app with Firebase App Check.
// The site key is public; never put an App Check secret key here.
const RECAPTCHA_ENTERPRISE_SITE_KEY = "6LcBH50tAAAAAEnQmHj08sI6L2Tro71GiP6_JGcp";

if (!RECAPTCHA_ENTERPRISE_SITE_KEY.startsWith("REPLACE_")) {
  initializeAppCheck(app, {
    provider: new ReCaptchaEnterpriseProvider(RECAPTCHA_ENTERPRISE_SITE_KEY),
    isTokenAutoRefreshEnabled: true
  });
}

export {
  app, db, auth, functions,
  doc, collection, query, orderBy, onSnapshot,
  signInWithEmailAndPassword, createUserWithEmailAndPassword, signOut, httpsCallable
};
