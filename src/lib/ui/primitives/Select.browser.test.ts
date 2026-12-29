import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';

import Select from './Select.svelte';

const items = [
  { value: 'system', label: 'System default' },
  { value: 'speakers', label: 'USB Audio Speakers' },
  {
    value: 'hdmi',
    label: 'GB202 High Definition Audio Controller Digital Stereo (HDMI)',
  },
  { value: 'headset', label: 'CORSair VIRTUOSO XT Wireless Gaming Headset' },
  { value: 'receiver', label: 'Receiver Analog USB Audio S/PDIF Stereo Output' },
];

test('shows the label of an item whose value is empty', async () => {
  await page.viewport(1280, 800);
  await render(Select, {
    items: [{ value: '', label: 'Server default' }, ...items],
    value: '',
    'aria-label': 'Version',
  });

  await expect.element(page.getByLabelText('Version')).toHaveTextContent('Server default');
});
