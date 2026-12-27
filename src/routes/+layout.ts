import { loadDeployment } from '#lib/deployment/deployment.js';

export const prerender = true;
export const ssr = false;

export async function load(): Promise<void> {
  await loadDeployment();
}
