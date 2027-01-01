import type { CapacitorConfig } from '@capacitor/cli';

/**
 * The Android app loads the live HTTPS site, so web updates reach every user
 * without a new APK, and login cookies/CORS behave exactly like the browser.
 */
const config: CapacitorConfig = {
  appId: 'com.nexachat.app',
  appName: 'NexaChat',
  webDir: 'dist',
  server: {
    url: 'https://nexa-chat-beige.vercel.app',
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: ['nexa-chat-beige.vercel.app', 'nexachat-lgfm.onrender.com']
  },
  android: {
    allowMixedContent: false,
    zoomEnabled: false
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'css',
      style: 'DARK',
      hidden: false
    }
  }
};

export default config;
