/*
 * Optional, user-supplied download mirror configuration.
 *
 * Leave mirrorBaseUrl empty unless the project owner has verified an HTTPS
 * object-storage or mirror endpoint. The Pages site never invents or silently
 * switches to a mirror; a configured mirror is shown as an explicit option.
 */
window.NEXUS_DOWNLOAD_CONFIG = Object.freeze({
  mirrorBaseUrl: ""
});
