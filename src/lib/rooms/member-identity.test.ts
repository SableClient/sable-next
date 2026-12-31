import { expect, test } from 'vitest';

import type { MemberView } from '#src/generated/protocol';
import { memberIdentity } from './member-identity.js';

const members = [
  { user_id: '@kris:example.org', display_name: 'Kris', avatar_url: 'mxc://a' },
  { user_id: '@bob:example.org', display_name: null, avatar_url: null },
] as unknown as MemberView[];

test('memberIdentity projects the id, name and avatar with the same fallbacks', () => {
  expect(memberIdentity(members, '@kris:example.org')).toEqual({
    userId: '@kris:example.org',
    name: 'Kris',
    avatar: 'mxc://a',
  });
  expect(memberIdentity(members, '@nobody:example.org')).toEqual({
    userId: '@nobody:example.org',
    name: '@nobody:example.org',
    avatar: null,
  });
});
