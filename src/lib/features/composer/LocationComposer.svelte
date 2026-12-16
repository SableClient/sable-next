<script lang="ts">
  import { untrack } from 'svelte';
  import CrosshairIcon from 'phosphor-svelte/lib/CrosshairIcon';
  import MagnifyingGlassIcon from 'phosphor-svelte/lib/MagnifyingGlassIcon';

  import type LocationMap from '#lib/features/room/media/LocationMap.svelte';
  import { i18n } from '#lib/i18n.js';
  import { reverseGeocode, searchPlaces, type Place } from '#lib/platform/geocode.js';
  import { currentFix, locates, locationOffered, type Fix } from '#lib/platform/geolocation.js';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import FormField from '#lib/ui/primitives/FormField.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import ResponsiveDialog from '#lib/ui/primitives/ResponsiveDialog.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import TextInput from '#lib/ui/primitives/TextInput.svelte';

  import { coordinateText, geoUriFor, metresBetween } from './composer-location';

  interface Props {
    open?: boolean;
    roomName?: string | null;
    onSend: (body: string, geoUri: string) => void;
  }

  type Point = { latitude: number; longitude: number };

  /** Below this the pin covers a whole town, too vague to send. */
  const MIN_ZOOM = 10;
  /** A typed name follows small nudges of the pin but not a move to another place. */
  const NAME_KEEPS_WITHIN_M = 150;
  const LOOKUP_DELAY_MS = 600;

  let { open = $bindable(false), roomName = null, onSend }: Props = $props();
  let point = $state.raw<Point | null>(null);
  let zoom = $state(0);
  let fix = $state.raw<Fix | null>(null);
  let label = $state('');
  let suggested = $state.raw<{ label: string; openStreetMap: boolean } | null>(null);
  let stale = $state(false);
  let looking = $state(false);
  let locating = $state(false);
  let notice = $state<'denied' | 'unavailable' | null>(null);
  let offered = $state(locates());
  let map = $state.raw<typeof LocationMap | null>(null);
  let mapFailed = $state(false);
  let heading = $state<HTMLHeadingElement>();
  let query = $state('');
  let searching = $state(false);
  let places = $state.raw<Place[] | null>(null);
  let searched = $state('');
  let search = 0;
  let lookup = 0;
  let locateRun = 0;
  let lookupTimer: ReturnType<typeof setTimeout> | undefined;

  let precise = $derived(point !== null && zoom >= MIN_ZOOM);
  let onFix = $derived(point !== null && fix !== null && metresBetween(point, fix) < 1);
  let geoUri = $derived(
    point && precise
      ? geoUriFor(point.latitude, point.longitude, onFix ? fix?.accuracy : undefined)
      : null
  );
  let coordinates = $derived.by(() => {
    if (point === null) return '';
    const text = `${coordinateText(point.latitude)}, ${coordinateText(point.longitude)}`;
    const radius = onFix ? fix?.accuracy : undefined;
    return radius ? `${text} · ±${Math.round(radius)} m` : text;
  });
  let accuracy = $derived(
    fix?.accuracy
      ? { latitude: fix.latitude, longitude: fix.longitude, radius: fix.accuracy }
      : null
  );
  let hint = $derived(
    point === null
      ? i18n.t('composer.locationMoveMap')
      : precise
        ? i18n.t('composer.locationAdjust')
        : i18n.t('composer.locationZoomIn')
  );
  let credited = $derived(suggested?.openStreetMap === true && label === suggested.label);

  $effect(() => {
    if (!open) {
      untrack(pause);
      return;
    }
    untrack(() => {
      void loadMap();
      void locationOffered().then((available) => {
        offered = available;
        if (available && point === null) void locate(true);
      });
    });
  });

  $effect(() => () => pause());

  async function loadMap(): Promise<void> {
    if (map) return;
    mapFailed = false;
    try {
      map = (await import('#lib/features/room/media/LocationMap.svelte')).default;
    } catch (error) {
      console.warn('[sable composer] loading the map failed', error);
      mapFailed = true;
    }
  }

  function custom(): boolean {
    return label.trim() !== '' && label !== suggested?.label;
  }

  async function suggestLabel(north: number, east: number): Promise<void> {
    const mine = ++lookup;
    looking = true;
    const address = await reverseGeocode(north, east);
    if (mine !== lookup) return;
    looking = false;
    stale = false;
    if (address === null) {
      if (!custom()) {
        label = '';
        suggested = null;
      }
      return;
    }
    if (custom()) return;
    label = address.label;
    suggested = address;
  }

  function settle(north: number, east: number, level: number): void {
    const wasPrecise = zoom >= MIN_ZOOM;
    zoom = level;
    const next = { latitude: north, longitude: east };
    // The map echoes a point it was moved to, give or take rounding.
    if (point !== null && metresBetween(point, next) < 0.5) {
      if (wasPrecise === level >= MIN_ZOOM) return;
    } else {
      const previous = point;
      point = next;
      notice = null;
      if (custom() && previous && metresBetween(previous, point) > NAME_KEEPS_WITHIN_M) {
        label = '';
      }
      stale = label !== '' && label === suggested?.label;
    }
    lookup += 1;
    looking = false;
    clearTimeout(lookupTimer);
    if (level < MIN_ZOOM) return;
    lookupTimer = setTimeout(() => void suggestLabel(north, east), LOOKUP_DELAY_MS);
  }

  function pause(): void {
    lookup += 1;
    looking = false;
    stale = false;
    clearTimeout(lookupTimer);
  }

  function reset(): void {
    pause();
    locateRun += 1;
    search += 1;
    searching = false;
    query = '';
    places = null;
    point = null;
    zoom = 0;
    fix = null;
    label = '';
    suggested = null;
    locating = false;
    notice = null;
  }

  async function locate(automatic = false): Promise<void> {
    const mine = ++locateRun;
    locating = true;
    const result = await currentFix();
    if (mine !== locateRun) return;
    locating = false;

    if (result.kind === 'fix') {
      if (automatic && (!open || point !== null)) return;
      fix = result.fix;
      settle(result.fix.latitude, result.fix.longitude, Math.max(zoom, 16));
      return;
    }
    if (result.kind === 'denied') notice = 'denied';
    else if (!automatic) notice = 'unavailable';
  }

  async function find(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const text = query.trim();
    if (text === '' || searching) return;
    const mine = ++search;
    searching = true;
    const found = await searchPlaces(text);
    if (mine !== search) return;
    searching = false;
    searched = text;
    places = found;
  }

  function choose(place: Place): void {
    places = null;
    settle(place.latitude, place.longitude, Math.max(zoom, 16));
    pause();
    label = place.label;
    suggested = place;
  }

  function send(): void {
    if (geoUri === null) return;
    const named = label.trim();
    const uri = geoUri;
    open = false;
    reset();
    onSend(named === '' ? uri.slice('geo:'.length).split(';')[0] : named, uri);
  }

  function cancel(): void {
    open = false;
    reset();
  }

  function focusHeading(event: Event): void {
    event.preventDefault();
    heading?.focus();
  }
</script>

{#snippet content(desktop: boolean)}
  <div class={['location-composer', { sheet: !desktop }]}>
    <header>
      <h2 bind:this={heading} tabindex="-1">{i18n.t('composer.locationTitle')}</h2>
      <p class="subtitle">
        {roomName
          ? i18n.t('composer.locationOnceTo', { room: roomName })
          : i18n.t('composer.locationOnce')}
        {i18n.t('composer.locationLookupNote')}
      </p>
    </header>

    <form class="search" role="search" onsubmit={find}>
      <TextInput
        type="search"
        bind:value={query}
        placeholder={i18n.t('composer.locationSearch')}
        aria-label={i18n.t('composer.locationSearch')}
        autocomplete="off"
        enterkeyhint="search"
      />
      <IconButton
        type="submit"
        label={i18n.t('composer.locationSearchSubmit')}
        disabled={searching || query.trim() === ''}
      >
        {#if searching}
          <Spinner small />
        {:else}
          <MagnifyingGlassIcon />
        {/if}
      </IconButton>
    </form>

    <div class="map-area" data-sheet-no-drag>
      {#if map}
        {@const Map = map}
        <Map
          latitude={point?.latitude ?? null}
          longitude={point?.longitude ?? null}
          zoom={16}
          {accuracy}
          onCenter={settle}
        />
        {#if places}
          <div class="places">
            {#if places.length === 0}
              <p class="none" role="status">
                {i18n.t('composer.locationNoPlaces', { query: searched })}
              </p>
            {:else}
              <ul aria-label={i18n.t('composer.locationPlaces')}>
                {#each places as place, index (index)}
                  <li>
                    <button type="button" onclick={() => choose(place)}>{place.label}</button>
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        {:else}
          <p class="chip">{hint}</p>
        {/if}
      {:else if mapFailed}
        <Alert variant="critical" role="alert">{i18n.t('common.mapLoadFailed')}</Alert>
      {:else}
        <div class="map-loading"><Spinner /></div>
      {/if}

      {#if notice}
        <p class="notice" role="status">
          {notice === 'denied'
            ? i18n.t('composer.locationDeniedHelp')
            : i18n.t('composer.locationUnavailable')}
        </p>
      {/if}

      {#if offered}
        <IconButton
          class="locate"
          size="large"
          label={i18n.t('composer.locationUseCurrent')}
          disabled={locating}
          onclick={() => void locate()}
        >
          {#if locating}
            <Spinner small />
          {:else}
            <CrosshairIcon />
          {/if}
        </IconButton>
      {/if}
    </div>

    <div class="details">
      <FormField fieldId="location-name" label={i18n.t('composer.locationName')}>
        <TextInput
          id="location-name"
          class={stale ? 'stale' : ''}
          bind:value={label}
          placeholder={i18n.t('composer.locationNamePlaceholder')}
          autocomplete="off"
          disabled={point === null}
        />
      </FormField>
      <p class="meta">
        {#if looking}
          <Spinner small />
          {i18n.t('composer.locationFindingAddress')}
        {:else}
          {coordinates}
        {/if}
      </p>
      {#if credited}
        <p class="meta">{i18n.t('composer.locationAddressCredit')}</p>
      {/if}
      <span class="announce" aria-live="polite">{suggested && !stale ? label : ''}</span>
    </div>

    <div class="actions">
      <Button variant="ghost" onclick={cancel}>{i18n.t('common.cancel')}</Button>
      <Button variant="primary" disabled={geoUri === null} onclick={send}>
        {i18n.t('composer.locationSend')}
      </Button>
    </div>
  </div>
{/snippet}

<ResponsiveDialog
  bind:open
  label={i18n.t('composer.locationTitle')}
  closeLabel={i18n.t('common.close')}
  onOpenAutoFocus={focusHeading}
  children={content}
/>

<style>
  .location-composer {
    display: grid;
    gap: var(--space-300);
    width: min(32rem, calc(100vw - 2rem));
  }

  /* The map gives up height first, so the sheet never scrolls. */
  .location-composer.sheet {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    padding: 0 var(--space-400);
    width: auto;
  }

  header {
    display: grid;
    gap: var(--space-100);
  }

  h2 {
    font-size: var(--font-size-heading);
    margin: 0;
    outline: none;
  }

  .subtitle,
  .meta {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    line-height: 1.45;
    margin: 0;
  }

  .search {
    align-items: center;
    display: flex;
    gap: var(--space-200);
  }

  .search :global(input) {
    flex: 1;
    min-width: 0;
  }

  .places {
    background: var(--surface-container);
    border-radius: var(--radius);
    box-shadow: var(--shadow-e100);
    inset-inline: var(--space-300);
    max-height: calc(100% - 2 * var(--space-300));
    overflow: auto;
    position: absolute;
    top: var(--space-300);
    z-index: 700;
  }

  .places ul {
    list-style: none;
    margin: 0;
    padding: var(--space-100) 0;
  }

  .places button {
    background: none;
    border: 0;
    color: var(--surface-on-container);
    cursor: pointer;
    font: inherit;
    min-height: 2.75rem;
    padding: var(--space-200) var(--space-300);
    text-align: start;
    width: 100%;
  }

  .places button:hover,
  .places button:focus-visible {
    background: var(--surface-container-hover);
  }

  .none {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
    padding: var(--space-300);
  }

  .map-area {
    border-radius: var(--radius);
    height: min(55vh, 26rem);
    overflow: hidden;
    position: relative;
  }

  .sheet .map-area {
    flex: 0 1 auto;
    min-height: 10rem;
  }

  .map-loading {
    align-items: center;
    background: var(--surface-container);
    display: flex;
    height: 100%;
    justify-content: center;
  }

  .chip,
  .notice {
    background: var(--surface-container);
    border-radius: var(--radius);
    box-shadow: var(--shadow-e100);
    color: var(--surface-on-container);
    font-size: var(--font-size-small);
    inset-inline-start: 50%;
    line-height: 1.35;
    margin: 0;
    max-width: calc(100% - 2 * var(--space-300));
    padding: var(--space-100) var(--space-300);
    pointer-events: none;
    position: absolute;
    text-align: center;
    transform: translateX(-50%);
    width: max-content;
    z-index: 600;
  }

  .chip {
    top: var(--space-300);
  }

  .notice {
    bottom: calc(var(--space-300) * 3 + var(--control-height-large));
  }

  .map-area :global(.locate) {
    background: var(--surface-container);
    bottom: calc(var(--space-300) * 2);
    box-shadow: var(--shadow-e100);
    inset-inline-end: var(--space-300);
    position: absolute;
    z-index: 600;
  }

  .details {
    display: grid;
    gap: var(--space-100);
  }

  .details :global(input) {
    font-weight: 600;
  }

  .details :global(input.stale) {
    opacity: 0.55;
  }

  .meta {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    min-height: 1.45em;
  }

  .announce {
    clip-path: inset(50%);
    height: 1px;
    overflow: hidden;
    position: absolute;
    white-space: nowrap;
    width: 1px;
  }

  .actions {
    display: flex;
    gap: var(--space-200);
    justify-content: flex-end;
  }
</style>
