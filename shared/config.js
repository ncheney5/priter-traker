// Paste your Firebase config between the braces (README, step 2).
// While apiKey is empty the app runs in demo mode: everything works,
// but the data stays on the one phone.
window.FIREBASE_CONFIG = {
  apiKey: "",
  authDomain: "",
  projectId: "",
  storageBucket: "",
  messagingSenderId: "",
  appId: ""
};

// The two sign-ins you create in Firebase. These are labels, not real inboxes.
// If you change them, change them in firestore.rules too.
window.ACCOUNTS = {
  team: "team@example.com",
  admin: "admin@example.com"
};
