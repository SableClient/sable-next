<script lang="ts">
  interface Props {
    latitude: number | null;
    longitude: number | null;
    accuracy?: { radius: number } | null;
    onCenter?: (latitude: number, longitude: number, zoom: number) => void;
  }

  let { latitude, longitude, accuracy = null, onCenter }: Props = $props();
</script>

<output data-testid="map-center">{latitude},{longitude}</output>
<output data-testid="map-accuracy">{accuracy?.radius ?? ''}</output>
<button type="button" onclick={() => onCenter?.(48.8584, 2.2945, 16)}>pan</button>
<button type="button" onclick={() => onCenter?.(48.8586, 2.2946, 16)}>nudge</button>
<button type="button" onclick={() => onCenter?.(51.5, -0.12, 16)}>pan again</button>
<button type="button" onclick={() => onCenter?.(48.8584, 2.2945, 4)}>zoom out</button>
