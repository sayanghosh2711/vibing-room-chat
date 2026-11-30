// ─────────────────────────────────────────────────────────────
//  App settings. See SETUP.md for where each value comes from.
// ─────────────────────────────────────────────────────────────
window.APP_SETTINGS = {
  // Where your server functions run (must match firebase/functions/index.js)
  functionsRegion: "asia-southeast1",

  // Everything is FREE right now. Plus is built in but switched off.
  // To start charging, set a feature to true (it then needs Plus) and follow "Charging later" in SETUP.md.
  plusGates: {
    video: false,           // true = video calls need Plus
    screenShare: false,     // true = screen sharing needs Plus
    longVoiceNotes: false   // true = free voice notes stop at 30 seconds, Plus gets 3 minutes
  },

  // Gift vouchers inside a room. Off for now; set to true after SETUP.md Parts 6–7.
  gifts: false,

  // Ask everyone for a photo of themselves. Off: a name is enough.
  requirePhoto: false,

  // Prices shown on the Plus screen (only used once something above is switched on). Must match your Razorpay plans.
  webPrices: {
    monthly: "₹[PRICE] / month",
    yearly: "₹[PRICE] / year",
    yearlyNote: "Billed yearly"
  },

  // Optional: App Check reCAPTCHA v3 site key (blocks bots and copies of your site from using your database)
  appCheckSiteKey: ""
};
