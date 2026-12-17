<script lang="ts">
  import { Copied } from '#lib/ui/copied.svelte.js';
  import ArrowLeftIcon from 'phosphor-svelte/lib/ArrowLeftIcon';
  import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';

  import { truncateGraphemes } from '#lib/graphemes.js';
  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import LinkButton from '#lib/ui/primitives/LinkButton.svelte';
  import { scrollHint } from '#lib/ui/scroll-hint.js';

  import CodeViewControls from './CodeViewControls.svelte';
  import { splitCodeLines } from './code-lines.js';

  const MAX_HIGHLIGHT_CHARS = 100_000;
  const MAX_NUMBERED_LINES = 5000;
  const PREVIEW_LINES = 12;
  const PREVIEW_CHARS = 2000;

  interface Props {
    src: string;
    name: string;
    language: string | null;
    onDownload?: (event: MouseEvent) => void;
  }

  let { src, name, language, onDownload }: Props = $props();

  let text = $state<string | null>(null);
  let open = $state(false);
  let wrapped = $state(true);
  let lineNumbers = $derived(language !== null);
  const copied = new Copied();
  let html = $state<string | null>(null);
  let previewHtml = $state<string | null>(null);

  let preview = $derived(
    text === null
      ? ''
      : truncateGraphemes(text.split('\n', PREVIEW_LINES).join('\n'), PREVIEW_CHARS)
  );
  let truncated = $derived(text !== null && preview.length < text.length);
  let numberable = $derived.by(() => {
    if (!open || text === null) return false;
    const lines = text.split('\n', MAX_NUMBERED_LINES + 1).length;
    return lines > 1 && lines <= MAX_NUMBERED_LINES;
  });
  let numbered = $derived(numberable && lineNumbers);

  $effect(() => {
    let active = true;
    text = null;
    html = null;
    previewHtml = null;

    void fetch(src)
      .then((response) => response.text())
      .then((body) => {
        if (active) text = body;
      })
      .catch((error: unknown) => {
        console.debug('[sable media] the text attachment could not be read', error);
      });

    return () => {
      active = false;
    };
  });

  $effect(() => {
    const source = preview;
    if (source === '') return;

    let active = true;
    void highlight(source).then((painted) => {
      if (active) previewHtml = painted;
    });

    return () => {
      active = false;
    };
  });

  $effect(() => {
    const source = text;
    if (!open || source === null || source.length > MAX_HIGHLIGHT_CHARS) return;

    let active = true;
    void highlight(source).then((painted) => {
      if (active) html = painted;
    });

    return () => {
      active = false;
    };
  });

  async function highlight(source: string): Promise<string | null> {
    if (language === null) return null;
    const { highlightCode } = await import('#lib/ui/code-highlight.js');
    return highlightCode(source, language);
  }

  function paint(source: string, painted: string | null, numbered = false) {
    return (node: HTMLElement) => {
      if (painted === null) node.textContent = source;
      else node.innerHTML = painted;
      if (numbered) splitCodeLines(node);
      else node.classList.remove('code-lines');
    };
  }

  async function copy(): Promise<void> {
    if (text === null) return;
    await copied.copy(text);
  }
</script>

{#if text !== null}
  <button
    class="text-preview"
    type="button"
    aria-label={i18n.t('timeline.openFileNamed', { name })}
    onclick={() => {
      open = true;
    }}
  >
    <pre class="text-preview-body"><code {@attach paint(preview, previewHtml)}></code></pre>
    {#if truncated}
      <span class="text-preview-more">{i18n.t('timeline.openFileMore')}</span>
    {/if}
  </button>
{/if}

<DialogFrame bind:open variant="settings" label={name}>
  <div class="text-viewer">
    <header class="text-viewer-head">
      <IconButton
        label={i18n.t('timeline.closeFile')}
        size="small"
        variant="ghost"
        onclick={() => {
          open = false;
        }}
      >
        <ArrowLeftIcon class="mirror-rtl" />
      </IconButton>
      <span class="text-viewer-name">{name}</span>
      <CodeViewControls bind:wrapped bind:lineNumbers {numberable} />
      <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- an object URL for the media bytes, not a route -->
      <LinkButton href={src} download={name} size="small" onclick={onDownload}>
        <DownloadSimpleIcon aria-hidden="true" />
        {i18n.t('common.download')}
      </LinkButton>
      <Button variant="primary" size="small" onclick={copy}>
        {copied.value ? i18n.t('common.copied') : i18n.t('timeline.copyAll')}
      </Button>
    </header>
    <div
      class="text-viewer-scroll"
      data-wrapped={wrapped ? '' : undefined}
      data-line-numbers={numbered ? '' : undefined}
      {@attach scrollHint}
    >
      <pre class="text-viewer-body code-body"><code {@attach paint(text ?? '', html, numbered)}
        ></code></pre>
    </div>
  </div>
</DialogFrame>

<style>
  .text-preview {
    background: var(--surface-container);
    border: var(--border-width) solid var(--surface-container-line);
    border-radius: var(--radius);
    cursor: pointer;
    display: block;
    margin-top: var(--space-100);
    max-width: 100%;
    overflow: hidden;
    padding: 0;
    text-align: start;
    width: 100%;
  }

  .text-preview:hover {
    border-color: var(--primary-main);
  }

  .text-preview:focus-visible {
    outline: var(--focus-ring-width) solid var(--focus-ring);
    outline-offset: var(--focus-ring-offset);
  }

  .text-preview-body {
    line-height: var(--code-line-height);
    margin: 0;
    max-height: 12rem;
    overflow: auto hidden;
    padding: var(--space-200);
    white-space: pre;
  }

  .text-preview-body code {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-small);
    font-variant-ligatures: none;
  }

  .text-preview-more {
    color: var(--surface-var-on-container);
    display: block;
    font-size: var(--font-size-small);
    padding: 0 var(--space-200) var(--space-100);
  }

  .text-viewer {
    display: flex;
    flex-direction: column;
    height: 100%;
  }

  .text-viewer-head {
    align-items: center;
    border-bottom: var(--border-width) solid var(--surface-container-line);
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: var(--space-200);
    padding: var(--space-200);
  }

  .text-viewer-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .text-viewer-scroll {
    background: var(--surface-container);
    color: var(--surface-on-container);
    flex: 1;
    min-height: 0;
    overflow: auto;
  }

  .text-viewer-body {
    line-height: var(--code-line-height);
    margin: 0;
    padding: var(--space-500);
  }

  .text-viewer-body code {
    font-family: var(--font-family-mono);
    font-size: var(--font-size-small);
    font-variant-ligatures: none;
  }

  :root[data-code-ligatures='on'] .text-preview-body code {
    font-variant-ligatures: normal;
  }

  :root[data-code-ligatures='on'] .text-viewer-body code {
    font-variant-ligatures: normal;
  }
</style>
