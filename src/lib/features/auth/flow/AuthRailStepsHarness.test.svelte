<script lang="ts">
  import IconContext from 'phosphor-svelte/lib/IconContext';
  import AuthPage from '../shared/AuthPage.svelte';
  import AuthRail from './AuthRail.svelte';
  import AuthStageCard from './AuthStageCard.svelte';

  let { activeIndex = 1 }: { activeIndex?: number } = $props();
  const steps = ['Profile', 'Notifications', 'Appearance'];
</script>

<IconContext values={{ 'aria-hidden': true }}>
  <AuthPage hasLoggedInBefore={false}>
    <AuthRail
      {activeIndex}
      total={steps.length}
      canBack={activeIndex > 0}
      canForward={activeIndex < steps.length - 1}
      onBack={() => (activeIndex -= 1)}
      onForward={() => (activeIndex += 1)}
      progress="Step {activeIndex + 1} of {steps.length}"
    >
      {#each steps as step, index (step)}
        <AuthStageCard
          active={activeIndex === index}
          before={index < activeIndex}
          after={index > activeIndex}
          reachable={index <= activeIndex}
          onActivate={() => (activeIndex = index)}
        >
          <h2>{step}</h2>
          <p>{'Enough text to make the card taller than the screen. '.repeat(40)}</p>
        </AuthStageCard>
      {/each}
    </AuthRail>
  </AuthPage>
</IconContext>
