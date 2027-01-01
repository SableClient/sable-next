<script module lang="ts">
  /* "Always pay the one" is a reference to mtg, "We do what we must because we can" is a reference to portal, "Never show fear no matter the odds" & "It's time to change the world! are references to Deadlock, the rest should be mostly obvious, please note reference additions here */
  const PHRASES = [
    '(=^・ω・^=)',
    '90% bug free!',
    ':3',
    ':longfire:',
    '@Erwan please fix!',
    'Actually spec compliant.',
    'Alba gu bràth!',
    'All eyes on Congo!',
    'Always pay the one.',
    'At least 83% stable.',
    'Behold, sable!',
    'Black lives matter!',
    'Cofiwch Dryweryn',
    "Erwan's probably fixed it.",
    'Free Palestine!',
    'Is presence fixed yet?',
    "It's always state resets.",
    "It's time to change the world!",
    'May contain nuts!',
    'NP is not in P!',
    'Never show fear, no matter the odds!',
    "NixOS doesn't fix this",
    "Oh no! Our Sable! It's broken!",
    'OwO',
    'Plural Liberation!',
    'Reticulating splines.',
    'Rocket science degree not required.',
    'Slava Ukraini!',
    'Something unapawlegeticly furry.',
    'Tiocfaidh ár lá!',
    'Trans rights are human rights!',
    'Unable to decrypt splash text.',
    'UwU',
    'Viva Cuba libre!',
    'We can send invites!',
    'We do what we must because we can.',
    "We're not just a JSON debugger.",
    'Welcome to mtarix™',
    "You wouldn't download a ram stick.",
  ];

  const splashPhrase = PHRASES[Math.floor(Math.random() * PHRASES.length)];
</script>

<script lang="ts">
  import type { CoreClient } from '#lib/core/client.svelte.js';
  import { i18n } from '#lib/i18n.js';
  import Button from '#lib/ui/primitives/Button.svelte';
  import Spinner from '#lib/ui/primitives/Spinner.svelte';

  let { core, animal }: { core: CoreClient; animal: string | null } = $props();
</script>

{#if core.status === 'error'}
  <main class="app-status" aria-labelledby="app-status-title">
    <div class="app-status-card" role="alert">
      <h1 id="app-status-title">{i18n.t('app.unableToStart')}</h1>
      <p>{i18n.t('app.startFailed')}</p>
      <Button onclick={() => void core.start()}>{i18n.t('common.tryAgain')}</Button>
    </div>
  </main>
{:else}
  <main class="app-status" aria-labelledby="app-status-title" aria-busy="true">
    <div class="app-status-card" role="status">
      <Spinner />
      <h1 id="app-status-title">
        {animal ? i18n.t('app.pettingAnimal', { animal }) : i18n.t('common.startingSable')}
      </h1>
      <small aria-hidden="true" id="app-splash-text">
        {splashPhrase}
      </small>
      {#if core.slowStart}
        <p>{i18n.t('app.startSlow')}</p>
        <Button onclick={() => void core.retryStart()}>{i18n.t('common.tryAgain')}</Button>
      {/if}
    </div>
  </main>
{/if}

<style>
  .app-status {
    align-items: center;
    background: var(--surface-container);
    box-sizing: border-box;
    color: var(--surface-on-container);
    display: flex;
    justify-content: center;
    min-height: 100dvh;
    padding: var(--space-700) var(--space-600);
  }

  .app-status-card {
    align-items: center;
    background: var(--bg-container);
    border: var(--border-width) solid var(--bg-container-line);
    border-radius: var(--radius);
    box-shadow: var(--shadow-dialog);
    box-sizing: border-box;
    color: var(--bg-on-container);
    display: flex;
    flex-direction: column;
    gap: var(--space-400);
    max-width: 28rem;
    padding: var(--space-700);
    text-align: center;
    width: 100%;
  }

  .app-status-card h1,
  .app-status-card p {
    margin: 0;
  }

  .app-status-card h1 {
    font-size: var(--font-size-heading);
  }

  .app-status-card p {
    color: var(--surface-var-on-container);
    line-height: var(--line-height-body);
  }

  .app-status-card :global(.btn) {
    min-width: 8rem;
  }
</style>
