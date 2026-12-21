export interface DesktopNotificationRequest {
  title: string;
  body: string;
  icon: Uint8Array | null;
  sound: boolean;
}

export interface ShownDesktopNotification {
  id: number;
  playsSound: boolean;
}

export interface DesktopNotificationEvent {
  id: number;
  event: 'clicked' | 'closed';
}
