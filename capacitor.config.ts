import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.cipher.messenger',
  appName: 'Cipher',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // In production point this at your deployed Cipher server instead of localhost.
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
  },
};

export default config;
