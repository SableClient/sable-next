<script lang="ts">
  import { pickFiles } from '#lib/platform/files.js';

  interface Props {
    accept: string;
    onFiles: (files: File[]) => unknown;
  }

  let { accept, onFiles }: Props = $props();

  let input = $state<HTMLInputElement>();

  export async function pick(): Promise<void> {
    // The native picker takes any type: a narrower one opens the Android gallery.
    const picked = await pickFiles('*/*');
    if (picked === null) input?.click();
    else await onFiles(picked);
  }
</script>

<input
  bind:this={input}
  class="screen-reader-only"
  type="file"
  {accept}
  tabindex="-1"
  aria-hidden="true"
  onchange={(event) => {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    void onFiles(files);
  }}
/>
