<script lang="ts">
  import { untrack } from 'svelte';
  import L from 'leaflet';
  import 'leaflet/dist/leaflet.css';

  import { i18n } from '#lib/i18n.js';
  import { TILE_ATTRIBUTION, tileUrl } from '#lib/platform/map-tiles.js';

  type Accuracy = { latitude: number; longitude: number; radius: number };

  interface Props {
    latitude: number | null;
    longitude: number | null;
    label?: string;
    zoom?: number;
    accuracy?: Accuracy | null;
    /** The pin stays at the centre and the map moves under it, reporting where it settles. */
    onCenter?: (latitude: number, longitude: number, zoom: number) => void;
  }

  let { latitude, longitude, label = '', zoom = 16, accuracy = null, onCenter }: Props = $props();
  let moving = $state(false);

  const SETTLE_MS = 250;

  const pinIcon = L.divIcon({
    className: 'location-marker',
    html: '<svg viewBox="0 0 24 32" width="25" height="33" aria-hidden="true"><path d="M12 0a12 12 0 0 0-12 12c0 8.4 12 20 12 20s12-11.6 12-20A12 12 0 0 0 12 0Z"/><circle cx="12" cy="12" r="4.5"/></svg>',
    iconSize: [25, 33],
    iconAnchor: [12, 33],
  });

  function leaflet(node: HTMLDivElement) {
    const start = untrack<[number, number] | null>(() =>
      latitude === null || longitude === null ? null : [latitude, longitude]
    );
    const centering = untrack(() => onCenter !== undefined);

    const map = L.map(node, {
      attributionControl: true,
      keyboard: true,
      scrollWheelZoom: centering,
      zoomControl: !centering,
    }).setView(
      start ?? [20, 0],
      untrack(() => (start ? zoom : 2))
    );

    L.tileLayer(tileUrl(), {
      attribution: TILE_ATTRIBUTION,
      maxZoom: 19,
      // OSM requires a Referer.
      referrerPolicy: 'strict-origin',
    }).addTo(map);

    let resizing = false;
    let observer: ResizeObserver;

    if (centering) {
      // Pinch zooms on touch. Elsewhere the top edge belongs to the hint.
      if (!matchMedia('(pointer: coarse)').matches) {
        L.control.zoom({ position: 'bottomleft' }).addTo(map);
      }
      let settleTimer: ReturnType<typeof setTimeout> | undefined;
      map.on('movestart', () => {
        moving = true;
        clearTimeout(settleTimer);
      });
      // Held arrow keys end a move on every step, so wait for the map to rest.
      map.on('moveend', () => {
        moving = false;
        if (resizing) return;
        clearTimeout(settleTimer);
        settleTimer = setTimeout(() => {
          const center = map.getCenter().wrap();
          onCenter?.(center.lat, center.lng, map.getZoom());
        }, SETTLE_MS);
      });
      map.on('unload', () => clearTimeout(settleTimer));
      $effect(() => {
        if (latitude === null || longitude === null) return;
        const center = map.getCenter().wrap();
        if (Math.abs(center.lat - latitude) < 1e-6 && Math.abs(center.lng - longitude) < 1e-6) {
          return;
        }
        map.setView(
          [latitude, longitude],
          Math.max(
            map.getZoom(),
            untrack(() => zoom)
          )
        );
      });
      // A keyboard or rotation must not move the chosen point.
      observer = new ResizeObserver(() => {
        resizing = true;
        const center = map.getCenter();
        map.invalidateSize({ pan: false });
        map.setView(center, map.getZoom(), { animate: false });
        resizing = false;
      });
      let ring: L.Circle | null = null;
      let dot: L.CircleMarker | null = null;
      $effect(() => {
        ring?.remove();
        dot?.remove();
        ring = dot = null;
        if (accuracy === null) return;
        const at: [number, number] = [accuracy.latitude, accuracy.longitude];
        ring = L.circle(at, {
          radius: accuracy.radius,
          className: 'accuracy-ring',
          interactive: false,
        }).addTo(map);
        dot = L.circleMarker(at, {
          radius: 6,
          className: 'accuracy-dot',
          interactive: false,
        }).addTo(map);
      });
    } else {
      let marker: L.Marker | null = null;
      $effect(() => {
        if (latitude === null || longitude === null) {
          marker?.remove();
          marker = null;
          return;
        }

        const coordinates: [number, number] = [latitude, longitude];
        if (marker === null) {
          marker = L.marker(coordinates, {
            icon: pinIcon,
            alt: label,
            keyboard: false,
          }).addTo(map);
        } else {
          marker.setLatLng(coordinates);
        }

        marker.getElement()?.setAttribute('alt', label);
        map.panTo(coordinates, { animate: false });
      });
      observer = new ResizeObserver(() => map.invalidateSize({ pan: false }));
    }
    observer.observe(node);

    return () => {
      observer.disconnect();
      map.remove();
    };
  }
</script>

<div class="location-frame" class:centering={onCenter !== undefined}>
  <div
    class="location-map"
    role={onCenter ? 'application' : 'img'}
    aria-label={onCenter
      ? i18n.t('composer.locationCenterPickerAlt')
      : i18n.t('timeline.locationMapAlt', { label })}
    ontouchstart={(event) => event.stopPropagation()}
    {@attach leaflet}
  ></div>
  {#if onCenter && latitude !== null}
    <div class="center-pin location-marker" class:moving aria-hidden="true">
      <svg viewBox="0 0 24 32" width="30" height="40"
        ><path
          d="M12 0a12 12 0 0 0-12 12c0 8.4 12 20 12 20s12-11.6 12-20A12 12 0 0 0 12 0Z"
        /><circle cx="12" cy="12" r="4.5" /></svg
      >
    </div>
  {/if}
</div>

<style>
  .location-frame {
    position: relative;
  }

  .location-map {
    aspect-ratio: 3 / 2;
    background: var(--surface-container);
    border-radius: var(--radius);
    width: 100%;
    z-index: 0;
  }

  .centering .location-map {
    aspect-ratio: auto;
    height: 100%;
  }

  .centering {
    height: 100%;
  }

  .center-pin {
    inset-inline-start: 50%;
    pointer-events: none;
    position: absolute;
    top: 50%;
    transform: translate(-50%, -100%);
    transition: transform var(--motion-fast) var(--ease-smooth-out);
    z-index: 1;
  }

  .center-pin.moving {
    transform: translate(-50%, calc(-100% - var(--space-300)));
  }

  @media (prefers-reduced-motion: reduce) {
    .center-pin {
      transition: none;
    }
  }

  .location-frame :global(.location-marker svg) {
    fill: var(--primary-main);
  }

  .location-frame :global(.location-marker circle) {
    fill: var(--primary-on-main);
  }

  .location-map :global(.accuracy-ring) {
    fill: var(--primary-main);
    fill-opacity: 0.12;
    stroke: var(--primary-main);
    stroke-opacity: 0.4;
    stroke-width: 1;
  }

  .location-map :global(.accuracy-dot) {
    fill: var(--primary-main);
    fill-opacity: 1;
    stroke: var(--surface-container);
    stroke-width: 2;
  }

  .location-map :global(.leaflet-tile) {
    filter: saturate(0.45);
  }

  :global(:root.dark) .location-map :global(.leaflet-tile) {
    filter: invert(1) hue-rotate(180deg) brightness(0.9) contrast(0.85) saturate(0.35);
  }

  .location-map :global(.leaflet-container) {
    background: var(--surface-container);
    font: inherit;
  }

  .location-map :global(.leaflet-control-container) {
    inset: 0;
    position: absolute;
    transform: translateZ(0);
    z-index: 500;
  }

  .location-map :global(.leaflet-control-attribution) {
    background: var(--surface-container);
    color: var(--surface-on-container);
    font-size: var(--font-size-small);
  }

  .location-map :global(.leaflet-control-attribution a) {
    color: var(--primary-main);
  }
</style>
