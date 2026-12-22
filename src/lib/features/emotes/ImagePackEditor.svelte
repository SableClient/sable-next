<script lang="ts">
  import ArrowCounterClockwiseIcon from 'phosphor-svelte/lib/ArrowCounterClockwiseIcon';
  import DownloadSimpleIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
  import PencilSimpleIcon from 'phosphor-svelte/lib/PencilSimpleIcon';
  import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
  import UploadSimpleIcon from 'phosphor-svelte/lib/UploadSimpleIcon';

  import type { ImagePackView, ImageUsageView } from '#src/generated/protocol';

  import { useCoreClient } from '#lib/core/context.js';
  import { i18n } from '#lib/i18n.js';
  import { pickFiles } from '#lib/platform/files.js';
  import { confirmSaved } from '#lib/ui/download.js';
  import { nativeFilePicker } from '#lib/platform/native-file-picker.js';
  import MediaImage from '#lib/ui/MediaImage.svelte';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import DialogActions from '#lib/ui/primitives/DialogActions.svelte';
  import DialogFrame from '#lib/ui/primitives/DialogFrame.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import SearchField from '#lib/ui/primitives/SearchField.svelte';
  import SettingsRow from '#lib/ui/primitives/SettingsRow.svelte';
  import SettingsSection from '#lib/ui/primitives/SettingsSection.svelte';
  import Switcher from '#lib/ui/primitives/Switcher.svelte';
  import Switch from '#lib/ui/primitives/Switch.svelte';
  import TextArea from '#lib/ui/primitives/TextArea.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';
  import { isComposingKey } from '#lib/ui/shortcuts/binding.js';
  import { holdUnsaved } from '#lib/ui/unsaved-guard.js';
  import { VirtualWindow } from '#lib/ui/virtual-window.svelte.js';
  import { uprightImageBytes } from '#lib/ui/upright-jpeg.js';

  import {
    ALL_USAGES,
    emptyDraft,
    invalidShortcode,
    matchingImages,
    normalizeShortcode,
    packDraft,
    shortcodeWithoutExtension,
    setImageUsage,
    togglePackUsage,
    uniqueShortcode,
    type PackDraft,
    type PackImageDraft,
  } from './pack-content.js';
  import { exportPacks, importArchive } from './pack-transfer.js';
  import { readImageInfo } from './read-image-info.js';

  import '#lib/ui/primitives/settings-row.css';

  const ESTIMATED_ROW_HEIGHT = 56;
  const OVERSCAN_ROWS = 8;

  interface PendingImage {
    file: File;
    preview: string;
    shortcode: string;
    url: string | null;
  }

  interface Props {
    pack: ImagePackView | null;
    canEdit: boolean;
    onApply?: (draft: PackDraft) => Promise<void>;
  }

  let { pack, canEdit, onApply }: Props = $props();
  const core = useCoreClient();

  let saved = $derived(pack ? packDraft(pack) : emptyDraft());
  let draft = $state<PackDraft | null>(null);
  let current = $derived(draft ?? saved);
  let busy = $state(false);
  let avatarUploading = $state(false);
  let failed = $state(false);
  let renaming = $state<string | null>(null);
  let focused = $state<string | null>(null);
  let renameDraft = $state('');
  let bodyDraft = $state('');
  let pending = $state<PendingImage[]>([]);
  let focusPending = $state<string | null>(null);
  let imageInput = $state<HTMLInputElement | null>(null);
  let avatarInput = $state<HTMLInputElement | null>(null);
  let archiveInput = $state<HTMLInputElement | null>(null);
  let transferFailed = $state<'export' | 'import' | null>(null);

  let dirty = $derived(draft !== null || pending.length > 0);
  let rejected = $derived(
    dirty ? invalidShortcode([...current.images, ...pending], saved.images) : null
  );
  let leaving = $state.raw<{ proceed: () => void; stay?: () => void } | null>(null);

  let query = $state('');
  let shownImages = $derived(matchingImages(current.images, query));

  const imageWindow = new VirtualWindow(() => ({
    count: shownImages.length,
    key: (index) => shownImages[index].shortcode,
    estimate: ESTIMATED_ROW_HEIGHT,
    overscan: OVERSCAN_ROWS,
    keep: shownImages.findIndex((image) => image.shortcode === (renaming ?? focused)),
  }));

  // The editor is hosted in several scroll areas, so the list finds the one around it.
  function scrollAncestor(list: HTMLElement) {
    let parent = list.parentElement;
    while (parent && !/auto|scroll/.test(getComputedStyle(parent).overflowY)) {
      parent = parent.parentElement;
    }
    return parent ? imageWindow.scroller(parent) : undefined;
  }

  holdUnsaved({
    dirty: () => canEdit && dirty && leaving === null,
    ask: (proceed, stay) => {
      leaving = { proceed, stay };
    },
  });

  function edit(next: PackDraft): void {
    draft = next;
    failed = false;
    transferFailed = null;
  }

  function taken(): string[] {
    return [...current.images, ...pending].map((image) => image.shortcode);
  }

  function toggleUsage(usage: ImageUsageView, on: boolean): void {
    const next = togglePackUsage(current, usage, on);
    if (next !== null) edit(next);
  }

  function imageUsageChoice(image: PackImageDraft): string {
    return image.usage.length === 1 ? image.usage[0] : 'both';
  }

  function chooseImageUsage(image: PackImageDraft, choice: string): void {
    edit(
      setImageUsage(
        current,
        image.shortcode,
        choice === 'both' ? ALL_USAGES : [choice as ImageUsageView]
      )
    );
  }

  function removeImage(target: PackImageDraft): void {
    edit({
      ...current,
      images: current.images.filter((image) => image.shortcode !== target.shortcode),
    });
  }

  function commitRename(target: PackImageDraft): void {
    const wanted =
      renameDraft === target.shortcode ? target.shortcode : normalizeShortcode(renameDraft);
    const body = bodyDraft.trim() === '' ? null : bodyDraft.trim();
    renaming = null;
    const next =
      wanted === '' || wanted === target.shortcode
        ? target.shortcode
        : uniqueShortcode(wanted, taken());
    if (next === target.shortcode && body === target.body) return;

    edit({
      ...current,
      images: current.images.map((image) =>
        image.shortcode === target.shortcode ? { ...image, shortcode: next, body } : image
      ),
    });
  }

  function leaveFields(event: FocusEvent & { currentTarget: HTMLElement }, image: PackImageDraft) {
    const next = event.relatedTarget;
    if (next instanceof Node && event.currentTarget.contains(next)) return;
    commitRename(image);
  }

  function addImages(event: Event & { currentTarget: HTMLInputElement }): void {
    const files = [...(event.currentTarget.files ?? [])];
    event.currentTarget.value = '';
    if (files.length === 0 || busy) return;

    const added: PendingImage[] = [];
    for (const file of files) {
      added.push({
        file,
        preview: URL.createObjectURL(file),
        shortcode: uniqueShortcode(normalizeShortcode(shortcodeWithoutExtension(file.name)), [
          ...taken(),
          ...added.map((entry) => entry.shortcode),
        ]),
        url: null,
      });
    }
    pending = [...pending, ...added];
    focusPending = added[0].preview;
    failed = false;
    transferFailed = null;
  }

  function dropPending(entries: PendingImage[]): void {
    for (const entry of entries) URL.revokeObjectURL(entry.preview);
    pending = pending.filter((entry) => !entries.includes(entry));
  }

  function focusWhenAdded(preview: string) {
    return (node: HTMLInputElement) => {
      if (focusPending !== preview) return;
      focusPending = null;
      node.select();
    };
  }

  $effect(() => () => {
    for (const entry of pending) URL.revokeObjectURL(entry.preview);
  });

  async function uploadPending(): Promise<PackImageDraft[]> {
    // pack usage so the per-image usage key is omitted on the wire
    const packUsage = current.usage;
    const uploaded: PackImageDraft[] = [];
    for (const entry of pending) {
      entry.url ??= await core.media.uploadMedia(
        entry.file.type || 'image/*',
        new Uint8Array(await entry.file.arrayBuffer())
      );
      uploaded.push({
        shortcode: entry.shortcode,
        url: entry.url,
        body: null,
        usage: packUsage,
        info: await readImageInfo(entry.file),
      });
    }
    return uploaded;
  }

  async function setAvatar(event: Event & { currentTarget: HTMLInputElement }): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file || busy) return;

    busy = true;
    avatarUploading = true;
    failed = false;
    try {
      const { mime, bytes } = await uprightImageBytes(file);
      const avatarUrl = await core.media.uploadMedia(mime, bytes);
      await onApply?.({ ...$state.snapshot(saved), avatar_url: avatarUrl });
      if (draft !== null) draft = { ...draft, avatar_url: avatarUrl };
    } catch (error) {
      console.warn('[sable emotes] the pack avatar could not be saved', error);
      failed = true;
    } finally {
      avatarUploading = false;
      busy = false;
    }
  }

  async function exportPack(): Promise<void> {
    if (busy) return;

    busy = true;
    transferFailed = null;
    try {
      const outcome = await exportPacks(core, [$state.snapshot(current)]);
      if (outcome === 'failed') transferFailed = 'export';
      if (outcome === 'saved') confirmSaved();
    } catch (error) {
      console.warn('[sable emotes] the pack could not be exported', error);
      transferFailed = 'export';
    } finally {
      busy = false;
    }
  }

  async function importArchives(files: File[]): Promise<void> {
    if (files.length === 0 || busy) return;

    busy = true;
    transferFailed = null;
    try {
      const imported = (
        await Promise.all(
          files.map(async (file) => importArchive(core, new Uint8Array(await file.arrayBuffer())))
        )
      ).flat();

      const added: PackImageDraft[] = [];
      for (const image of imported.flatMap((pack) => pack.images)) {
        added.push({
          ...image,
          shortcode: uniqueShortcode(image.shortcode, [
            ...taken(),
            ...added.map((entry) => entry.shortcode),
          ]),
        });
      }

      const [first] = imported;
      edit({
        ...current,
        name: current.name === '' ? (first?.name ?? '') : current.name,
        avatar_url: current.avatar_url ?? first?.avatar_url ?? null,
        attribution: current.attribution === '' ? (first?.attribution ?? '') : current.attribution,
        images: [...current.images, ...added],
      });
    } catch (error) {
      console.warn('[sable emotes] the pack file could not be read', error);
      transferFailed = 'import';
    } finally {
      busy = false;
    }
  }

  async function chooseArchive(): Promise<void> {
    if (busy) return;

    const picked = await pickFiles('*/*');
    if (picked === null) archiveInput?.click();
    else await importArchives(picked);
  }

  async function apply(): Promise<boolean> {
    if (!dirty || busy) return false;

    busy = true;
    failed = false;
    try {
      const uploaded = await uploadPending();
      const next = $state.snapshot(current);
      await onApply?.({ ...next, images: [...next.images, ...uploaded] });
      draft = null;
      dropPending(pending);
      return true;
    } catch (error) {
      console.warn('[sable emotes] the pack could not be saved', error);
      failed = true;
      return false;
    } finally {
      busy = false;
    }
  }

  function stay(): void {
    const asked = leaving;
    leaving = null;
    asked?.stay?.();
  }

  function discardAndLeave(): void {
    const asked = leaving;
    leaving = null;
    draft = null;
    dropPending(pending);
    asked?.proceed();
  }

  async function saveAndLeave(): Promise<void> {
    const asked = leaving;
    if (!(await apply())) return;
    leaving = null;
    asked?.proceed();
  }
</script>

<div class="pack-editor">
  {#if transferFailed !== null}
    <Alert variant="critical" role="alert">
      {transferFailed === 'export' ? i18n.t('emotes.exportFailed') : i18n.t('emotes.importFailed')}
    </Alert>
  {/if}

  <SettingsSection
    headingId="pack-meta"
    title={i18n.t('emotes.packDetails')}
    description={i18n.t('emotes.packDetailsHint')}
  >
    <div class="settings-form">
      <div class="meta">
        <MediaImage
          class="pack-avatar"
          source={current.avatar_url ?? pack?.avatar_url ?? current.images[0]?.url ?? ''}
          alt=""
          width={56}
          height={56}
          original
        />
        {#if canEdit}
          <Button
            size="small"
            disabled={busy}
            loading={avatarUploading}
            onclick={() => avatarInput?.click()}
          >
            {i18n.t('common.changePicture')}
          </Button>
          <input
            bind:this={avatarInput}
            {@attach nativeFilePicker}
            class="file-input"
            type="file"
            accept="image/*"
            tabindex="-1"
            aria-hidden="true"
            onchange={(event) => {
              void setAvatar(event);
            }}
          />
        {/if}
      </div>

      <FormField fieldId="pack-name" label={i18n.t('emotes.packName')}>
        <TextInput
          id="pack-name"
          value={current.name}
          placeholder={pack?.name ?? ''}
          readonly={!canEdit}
          oninput={(event: Event & { currentTarget: HTMLInputElement }) => {
            edit({ ...current, name: event.currentTarget.value });
          }}
        />
      </FormField>
      <FormField fieldId="pack-attribution" label={i18n.t('emotes.packAttribution')}>
        <TextArea
          id="pack-attribution"
          value={current.attribution}
          rows={3}
          readonly={!canEdit}
          oninput={(event: Event & { currentTarget: HTMLTextAreaElement }) => {
            edit({ ...current, attribution: event.currentTarget.value });
          }}
        />
      </FormField>
    </div>

    <ul class="settings-rows">
      {#each ALL_USAGES as usage (usage)}
        {const label = $derived(
          usage === 'emoticon' ? i18n.t('emotes.useAsEmoji') : i18n.t('emotes.useAsSticker')
        )}
        <SettingsRow title={label}>
          <Switch
            {label}
            checked={current.usage.includes(usage)}
            disabled={!canEdit || busy}
            onCheckedChange={(checked) => {
              toggleUsage(usage, checked);
            }}
          />
        </SettingsRow>
      {/each}
    </ul>
  </SettingsSection>

  <SettingsSection
    headingId="pack-images"
    title={i18n.t('emotes.images')}
    description={i18n.t('emotes.imageCount', { count: current.images.length })}
  >
    {#if canEdit}
      <div class="settings-form">
        <Button disabled={busy} onclick={() => imageInput?.click()}>
          {i18n.t('emotes.upload')}
        </Button>
        <input
          bind:this={imageInput}
          {@attach nativeFilePicker}
          class="file-input"
          type="file"
          accept="image/*"
          multiple
          tabindex="-1"
          aria-hidden="true"
          onchange={addImages}
        />
      </div>
    {/if}

    {#if pending.length > 0}
      <ul class="settings-rows">
        {#each pending as entry (entry.preview)}
          <SettingsRow>
            {#snippet before()}
              <img class="pending-preview" src={entry.preview} alt="" width="24" height="24" />
            {/snippet}
            <TextInput
              bind:value={entry.shortcode}
              aria-label={i18n.t('emotes.shortcode')}
              aria-invalid={entry.shortcode === rejected}
              disabled={busy}
              {@attach focusWhenAdded(entry.preview)}
              onkeydown={(event: KeyboardEvent) => {
                if (event.key === 'Enter' && !isComposingKey(event) && rejected === null)
                  void apply();
              }}
            />
            <IconButton
              variant="ghost"
              size="small"
              label={i18n.t('emotes.remove', { shortcode: entry.shortcode })}
              disabled={busy}
              onclick={() => {
                dropPending([entry]);
              }}
            >
              <TrashIcon />
            </IconButton>
          </SettingsRow>
        {/each}
      </ul>
    {/if}

    {#if current.images.length > 0}
      <div class="settings-form">
        <SearchField bind:value={query} label={i18n.t('emotes.searchImages')} />
      </div>
      {#if shownImages.length === 0}
        <p class="status settings-form">{i18n.t('emotes.noImageMatches')}</p>
      {/if}
      <ul
        class="settings-rows"
        style:padding-block="{imageWindow.spaceBefore}px {imageWindow.spaceAfter}px"
        {@attach scrollAncestor}
        {@attach imageWindow.start}
      >
        {#each imageWindow.items as { index } (shownImages[index]?.shortcode)}
          {const image = $derived(shownImages[index])}
          <SettingsRow
            title=":{image.shortcode}:"
            description={image.body ?? undefined}
            data-index={index}
            onfocusin={() => {
              focused = image.shortcode;
            }}
            onfocusout={() => {
              focused = null;
            }}
            {@attach imageWindow.measure}
          >
            {#snippet before()}
              <MediaImage
                source={image.url}
                alt={image.shortcode}
                width={24}
                height={24}
                original
              />
            {/snippet}
            <Switcher
              label={i18n.t('emotes.imageUsage', { shortcode: image.shortcode })}
              value={imageUsageChoice(image)}
              disabled={!canEdit || busy}
              items={[
                { value: 'emoticon', label: i18n.t('emotes.usageEmoji') },
                { value: 'sticker', label: i18n.t('emotes.usageSticker') },
                { value: 'both', label: i18n.t('emotes.usageBoth') },
              ]}
              onValueChange={(choice) => {
                chooseImageUsage(image, choice);
              }}
            />
            {#if renaming === image.shortcode}
              <div
                class="image-fields"
                role="group"
                aria-label={i18n.t('emotes.rename', { shortcode: image.shortcode })}
                onfocusout={(event) => {
                  leaveFields(event, image);
                }}
              >
                <TextInput
                  bind:value={renameDraft}
                  aria-label={i18n.t('emotes.shortcode')}
                  onkeydown={(event: KeyboardEvent) => {
                    if (event.key === 'Enter' && !isComposingKey(event)) {
                      commitRename(image);
                      if (rejected === null) void apply();
                    }
                    if (event.key === 'Escape') renaming = null;
                  }}
                />
                <TextInput
                  bind:value={bodyDraft}
                  aria-label={i18n.t('emotes.body')}
                  placeholder={i18n.t('emotes.body')}
                  onkeydown={(event: KeyboardEvent) => {
                    if (event.key === 'Enter' && !isComposingKey(event)) {
                      commitRename(image);
                      if (rejected === null) void apply();
                    }
                    if (event.key === 'Escape') renaming = null;
                  }}
                />
              </div>
            {:else if canEdit}
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('emotes.rename', { shortcode: image.shortcode })}
                disabled={busy}
                onclick={() => {
                  renaming = image.shortcode;
                  renameDraft = image.shortcode;
                  bodyDraft = image.body ?? '';
                }}
              >
                <PencilSimpleIcon />
              </IconButton>
              <IconButton
                variant="ghost"
                size="small"
                label={i18n.t('emotes.remove', { shortcode: image.shortcode })}
                disabled={busy}
                onclick={() => {
                  removeImage(image);
                }}
              >
                <TrashIcon />
              </IconButton>
            {/if}
          </SettingsRow>
        {/each}
      </ul>
    {:else if pending.length === 0}
      <p class="status settings-form">{i18n.t('emotes.noImages')}</p>
    {/if}
  </SettingsSection>

  <SettingsSection
    headingId="pack-transfer"
    title={i18n.t('emotes.transfer')}
    description={i18n.t('emotes.transferHint')}
  >
    <div class="transfer settings-form">
      <Button
        size="small"
        disabled={busy || current.images.length === 0}
        onclick={() => {
          void exportPack();
        }}
      >
        <DownloadSimpleIcon />
        {i18n.t('emotes.export')}
      </Button>
      {#if canEdit}
        <Button
          size="small"
          disabled={busy}
          onclick={() => {
            void chooseArchive();
          }}
        >
          <UploadSimpleIcon />
          {i18n.t('emotes.import')}
        </Button>
        <input
          bind:this={archiveInput}
          class="file-input"
          type="file"
          accept=".zip,application/zip"
          multiple
          tabindex="-1"
          aria-hidden="true"
          onchange={(event) => {
            const files = [...(event.currentTarget.files ?? [])];
            event.currentTarget.value = '';
            void importArchives(files);
          }}
        />
      {/if}
    </div>
  </SettingsSection>

  {#if canEdit}
    {#if rejected !== null}
      <Alert variant="warning" role="alert" title={i18n.t('emotes.invalidShortcodeTitle')}>
        <p>{i18n.t('emotes.invalidShortcode', { shortcode: rejected })}</p>
      </Alert>
    {/if}
    {#if failed}
      <Alert variant="critical" role="alert">{i18n.t('emotes.saveFailed')}</Alert>
    {/if}
    <div class={['save-bar', { pending: dirty }]}>
      {#if dirty}
        <p class="save-status" role="status">{i18n.t('common.unsavedChangesNotice')}</p>
      {/if}
      <Button
        size="small"
        disabled={!dirty || busy}
        onclick={() => {
          draft = null;
          dropPending(pending);
          renaming = null;
        }}
      >
        <ArrowCounterClockwiseIcon />
        {i18n.t('common.reset')}
      </Button>
      <Button
        size="small"
        variant="primary"
        disabled={!dirty || busy || rejected !== null}
        loading={busy}
        onclick={() => {
          void apply();
        }}
      >
        {i18n.t('emotes.apply')}
      </Button>
    </div>
  {/if}
</div>

{#if leaving !== null}
  <DialogFrame
    open
    variant="verification"
    label={i18n.t('emotes.leaveTitle')}
    onOpenChange={(next) => {
      if (!next) stay();
    }}
  >
    <div class="leave">
      <h2>{i18n.t('emotes.leaveTitle')}</h2>
      <p>{i18n.t('emotes.leaveHint')}</p>
      {#if failed}
        <Alert variant="critical" role="alert">{i18n.t('emotes.saveFailed')}</Alert>
      {/if}
      <DialogActions>
        <Button onclick={stay} disabled={busy}>{i18n.t('emotes.leaveStay')}</Button>
        <Button variant="danger" onclick={discardAndLeave} disabled={busy}>
          {i18n.t('emotes.leaveDiscard')}
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={rejected !== null}
          onclick={() => {
            void saveAndLeave();
          }}
        >
          {i18n.t('common.save')}
        </Button>
      </DialogActions>
    </div>
  </DialogFrame>
{/if}

<style>
  .pack-editor {
    display: grid;
    gap: var(--space-300);
  }

  .meta {
    align-items: center;
    display: flex;
    gap: var(--space-300);
  }

  :global(.pack-avatar) {
    border-radius: var(--radius);
    object-fit: contain;
  }

  .status {
    color: var(--surface-var-on-container);
    margin: 0;
    text-align: center;
  }

  .transfer {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-300);
  }

  .pending-preview {
    object-fit: contain;
  }

  .image-fields {
    display: grid;
    gap: var(--space-200);
  }

  .file-input {
    height: 0;
    opacity: 0;
    position: absolute;
    width: 0;
  }

  .save-bar {
    align-items: center;
    display: flex;
    gap: var(--space-400);
    justify-content: flex-end;
  }

  .save-bar.pending {
    background: var(--bg-container);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radius);
    bottom: var(--space-300);
    box-shadow: var(--shadow-e200);
    color: var(--bg-on-container);
    padding: var(--space-200) var(--space-300);
    position: sticky;
    z-index: 1;
  }

  .leave {
    display: grid;
    gap: var(--space-300);
    width: min(24rem, calc(100vw - 2rem));
  }

  .leave h2,
  .leave p {
    margin: 0;
  }

  .save-status {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
    margin-inline-end: auto;
  }

  .save-bar.pending .save-status {
    color: var(--bg-on-container);
    font-weight: var(--font-weight-medium);
  }
</style>
