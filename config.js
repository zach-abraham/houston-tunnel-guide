// Settings you can change without touching the app code.
window.TUNNEL_CONFIG = {
  appName: "Tunnel Guide",
  city: "Downtown Houston",
  timeZone: "America/Chicago",

  // Most tunnel segments are open weekdays only. Downtown Houston+ says they close by 6 PM;
  // individual buildings can differ. Days: 0 = Sunday ... 6 = Saturday.
  hours: { days: [1, 2, 3, 4, 5], open: "06:00", close: "18:00" },

  // Where "Report a problem" sends reports. Leave empty to keep reports on this device
  // (you can export them from the menu).
  reportEmail: "",

  // Walking speed used for time estimates, meters per minute (~3 mph).
  walkMetersPerMinute: 80,

  // A small penalty so routes avoid stairs when a flat path is about as short.
  stairsPenaltyMeters: 15,

  // Cloudflare Web Analytics token (Cloudflare dashboard → Analytics & Logs → Web Analytics → the
  // site's JS snippet). Empty = no analytics. It counts visits without cookies or personal data.
  // Not a secret: it ships inside the page. Bump VERSION in sw.js after changing it.
  analyticsToken: "593c044eb38f48f8b6e9bc623ea027ef",
  // Count visits on the live site only, not tests, local copies or forks.
  analyticsHost: "houston-tunnel-guide.htxautomations.workers.dev",

  // Sign-in and shared reports (supabase/README.md has the setup steps). Empty = off.
  // The anon (publishable) key is meant to be public: the rules in supabase/schema.sql decide what it
  // can do. Never put the service_role or secret key here.
  supabaseUrl: "https://wjccymafcjybfltrvnqo.supabase.co",
  supabaseAnonKey: "sb_publishable_WB-khZVTtBrL4QSw-mlqvg_Qm6lPxt1",
};
