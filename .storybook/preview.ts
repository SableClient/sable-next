import { withThemeByClassName } from '@storybook/addon-themes';
import type { Decorator, Preview, SvelteRenderer } from '@storybook/sveltekit';

import '../src/styles.css';

import CoreClientProvider from './CoreClientProvider.svelte';
import type { RpcOverrides } from './mock-rpc';

const provideCoreClient: Decorator = (story, context) => ({
  Component: CoreClientProvider,
  props: { children: story, rpc: context.parameters.rpc as RpcOverrides | undefined },
});

const withDirection: Decorator = (story, context) => {
  document.documentElement.dir = context.globals.direction as string;
  return story();
};

const preview: Preview = {
  globalTypes: {
    direction: {
      description: 'Text direction',
      toolbar: {
        title: 'Direction',
        icon: 'transfer',
        items: [
          { value: 'ltr', title: 'Left to right' },
          { value: 'rtl', title: 'Right to left' },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: { direction: 'ltr' },
  decorators: [
    withDirection,
    withThemeByClassName<SvelteRenderer>({
      themes: { light: 'light', dark: 'dark' },
      defaultTheme: 'light',
    }),
    provideCoreClient,
  ],
  parameters: {
    backgrounds: { disable: true },
    controls: { expanded: true, sort: 'requiredFirst' },
    a11y: { test: 'error' },
  },
};

export default preview;
