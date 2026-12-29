// @vitest-environment happy-dom

import { render } from '@testing-library/svelte';

import { afterEach, expect, test, vi } from 'vitest';

import type { TimelineItemView } from '#src/generated/protocol';

vi.mock('#lib/core/context.js');

import { core } from '#lib/core/__mocks__/context.js';

import EventTargetPreview from './EventTargetPreview.svelte';
import { TimelineEventIndex } from '../timeline/timeline-event-index';

afterEach(() => {
  core.profile.mockReturnValue(null);
});

test('a target sent with a per-message profile shows the profile name', () => {
  const target = {
    id: 'pinned',
    event_id: '$pinned:example.org',
    sender: '@bob:example.org',
    sender_name: 'Bob',
    timestamp: 0,
    content: { kind: 'message', body: 'Pinned', html: null, msgtype: 'text' },
    per_message_profile: { id: 'p', display_name: 'Silver', avatar_url: null, pronouns: [] },
  } as unknown as TimelineItemView;
  const { container } = render(EventTargetPreview, {
    props: { eventId: '$pinned:example.org', events: new TimelineEventIndex([target], []) },
  });

  expect(container.querySelector('.target-preview .target-name')?.textContent).toContain('Silver');
});
