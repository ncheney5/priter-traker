// Paste your Firebase config between the braces (README, step 2).
// While apiKey is empty the app runs in demo mode: everything works,
// but the data stays on the one phone.
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyBN9iLAvfO5xvAp0FBjrs6fqwNXZN6UcOA",
  authDomain: "printer-tracker-3b04e.firebaseapp.com",
  projectId: "printer-tracker-3b04e",
  storageBucket: "printer-tracker-3b04e.firebasestorage.app",
  messagingSenderId: "600346707908",
  appId: "1:600346707908:web:e1cd122e473a505c9a4691"
};

// The two sign-ins you create in Firebase. These are labels, not real inboxes.
// If you change them, change them in firestore.rules too.
window.ACCOUNTS = {
  team: "team@example.com",
  admin: "admin@example.com"
};
