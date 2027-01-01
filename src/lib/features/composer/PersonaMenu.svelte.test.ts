// @vitest-environment happy-dom

import { fireEvent, screen } from '@testing-library/svelte';
import { renderWithTooltips } from '#lib/test-support/render-with-tooltips.js';
import { expect, test, vi } from 'vitest';

import type { PersonaView } from '#src/generated/protocol';

vi.mock('#lib/i18n.js', () => import('#lib/test-support/i18n.js'));

import PersonaMenu from './PersonaMenu.svelte';
import { testPersona } from '#lib/personas/persona.ts';

function persona(id: string, color: string | null): PersonaView {
  return {
    ...testPersona,
    id,
    display_name: id,
    color_on_light: color,
    color_on_dark: color,
  };
}

function press(target: Element, type: 'keydown' | 'keyup', keyCode: number): void {
  const event = new KeyboardEvent(type, { key: 'Enter', bubbles: true, cancelable: true });
  Object.defineProperty(event, 'keyCode', { value: keyCode });
  target.dispatchEvent(event);
}

test('Enter picks the first match, but not the Enter that commits an IME composition', async () => {
  const onChoose = vi.fn();
  renderWithTooltips(PersonaMenu, {
    personas: [persona('Tinted', null)],
    selected: null,
    scope: 'account',
    onScope: vi.fn(),
    onChoose,
  });
  const search = screen.getByRole('searchbox');
  await fireEvent.input(search, { target: { value: 'tin' } });

  press(search, 'keydown', 229);
  press(search, 'keyup', 13);
  expect(onChoose).not.toHaveBeenCalled();

  press(search, 'keydown', 13);
  press(search, 'keyup', 13);
  expect(onChoose).toHaveBeenCalledOnce();
});

test('the scope button cycles through the space only when the room is in one', async () => {
  const onScope = vi.fn();
  const props = {
    personas: [],
    selected: null,
    scope: 'room' as const,
    scopeChoice: true,
    onScope,
    onChoose: vi.fn(),
  };
  const { unmount } = renderWithTooltips(PersonaMenu, props);
  await fireEvent.click(screen.getByRole('button', { name: 'personas.rememberedRoom' }));
  expect(onScope).toHaveBeenLastCalledWith('account');
  unmount();

  renderWithTooltips(PersonaMenu, { ...props, hasSpace: true });
  await fireEvent.click(screen.getByRole('button', { name: 'personas.rememberedRoom' }));
  expect(onScope).toHaveBeenLastCalledWith('space');
});
