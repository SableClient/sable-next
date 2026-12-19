declare global {
  namespace App {
    interface Error {
      message: string;
      stack?: string;
      eventId?: string;
    }

    interface PageState {
      /** Settings opened as a shallow route over the page it was opened from. */
      settings?: { section: string; focus?: string };
      /** Open overlay levels, one history entry each, so back closes the top one. */
      overlay?: number;
      /** Phone room-list drawer state, kept in history for native back gestures. */
      mobileDrawer?: 'open' | 'closed';
      /** Back returns to the room list. */
      mobileDrawerBack?: boolean;
      /** Phone tab opened over another page, which the messages tab and Back return to. */
      tabBack?: boolean;
      /** Search opened from a room on a phone, which Back returns to. */
      roomBack?: boolean;
      /** Event a notification tap lands the live timeline on, once. */
      notified?: string;
      /** Opened from the cached room list on startup, so a membership change in the first sync leaves it. */
      restoredRoom?: boolean;
    }
  }

  const __SABLE_STABLE__: boolean;

  interface Window {
    /** Injected by the Electron preload. Set to false if updates are handled by a package manager. */
    __SABLE_AUTO_UPDATE__?: boolean;
  }

  interface ImportMetaEnv {
    /** Absent in self-hosted builds, which disables Sentry entirely. */
    readonly VITE_SENTRY_DSN?: string;
    readonly VITE_SENTRY_ENVIRONMENT?: string;
    readonly VITE_APP_VERSION?: string;
    readonly VITE_SABLE_SERVER_URL?: string;
    readonly VITE_SABLE_SERVER_VERSION?: string;
  }
}

export {};
