import type { ProfileView } from '#src/generated/protocol';

export const wideBannerProfile: ProfileView = {
  user_id: '@me:example.org',
  display_name: 'Me',
  avatar_url: 'mxc://example.test/wide-avatar',
  real_name: 'Me',
  real_avatar_url: null,
  bio: null,
  hero_color: null,
  hero_brightness: null,
  banner_url: 'mxc://example.test/wide-banner',
  status: null,
  pronouns: [],
  timezone: null,
  name_color_light: null,
  name_color_dark: null,
  animal: null,
  extra: [],
  supporter_awards: null,
  legacy_fields: [],
};

export async function widePng(): Promise<Uint8Array<ArrayBuffer>> {
  const canvas = new OffscreenCanvas(2400, 200);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas context');
  context.fillStyle = '#336699';
  context.fillRect(0, 0, 2400, 200);
  const blob = await canvas.convertToBlob({ type: 'image/png' });
  return new Uint8Array(await blob.arrayBuffer());
}
