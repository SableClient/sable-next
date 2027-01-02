<script lang="ts">
  import { i18n } from '#lib/i18n.js';
  import CornersInIcon from 'phosphor-svelte/lib/CornersInIcon';
  import CornersOutIcon from 'phosphor-svelte/lib/CornersOutIcon';
  import LockIcon from 'phosphor-svelte/lib/LockSimpleIcon';
  import MicrophoneSlashIcon from 'phosphor-svelte/lib/MicrophoneSlashIcon';
  import MonitorArrowUpIcon from 'phosphor-svelte/lib/MonitorArrowUpIcon';
  import MonitorIcon from 'phosphor-svelte/lib/MonitorIcon';
  import SpeakerSlashIcon from 'phosphor-svelte/lib/SpeakerSlashIcon';
  import SquaresFourIcon from 'phosphor-svelte/lib/SquaresFourIcon';
  import TimerIcon from 'phosphor-svelte/lib/TimerIcon';
  import UserPlusIcon from 'phosphor-svelte/lib/UserPlusIcon';
  import UsersIcon from 'phosphor-svelte/lib/UsersIcon';
  import UsersThreeIcon from 'phosphor-svelte/lib/UsersThreeIcon';
  import WarningCircleIcon from 'phosphor-svelte/lib/WarningCircleIcon';
  import { onDestroy, onMount } from 'svelte';
  import type { MemberView } from '#src/generated/protocol';

  import { reportTarget } from '#lib/deployment/links.js';
  import { reportProblem as openProblemReport } from '#lib/features/feedback/report-problem.svelte.js';
  import { memberIdentity, type MemberIdentity } from '#lib/rooms/member-identity.js';
  import { buildCallDiagnostics } from '#lib/observability/diagnostics-bundle.js';
  import { copyText } from '#lib/platform/clipboard.js';
  import { toasts } from '#lib/ui/toasts.svelte.js';
  import { formatClockDuration } from '#lib/ui/clock-duration.js';
  import Avatar from '#lib/ui/primitives/Avatar.svelte';
  import Alert from '#lib/ui/primitives/Alert.svelte';
  import Button from '#lib/ui/primitives/Button.svelte';
  import EmptyState from '#lib/ui/primitives/EmptyState.svelte';
  import IconButton from '#lib/ui/primitives/IconButton.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';
  import Tooltip from '#lib/ui/primitives/Tooltip.svelte';

  import CallControls from './CallControls.svelte';
  import CallReactionPicker from './CallReactionPicker.svelte';
  import { preferences } from '#lib/settings/preferences.svelte.js';
  import { electronBridge } from '#lib/platform/electron.js';
  import CallModeDebug from './CallModeDebug.svelte';
  import CallPlayback from './CallPlayback.svelte';
  import CallParticipantTile from './CallParticipantTile.svelte';
  import CallTileGrid from './CallTileGrid.svelte';
  import {
    bestGrid,
    callTiles,
    presentParticipants,
    GRID_GAP_PX,
    NARROW_STAGE_PX,
    featuredTiles,
    togglePin,
    type CallTile,
  } from './call-layout';
  import type { CallParticipant } from './call-transport';
  import type { CallSession } from './call-session.svelte.js';
  import { collectCallSnapshot } from './call-snapshot';
  import { callFailureKey, callStatusKey } from './call-status';
  import { callFullscreen } from './call-fullscreen.svelte.js';

  interface Props {
    session: CallSession;
    members: readonly MemberView[];
    onInvite?: () => void;
    onOpenSettings?: (event: MouseEvent) => void;
  }

  let { session, members, onInvite, onOpenSettings }: Props = $props();

  const CHROME_IDLE_MS = 3500;

  let statusLabel = $derived(
    i18n.t(
      callStatusKey({
        lifecycle: session.lifecycle,
        connection: session.transport.connection,
        mediaReady: session.mediaReady,
      })
    )
  );

  let backendUnreachable = $derived((session.transport.unreachableBackends?.length ?? 0) > 0);

  let byIdentity = $derived(new Map(session.members.map((member) => [member.identity, member])));

  function profileOf(identity: string): MemberIdentity {
    return memberIdentity(members, byIdentity.get(identity)?.user_id ?? identity);
  }

  function warningOf(participant: CallParticipant): string | undefined {
    if (participant.local) return undefined;
    const member = byIdentity.get(participant.identity);
    if (!member) return i18n.t('call.unknownParticipantWarning');
    if (participant.unencrypted) return i18n.t('call.unencryptedMedia');
    return member.unverified_device ? i18n.t('call.unverifiedDevice') : undefined;
  }

  const isLocal = (tile: CallTile, identity: string): boolean =>
    tile.participant.identity === identity && tile.participant.local === true;

  let tileNames = $derived.by(() => {
    const identities = [...new Set(tiles.map((tile) => tile.participant.identity))];
    const names = new Map(identities.map((identity) => [identity, profileOf(identity).name]));
    const shared = (name: string) =>
      [...names.values()].filter((other) => other === name).length > 1;
    return new Map(
      identities.map((identity) => {
        const name = names.get(identity) ?? identity;
        if (!byIdentity.has(identity) && !tiles.some((tile) => isLocal(tile, identity)))
          return [identity, i18n.t('call.unknownParticipant')];
        if (!shared(name)) return [identity, name];
        const local = tiles.some((tile) => isLocal(tile, identity));
        const device = local
          ? i18n.t('call.thisDevice')
          : (byIdentity.get(identity)?.device_id ?? identity);
        return [identity, i18n.t('call.nameOnDevice', { name, device })];
      })
    );
  });

  let busy = $derived(session.lifecycle === 'joining' || session.lifecycle === 'connecting');
  let ready = $derived(session.mediaReady && session.lifecycle === 'active');
  let health = $derived(
    session.failure
      ? 'failed'
      : session.lifecycle === 'active' && session.transport.connection === 'reconnecting'
        ? 'reconnecting'
        : 'live'
  );
  let settled = $derived(ready && health === 'live' && session.deviceError === null);

  let remotes = $derived(
    presentParticipants(session.transport.participants, new Set(byIdentity.keys()))
  );
  let tiles = $derived(
    callTiles(
      session.transport.self ? [session.transport.self, ...remotes] : remotes,
      session.watchedScreenShareIds
    )
  );
  let others = $derived(
    tiles.filter((tile) => tile.source === 'camera' && !tile.participant.local).length
  );
  let othersLabel = $derived(ready && others > 0 ? i18n.t('call.others', { count: others }) : '');
  let failed = $derived(session.failure !== null);
  let alone = $derived(ready && tiles.length === 1 && tiles[0].participant.local === true);

  let pinned = $derived(session.layout.pinned);
  let gridForced = $derived(session.layout.gridForced);
  let featured = $derived(pinned === null && gridForced ? [] : featuredTiles(tiles, pinned));
  let spotlight = $derived(featured.length > 0);
  let strip = $derived(spotlight ? tiles.filter((tile) => !featured.includes(tile)) : []);
  // An unwatched screen keeps its tile while collapsed, since that is where Watch lives.
  function offered(tile: CallTile): boolean {
    return tile.source === 'screen' && !tile.watching;
  }
  let collapsible = $derived(strip.some((tile) => !offered(tile)));
  let collapsed = $derived(session.participantsCollapsed && collapsible);
  let shownStrip = $derived(collapsed ? strip.filter(offered) : strip);
  // Screen tiles never show who is talking, so hidden speakers surface over the stage.
  let hiddenSpeakers = $derived(
    collapsed
      ? strip.filter(
          (tile) =>
            tile.source === 'camera' &&
            tile.participant.speaking === true &&
            tile.participant.microphone?.muted === false
        )
      : []
  );

  $effect(() => {
    if (!spotlight) session.participantsCollapsed = false;
  });
  let canSpotlight = $derived(
    featured.length > 0 || tiles.some((tile) => tile.source === 'screen' && tile.watching)
  );

  let noticeHeight = $state(0);
  let dockHeight = $state(0);
  let nativeVideo = $derived(session.localVideo !== undefined || session.remoteVideo !== undefined);
  let mediaWidth = $state(0);
  let mediaHeight = $state(0);
  let aspect = $derived(mediaWidth > 0 && mediaWidth < NARROW_STAGE_PX ? 1 : 16 / 9);
  let grid = $derived(bestGrid(tiles.length, mediaWidth, mediaHeight, GRID_GAP_PX, aspect));
  let featuredWidth = $state(0);
  let featuredHeight = $state(0);
  let featuredGrid = $derived(
    bestGrid(featured.length, featuredWidth, featuredHeight, GRID_GAP_PX, 16 / 9)
  );

  function pin(tile: CallTile): void {
    session.layout = togglePin(tiles, featured, tile);
  }

  function toggleLayout(): void {
    session.layout = spotlight ? { pinned: null, gridForced: true } : { pinned, gridForced: false };
  }

  let now = $state(Date.now());
  $effect(() => {
    if (session.startedAt === null) return;
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  const DEVICE_ERROR_KEY = {
    microphone: 'call.microphoneUnavailable',
    camera: 'call.cameraUnavailable',
    screen: 'call.screenShareUnavailable',
    screenAudio:
      electronBridge()?.platform === 'darwin'
        ? 'call.screenAudioUnavailableMac'
        : 'call.screenAudioUnavailable',
  } as const;

  let stage = $state<HTMLElement>();
  const fullscreen = callFullscreen(
    () => stage,
    () => session.localVideo !== undefined || session.remoteVideo !== undefined
  );

  let chromeVisible = $derived.by(() => {
    void settled;
    return true;
  });
  let chromeHeld = $state(false);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  let pressRevealedChrome = false;

  function wake(): void {
    chromeVisible = true;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (settled && !chromeHeld) chromeVisible = false;
    }, CHROME_IDLE_MS);
  }

  function rest(): void {
    clearTimeout(idleTimer);
    if (settled && !chromeHeld) chromeVisible = false;
  }

  function trackOverflow(node: HTMLElement) {
    const observer = new ResizeObserver(() => {
      node.dataset.overflow = String(
        node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1
      );
    });
    observer.observe(node);
    return () => observer.disconnect();
  }

  function openCallSettings(event: MouseEvent): void {
    fullscreen.exit();
    onOpenSettings?.(event);
  }

  const canReport = reportTarget() !== null;

  let reactionsOpen = $state(false);
  let reactionsAnchor = $state<HTMLElement | null>(null);

  async function callDiagnostics(): Promise<string> {
    const snapshot = await collectCallSnapshot(session);
    return buildCallDiagnostics({ ...snapshot, video: undefined });
  }

  async function reportProblem(): Promise<void> {
    const diagnostics = await callDiagnostics();
    fullscreen.exit();
    await openProblemReport(`Call diagnostics:\n\`\`\`json\n${diagnostics}\n\`\`\``);
  }

  async function copyDiagnostics(): Promise<void> {
    try {
      await copyText(await callDiagnostics());
      toasts.info(i18n.t('common.copied'));
    } catch {
      toasts.error(i18n.t('errors.actionFailed'));
    }
  }

  onDestroy(() => clearTimeout(idleTimer));

  onMount(() => {
    session.views += 1;
    return () => {
      session.views -= 1;
    };
  });
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<section
  class={['stage', { resting: !chromeVisible, expanded: fullscreen.expanded }]}
  aria-label={i18n.t('call.title')}
  bind:this={stage}
  onpointermove={wake}
  onpointerdowncapture={() => {
    pressRevealedChrome = !chromeVisible;
    wake();
  }}
  onclickcapture={(event) => {
    if (
      pressRevealedChrome &&
      event.detail > 0 &&
      event.target instanceof Element &&
      event.target.closest('.chrome')
    ) {
      event.preventDefault();
      event.stopPropagation();
    }
  }}
  onpointerleave={(event) => {
    if (event.pointerType === 'mouse') rest();
  }}
  onkeydown={wake}
  onfocusin={(event) => {
    chromeHeld = (event.target as HTMLElement).matches(':focus-visible');
    wake();
  }}
  onfocusout={() => (chromeHeld = false)}
>
  <header class="top chrome" data-native-video-cover>
    <p class="status">
      {#if busy}
        <Spinner small />
      {:else}
        <span class="live-dot {health}"></span>
      {/if}
      <span role="status">{statusLabel}</span>
      <span class="screen-reader-only" role="status">{othersLabel}</span>
      {#if session.startedAt !== null && !failed}
        {const startedAt = $derived(session.startedAt)}
        {const durationLabel = $derived(i18n.t('call.duration'))}
        <Tooltip label={durationLabel}>
          {#snippet trigger({ props })}
            <span {...props} class="meta" role="timer">
              <TimerIcon aria-hidden="true" weight="bold" />
              <span class="screen-reader-only">{durationLabel}</span>
              {formatClockDuration(Math.max(0, Math.floor((now - startedAt) / 1000)))}
            </span>
          {/snippet}
        </Tooltip>
      {/if}
      {#if othersLabel}
        <Tooltip label={othersLabel}>
          {#snippet trigger({ props })}
            <span {...props} class="meta">
              <UsersIcon aria-hidden="true" weight="bold" />
              <span aria-hidden="true">{others}</span>
            </span>
          {/snippet}
        </Tooltip>
      {/if}
      {#if session.encryptsMedia && !failed}
        {const encryptedLabel = $derived(i18n.t('call.encrypted'))}
        <Tooltip label={encryptedLabel}>
          {#snippet trigger({ props })}
            <span {...props} class="encrypted">
              <LockIcon aria-hidden="true" weight="bold" />
              <span class="screen-reader-only">{encryptedLabel}</span>
            </span>
          {/snippet}
        </Tooltip>
      {/if}
    </p>
    <div class="top-actions">
      {#if canSpotlight}
        <IconButton
          variant="secondary"
          size="small"
          label={i18n.t(spotlight ? 'call.gridView' : 'call.focusView')}
          onclick={toggleLayout}
        >
          {#if spotlight}
            <SquaresFourIcon weight="fill" />
          {:else}
            <MonitorIcon weight="fill" />
          {/if}
        </IconButton>
      {/if}
      {#if collapsible}
        <IconButton
          variant="secondary"
          size="small"
          label={i18n.t(collapsed ? 'call.showParticipants' : 'call.hideParticipants')}
          aria-expanded={!collapsed}
          onclick={() => (session.participantsCollapsed = !collapsed)}
        >
          <UsersThreeIcon weight={collapsed ? 'bold' : 'fill'} />
        </IconButton>
      {/if}
      {#if fullscreen.available}
        <IconButton
          variant="secondary"
          size="small"
          label={i18n.t(fullscreen.active ? 'call.exitFullscreen' : 'call.fullscreen')}
          onclick={fullscreen.toggle}
        >
          {#if fullscreen.active}
            <CornersInIcon weight="bold" />
          {:else}
            <CornersOutIcon weight="bold" />
          {/if}
        </IconButton>
      {/if}
    </div>
  </header>

  {#if !failed}
    <div class="dock chrome" data-native-video-cover bind:clientHeight={dockHeight}>
      <CallControls
        microphoneEnabled={session.microphoneEnabled && !session.deafened}
        pushToTalk={session.inputMode === 'push-to-talk'}
        onPushToTalk={(held, source) => void session.setTalking(held, source)}
        cameraEnabled={session.transport.cameraEnabled}
        screenShareEnabled={session.transport.screenShareEnabled}
        deafened={session.deafened}
        {ready}
        canScreenShare={session.canScreenShare}
        onToggleMicrophone={() => void session.toggleMicrophone()}
        onToggleCamera={() => void session.setCameraEnabled(!session.transport.cameraEnabled)}
        onToggleScreenShare={() => void session.toggleScreenShare()}
        onToggleDeafen={() => session.setDeafened(!session.deafened)}
        onHangUp={() => void session.leave()}
        onSwitchDevice={
          session.canSwitchCamera
            ? undefined
            : (kind, deviceId) => void session.switchDevice(kind, deviceId)
        }
        onSwitchCamera={session.canSwitchCamera ? () => void session.switchCamera() : undefined}
        audioRoutes={session.audioRoutes}
        audioInputs={session.audioInputs}
        onOpenSettings={onOpenSettings ? openCallSettings : undefined}
        onOpenReactions={(event) => {
          reactionsAnchor = event.currentTarget as HTMLElement;
          reactionsOpen = true;
          session.customReactions.load().catch((error: unknown) => {
            console.warn('[sable call] custom reaction sounds unreadable', error);
          });
        }}
        onReportProblem={canReport ? () => void reportProblem() : undefined}
      />
      <CallReactionPicker bind:open={reactionsOpen} anchor={reactionsAnchor} {session} />
      {#if busy}
        <p class="securing">{i18n.t('call.controlsLocked')}</p>
      {/if}
    </div>
  {/if}

  <div class="notices" bind:clientHeight={noticeHeight}>
    {#if session.desktopShortcutStatus === 'error'}
      <Alert variant="warning" class="notice">
        <p>{i18n.t('call.desktopShortcutsUnavailable')}</p>
        <div class="notice-actions">
          <Button variant="ghost" onclick={() => (session.desktopShortcutStatus = 'inactive')}>
            {i18n.t('common.dismiss')}
          </Button>
        </div>
      </Alert>
    {/if}
    {#if session.listenOnly}
      <Alert variant="warning" class="notice">
        <p>{i18n.t('call.listenOnly')}</p>
      </Alert>
    {/if}
    {#if backendUnreachable}
      <Alert variant="warning" class="notice">
        <p>{i18n.t('call.backendUnreachable')}</p>
      </Alert>
    {/if}
    {#if session.deviceError}
      <Alert variant="critical" class="notice" role="alert">
        <WarningCircleIcon aria-hidden="true" weight="fill" />
        <p>{i18n.t(DEVICE_ERROR_KEY[session.deviceError])}</p>
        <div class="notice-actions">
          <Button variant="ghost" onclick={() => session.clearDeviceError()}>
            {i18n.t('common.dismiss')}
          </Button>
          {#if onOpenSettings}
            <Button
              variant="primary"
              onclick={(event: MouseEvent) => {
                session.clearDeviceError();
                openCallSettings(event);
              }}
            >
              {i18n.t('call.openSettings')}
            </Button>
          {/if}
        </div>
      </Alert>
    {/if}
    <CallPlayback rooms={session.rooms} telemetry={session.telemetry} />
  </div>

  {#if preferences.developerTools && preferences.callDebugOverlay}
    <CallModeDebug overlay />
  {/if}

  <div
    class={[
      'media',
      {
        'with-notice':
          session.deviceError !== null ||
          session.desktopShortcutStatus === 'error' ||
          session.listenOnly ||
          backendUnreachable,
        locked: busy,
        'native-video': nativeVideo,
      },
    ]}
    style:--tile-aspect={aspect}
    style:--notice-height="{noticeHeight}px"
    style:--dock-height="{dockHeight}px"
  >
    {#if session.failure}
      {const failure = $derived(session.failure)}
      <div class="failed" role="alert">
        <EmptyState title={i18n.t('call.failed')} description={i18n.t(callFailureKey(failure))}>
          {#snippet actions()}
            {#if failure !== 'busy'}
              <Button variant="primary" onclick={() => void session.retry()}>
                {i18n.t('common.tryAgain')}
              </Button>
            {/if}
            <Button variant="secondary" onclick={() => session.clearFailure()}>
              {i18n.t('call.leave')}
            </Button>
            <div class="failed-help">
              <Button variant="ghost" size="small" onclick={() => void copyDiagnostics()}>
                {i18n.t('call.copyDiagnostics')}
              </Button>
              {#if canReport}
                <Button variant="ghost" size="small" onclick={() => void reportProblem()}>
                  {i18n.t('call.reportProblem')}
                </Button>
              {/if}
            </div>
          {/snippet}
        </EmptyState>
      </div>
    {:else if tiles.length === 0}
      <p class="empty">{i18n.t('call.noParticipants')}</p>
    {:else if spotlight}
      <div class="focus">
        <div class="main">
          <ul
            class={['featured', { several: featured.length > 1 }]}
            bind:clientWidth={featuredWidth}
            bind:clientHeight={featuredHeight}
            style:--tile-width="{Math.floor(featuredGrid.width)}px"
            style:--grid-gap="{GRID_GAP_PX}px"
          >
            {#each featured as item (item.key)}
              {@render tile(item, true)}
            {/each}
          </ul>
          {#if collapsed}
            {#if hiddenSpeakers.length > 0 || nativeVideo}
              <ul class="speakers" aria-hidden="true">
                {#each hiddenSpeakers as item (item.key)}
                  {const profile = $derived(profileOf(item.participant.identity))}
                  <li>
                    <Avatar
                      src={profile.avatar}
                      name={profile.name}
                      id={profile.userId}
                      size="tiny"
                    />
                    <span class="speaker-name">
                      {tileNames.get(item.participant.identity) ?? profile.name}
                    </span>
                  </li>
                {/each}
              </ul>
            {/if}
          {/if}
        </div>
        {#if shownStrip.length > 0}
          <ul
            class="strip"
            aria-label={i18n.t('call.participants', { count: shownStrip.length })}
            {@attach trackOverflow}
          >
            {#each shownStrip as item (item.key)}
              {@render tile(item, false)}
            {/each}
          </ul>
        {/if}
      </div>
    {:else}
      <CallTileGrid
        {alone}
        tileWidth={grid.width}
        bind:width={mediaWidth}
        bind:height={mediaHeight}
      >
        {#each tiles as item (item.key)}
          {@render tile(item, false)}
        {/each}
        {#if alone}
          <li class="waiting">
            <p>{i18n.t('call.noParticipants')}</p>
            {#if onInvite}
              <Button variant="secondary" onclick={onInvite}>
                <UserPlusIcon aria-hidden="true" weight="bold" />
                {i18n.t('common.invitePeople')}
              </Button>
            {/if}
          </li>
        {/if}
      </CallTileGrid>
    {/if}
  </div>

  {#if
    !chromeVisible &&
    (!session.transport.microphoneEnabled ||
      session.deafened ||
      session.transport.screenShareEnabled)
  }
    <div class="indicators" aria-hidden="true">
      {#if !session.transport.microphoneEnabled}
        <span class="indicator off"><MicrophoneSlashIcon weight="fill" /></span>
      {/if}
      {#if session.deafened}
        <span class="indicator off"><SpeakerSlashIcon weight="fill" /></span>
      {/if}
      {#if session.transport.screenShareEnabled}
        <span class="indicator live"><MonitorArrowUpIcon weight="fill" /></span>
      {/if}
    </div>
  {/if}
</section>

{#snippet tile(item: CallTile, large: boolean)}
  {const profile = $derived(profileOf(item.participant.identity))}
  {const screenShare = $derived(item.participant.screenShare)}
  <CallParticipantTile
    participant={item.participant}
    source={item.source}
    room={session.roomFor(item.participant.backendId)}
    localVideo={item.participant.local ? session.localVideo : undefined}
    remoteVideo={item.participant.local ? undefined : session.remoteVideo}
    name={tileNames.get(item.participant.identity) ?? profile.name}
    userId={profile.userId}
    avatar={profile.avatar}
    featured={large}
    pinned={featured.length === 1 && featured[0].key === item.key}
    onPin={
      tiles.length > 1 && (item.source === 'camera' || item.watching) ? () => pin(item) : undefined
    }
    watchingScreen={item.watching}
    warning={warningOf(item.participant)}
    deafened={
      item.participant.local
        ? session.deafened
        : session.members.some(
            (member) => member.identity === item.participant.identity && member.deafened
          )
    }
    reaction={session.reactions.get(item.participant.identity)}
    onWatchScreen={
      item.source === 'screen' && !item.participant.local && screenShare
        ? () => session.toggleWatchScreenShare(screenShare.id)
        : undefined
    }
  />
{/snippet}

<style>
  :global(body:has(> .stage.expanded, > .tile.expanded)) {
    overflow: hidden;
  }

  .stage {
    background: var(--surface-container);
    box-sizing: border-box;
    color: var(--surface-on-container);
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
    overflow: hidden;
    position: relative;
  }

  .stage.resting,
  .stage.resting :global(.zoom-frame) {
    cursor: none;
  }

  .stage.expanded {
    inset: 0;
    padding: var(--safe-top) var(--safe-right) var(--safe-bottom) var(--safe-left);
    position: fixed;
    z-index: var(--layer-overlay);
  }

  .chrome {
    transition:
      opacity var(--motion-slow) var(--motion-easing-emphasized),
      translate var(--motion-slow) var(--motion-easing-emphasized);
  }

  .resting .chrome,
  .resting :global(.tile .actions:not(:has(:focus-visible))),
  .resting :global(.tile .tag) {
    opacity: 0;
    pointer-events: none;
  }

  .stage:not(.resting) .chrome > :global(*) {
    pointer-events: auto;
  }

  .top {
    align-items: center;
    display: flex;
    gap: var(--space-200);
    inset: 0 0 auto;
    justify-content: space-between;
    padding: var(--space-200) var(--space-300);
    pointer-events: none;
    position: absolute;
    z-index: 2;
  }

  .expanded .top {
    inset: var(--safe-top) var(--safe-right) auto var(--safe-left);
  }

  .status {
    align-items: center;
    background: var(--bg-container);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radii-pill);
    color: var(--bg-on-container);
    display: inline-flex;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    gap: var(--space-150);
    margin: 0;
    padding: var(--space-100) var(--space-300);
  }

  .meta {
    align-items: center;
    border-inline-start: var(--border-width) solid var(--bg-container-line);
    color: var(--surface-var-on-container);
    display: inline-flex;
    font-variant-numeric: tabular-nums;
    gap: var(--space-100);
    padding-inline-start: var(--space-150);
  }

  .live-dot {
    background: var(--success-main);
    block-size: 0.5rem;
    border-radius: var(--radii-pill);
    box-shadow: 0 0 0 0.1875rem color-mix(in srgb, var(--success-main) 28%, transparent);
    inline-size: 0.5rem;
  }

  .live-dot.reconnecting {
    background: var(--warn-main);
    box-shadow: 0 0 0 0.1875rem color-mix(in srgb, var(--warn-main) 28%, transparent);
  }

  .live-dot.failed {
    background: var(--crit-main);
    box-shadow: 0 0 0 0.1875rem color-mix(in srgb, var(--crit-main) 28%, transparent);
  }

  .encrypted {
    color: var(--success-main);
    display: inline-flex;
  }

  .top-actions {
    display: flex;
    gap: var(--space-100);
  }

  .notices {
    align-items: center;
    display: flex;
    flex-direction: column;
    gap: var(--space-200);
    inset: calc(var(--space-200) + var(--control-height-300) + var(--space-200)) var(--space-300)
      auto;
    pointer-events: none;
    position: absolute;
    z-index: 3;
  }

  .notices > :global(*) {
    pointer-events: auto;
  }

  .notices :global(.notice) {
    align-items: center;
    box-shadow: var(--shadow-float);
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    max-inline-size: min(34rem, 100%);
    padding: var(--space-200) var(--space-200) var(--space-200) var(--space-300);
  }

  .notices :global(.notice > svg) {
    flex: none;
    height: var(--size-x400);
    width: var(--size-x400);
  }

  .notices :global(.notice p) {
    flex: 1 1 12rem;
    font-size: var(--font-size-small);
  }

  .notice-actions {
    display: flex;
    gap: var(--space-100);
    margin-inline-start: auto;
  }

  .media {
    box-sizing: border-box;
    container-type: size;
    display: flex;
    flex: 1;
    min-height: 0;
    padding: calc(var(--space-200) + var(--control-height-300) + var(--space-200)) var(--space-300)
      var(--space-300);
  }

  .media.with-notice {
    padding-block-start: calc(
      var(--space-200) + var(--control-height-300) + var(--space-400) + var(--notice-height)
    );
  }

  .media.locked {
    padding-block-end: calc(
      var(--control-height-500) + var(--space-150) * 3 + var(--border-width) * 2 +
        var(--space-300) * 2 + var(--space-500)
    );
  }

  .media.native-video {
    padding-block-end: max(
      var(--dock-height),
      calc(
        var(--control-height-500) + var(--space-150) * 2 + var(--border-width) * 2 +
          var(--space-300) * 2
      )
    );
  }

  .resting .media.native-video {
    padding-block-end: var(--space-300);
  }

  .failed {
    display: flex;
    flex: 1;
  }

  .failed > :global(.empty-state) {
    flex: 1;
  }

  .failed-help {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-200);
    grid-column: 1 / -1;
    justify-content: center;
  }

  .empty {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: auto;
  }

  .waiting {
    align-items: center;
    display: flex;
    flex-direction: column;
    gap: var(--space-200);
  }

  .waiting p {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-body);
    margin: 0;
  }

  .focus {
    display: flex;
    flex: 1;
    gap: var(--space-200);
    min-height: 0;
    min-width: 0;
  }

  .main {
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;
    position: relative;
  }

  /* Physical bottom-right, clear of the tile tag and the resting indicators on the left. */
  .speakers {
    display: flex;
    flex-direction: column;
    gap: var(--space-100);
    inset: auto var(--space-200) var(--space-200) auto;
    list-style: none;
    margin: 0;
    max-inline-size: min(14rem, 40%);
    padding: 0;
    pointer-events: none;
    position: absolute;
  }

  /* Native video paints over the WebView, so the speakers get their own row below it. */
  .native-video .main:has(> .speakers) {
    flex-direction: column;
  }

  .native-video .speakers {
    flex-direction: row;
    max-inline-size: none;
    min-block-size: var(--control-height-300);
    overflow: hidden;
    position: static;
  }

  .speakers li {
    align-items: center;
    backdrop-filter: blur(0.5rem);
    background: var(--call-tile-scrim);
    border-radius: var(--radii-pill);
    box-shadow: inset 0 0 0 0.125rem var(--success-main);
    color: var(--picker-white);
    display: flex;
    font-size: var(--font-size-small);
    font-weight: var(--font-weight-medium);
    gap: var(--space-100);
    padding-block: var(--space-050);
    padding-inline: var(--space-050) var(--space-200);
  }

  .speaker-name {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .featured {
    display: flex;
    flex: 1;
    list-style: none;
    margin: 0;
    min-height: 0;
    min-width: 0;
    padding: 0;
  }

  .featured > :global(.tile) {
    flex: 1;
  }

  .featured.several {
    flex-wrap: wrap;
    gap: var(--grid-gap);
    place-content: center;
  }

  .featured.several > :global(.tile) {
    aspect-ratio: 16 / 9;
    flex: none;
    inline-size: var(--tile-width);
  }

  .strip {
    display: flex;
    flex: 0 0 clamp(8rem, 20%, 15rem);
    flex-direction: column;
    gap: var(--space-200);
    list-style: none;
    margin: 0;
    overflow-y: auto;
    padding: 0;
    scroll-snap-type: y proximity;
    scrollbar-width: thin;
  }

  .strip:global([data-overflow='true']) {
    mask-image: linear-gradient(to bottom, black calc(100% - var(--space-700)), transparent);
    padding-block-end: var(--space-700);
  }

  .strip > :global(.tile) {
    aspect-ratio: 16 / 9;
    flex: none;
    scroll-snap-align: start;
  }

  @container (aspect-ratio < 1.1) {
    .focus {
      flex-direction: column;
    }

    .strip {
      flex: 0 0 clamp(4.5rem, 22%, 8rem);
      flex-direction: row;
      overflow: auto hidden;
      scroll-snap-type: x proximity;
    }

    .strip:global([data-overflow='true']) {
      mask-image: linear-gradient(to right, black calc(100% - var(--space-800)), transparent);
      padding-block-end: 0;
      padding-inline-end: var(--space-800);
    }

    .strip > :global(.tile) {
      block-size: 100%;
    }
  }

  .indicators {
    display: flex;
    gap: var(--space-100);
    inset: auto auto var(--space-300) var(--space-300);
    position: absolute;
    z-index: 2;
  }

  .indicator {
    align-items: center;
    border-radius: var(--radii-pill);
    display: inline-flex;
    height: var(--control-height-300);
    justify-content: center;
    width: var(--control-height-300);
  }

  .indicator :global(svg) {
    height: var(--size-x200);
    width: var(--size-x200);
  }

  .indicator.off {
    background: var(--crit-container);
    box-shadow: inset 0 0 0 var(--border-width) var(--crit-main);
    color: var(--crit-on-container);
  }

  .indicator.live {
    background: var(--primary-main);
    color: var(--primary-on-main);
  }

  .dock {
    align-items: center;
    container: call-dock / inline-size;
    display: flex;
    flex-direction: column;
    gap: var(--space-150);
    inset: auto 0 0;
    justify-content: center;
    padding: var(--space-300);
    pointer-events: none;
    position: absolute;
    z-index: 2;
  }

  .securing {
    color: var(--surface-var-on-container);
    font-size: var(--font-size-small);
    margin: 0;
    order: -1;
  }

  .expanded .dock {
    margin-block-end: var(--safe-bottom);
  }

  .resting .top {
    translate: 0 -0.5rem;
  }

  .resting .dock {
    translate: 0 0.5rem;
  }

  @supports not (color: color-mix(in srgb, black, white)) {
    .live-dot {
      box-shadow: 0 0 0 0.1875rem var(--success-main);
    }

    .live-dot.reconnecting {
      box-shadow: 0 0 0 0.1875rem var(--warn-main);
    }

    .live-dot.failed {
      box-shadow: 0 0 0 0.1875rem var(--crit-main);
    }
  }
</style>
