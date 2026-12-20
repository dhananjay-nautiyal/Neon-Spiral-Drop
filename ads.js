/* AdMob bridge: active only inside the Android (Capacitor) app; a safe no-op on the web. */
window.NSDAds = {
  lastShown: 0,
  async interstitial() {
    try {
      var now = Date.now();
      if (now - this.lastShown < 60000) return; // at most one interstitial per minute
      this.lastShown = now;
      var p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AdMob;
      if (p && p.showInterstitial) await p.showInterstitial();
    } catch (e) { /* ads must never break the game */ }
  },
  async banner(show) {
    try {
      var p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.AdMob;
      if (!p) return;
      if (show && p.showBanner) await p.showBanner();
      if (!show && p.hideBanner) await p.hideBanner();
    } catch (e) { /* ignore */ }
  },
};
