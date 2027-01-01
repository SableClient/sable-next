import { redirect } from '@sveltejs/kit';

import { privacyUrl } from '#lib/deployment/links.js';

import type { PageLoad } from './$types';

export const load: PageLoad = async ({ parent }) => {
  await parent();
  redirect(307, privacyUrl(), { external: true });
};
