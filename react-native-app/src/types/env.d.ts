declare module 'react-native-config' {
  export interface NativeConfig {
    /** Backend base URL, e.g. https://api.example.com. Required, no trailing slash. */
    API_BASE_URL?: string;
    SENTRY_DSN?: string;
    /** In-app updater release-check URL (https). Optional; blank disables it. */
    APP_UPDATE_URL?: string;
    APP_ENV?: 'development' | 'staging' | 'production';
    /**
     * File Management's default shared Google Drive. Native-only: read by
     * DriveCredentialStore from string resources, never in JS (see env.ts).
     */
    GOOGLE_DRIVE_CLIENT_ID?: string;
    GOOGLE_DRIVE_CLIENT_SECRET?: string;
    GOOGLE_DRIVE_REFRESH_TOKEN?: string;
    GOOGLE_DRIVE_FOLDER_ID?: string;
    /** Password for the hidden tab-access panel (drawer logo tapped 5 times). */
    FEATURE_ACCESS_PASSWORD?: string;
    /** Share Live Camera's default streaming server (https://…). */
    LIVE_CAMERA_SERVER?: string;
  }
  const Config: NativeConfig;
  export default Config;
}
