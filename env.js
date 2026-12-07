// Deployment environment, loaded before the game by index.html.
// gh-pages version of public/env.js: the game lives under /MobRise/, no debug overlays.
// The version is updated by scripts/gh-pages.sh at each deploy.
window.MOBRISE_ENV = { base: "/MobRise/", version: "1.3 (abb0f10, 2026-12-07)", debug: false };
console.log("MobRise " + window.MOBRISE_ENV.version);
