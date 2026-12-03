// Scripted transport, because the sizes under test come from the event's own
// dimensions and a real room cannot be made to carry a 200x6000 picture on cue.

import type { Page } from '@playwright/test';

import { expect, test, SIGNED_OUT } from './fixtures/test';
import { linkPreview, timelineItem } from './fixtures/timeline-items';
import { quietFor, NEGATIVE_SETTLE_MS } from './fixtures/settle';

test.use({ storageState: SIGNED_OUT, hasTouch: true });

const NARROW = { width: 390, height: 800 };
const MEDIA_LOADED = { timeout: 15_000 };
const MEDIA_MAX_PX = 400;
const MEDIA_MIN_PX = 128;

function picture(width: number, height: number) {
  return {
    ...timelineItem('media-probe', 'probe'),
    content: {
      kind: 'image',
      filename: 'shot.png',
      caption: null,
      html: null,
      source: 'mxc://example.test/history-image',
      mime: 'image/png',
      width,
      height,
      size: null,
      blurhash: null,
      spoiler: null,
    },
  };
}

function undecodablePicture() {
  const item = picture(800, 600);
  return {
    ...item,
    content: {
      ...item.content,
      source: 'mxc://example.test/undecodable-shot',
    },
  };
}

for (const mobile of [false, true]) {
  test(`image spoilers blur and reveal without opening the viewer${mobile ? ' on mobile' : ''}`, async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }, testInfo) => {
    await installRoomCore('ready');
    await page.setViewportSize(mobile ? NARROW : { width: 1280, height: 900 });
    await app.openRooms();
    await app.openRoomFromList('General');
    await timeline.expectRevealed();
    const photo = picture(800, 600);
    await core.setTimelineItemById(await core.subscription(), 'general-19', {
      ...photo,
      content: {
        ...photo.content,
        source: JSON.stringify({ Plain: 'mxc://example.test/spoiler-preview' }),
        spoiler: 'Final scene',
      },
    });
    const media = timeline.container.locator('.spoilerable-media');
    await expect(media.locator('img')).toBeVisible(MEDIA_LOADED);
    await expect(media.locator('.media-image-visual')).toHaveCSS('filter', 'blur(44px)');
    const hiddenBox = await media.boundingBox();
    await page.screenshot({ path: testInfo.outputPath('spoiler-hidden.png') });

    const reveal = media.getByRole('button', { name: 'Reveal shot.png' });
    await reveal.focus();
    await reveal.press('Enter');
    await expect(media).not.toHaveClass(/spoilered/);
    await expect(page.getByRole('dialog', { name: 'Media viewer' })).toHaveCount(0);
    expect(await media.boundingBox()).toEqual(hiddenBox);

    await media.hover();
    await page.screenshot({ path: testInfo.outputPath('spoiler-revealed.png') });
    await media.getByRole('button', { name: 'Hide shot.png' }).click();
    await expect(media).toHaveClass(/spoilered/);
    await media.getByRole('button', { name: 'Reveal shot.png' }).click();
    await media.getByRole('button', { name: 'Open shot.png' }).click();
    await expect(page.getByRole('dialog', { name: 'Media viewer' })).toBeVisible();
    const viewer = page.getByRole('dialog', { name: 'Media viewer' });
    await expect(viewer.locator('.stage img')).toBeVisible(MEDIA_LOADED);
    await expect(viewer.locator('.stage img')).toHaveCSS('filter', 'none');
    await expect(viewer.locator('.media-image-spoiler')).toHaveCount(0);
    await viewer.getByRole('button', { name: 'More actions' }).click();
    await page.getByRole('menuitem', { name: 'Hide image', exact: true }).click();
    await expect(viewer.locator('.stage img')).toHaveCSS('filter', 'blur(44px)');
    await page.screenshot({ path: testInfo.outputPath('viewer-spoiler-hidden.png') });
    await viewer.getByRole('button', { name: 'Reveal shot.png' }).click();
    await expect(viewer.getByRole('img', { name: 'shot.png', exact: true })).toHaveCSS(
      'filter',
      'none'
    );
    await expect(viewer.locator('.media-image-spoiler')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('viewer-spoiler-revealed.png') });
  });

  test(`inline and link-preview images can be hidden${mobile ? ' on mobile' : ''}`, async ({
    page,
    app,
    timeline,
    core,
    installRoomCore,
  }, testInfo) => {
    await installRoomCore('ready');
    await page.addInitScript(() => {
      localStorage.setItem(
        'sable-preferences',
        JSON.stringify({ urlPreviews: true, encryptedUrlPreviews: true })
      );
    });
    await page.setViewportSize(mobile ? NARROW : { width: 1280, height: 900 });
    await app.openRooms();
    await app.openRoomFromList('General');
    await timeline.expectRevealed();
    const message = timelineItem('inline-probe', 'Photo and link');
    const html =
      '<p><img src="mxc://example.test/spoiler-preview-inline" alt="Landscape"></p><p><a href="https://example.org/landscape">Landscape link</a></p>';
    await core.setTimelineItemById(await core.subscription(), 'general-19', {
      ...message,
      content: { ...message.content, html },
      bundled_link_previews: [
        linkPreview('https://example.org/landscape', {
          title: 'Landscape',
          site_name: 'Example',
          image: 'mxc://example.test/spoiler-preview-link',
          image_width: 800,
          image_height: 600,
          image_mime: 'image/png',
        }),
      ],
    });
    for (const selector of ['.inline-image', '.link-preview-image']) {
      const media = timeline.container.locator(selector);
      await expect(media.locator('img')).toBeVisible(MEDIA_LOADED);
      await media.hover();
      await media.getByRole('button', { name: 'Hide image' }).click();
      await expect(media).toHaveClass(/spoilered/);
      await expect(media.getByRole('button', { name: 'Reveal image' })).toBeVisible();
    }
    await page.screenshot({ path: testInfo.outputPath('inline-link-hidden.png') });
    await expect(page.getByRole('dialog', { name: 'Media viewer' })).toHaveCount(0);
    for (const selector of ['.inline-image', '.link-preview-image']) {
      const media = timeline.container.locator(selector);
      await media.getByRole('button', { name: 'Reveal image' }).click();
      await expect(media).not.toHaveClass(/spoilered/);
    }
    await page.screenshot({ path: testInfo.outputPath('inline-link-revealed.png') });
  });
}

function mediaBox(page: Page, selector = '.media-image') {
  return page.evaluate((target: string) => {
    const node = document.querySelector(`.timeline-viewport ${target}`);
    const row = node?.closest('.item');
    const viewport = document.querySelector('.timeline-viewport .viewport');
    if (!node || !row || !viewport) throw new Error('missing media row');
    const box = node.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      row: row.getBoundingClientRect().width,
      sideways: viewport.scrollWidth - viewport.clientWidth,
    };
  }, selector);
}

async function bubbleLayout(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('sable-preferences', JSON.stringify({ layout: 'bubble' }));
  });
}

test('a captionless picture fills its bubble on mobile rather than collapsing', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await bubbleLayout(page);
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', picture(1000, 400));
  await expect(timeline.image.first().locator('img')).toBeVisible(MEDIA_LOADED);

  const box = await mediaBox(page);
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width).toBeLessThanOrEqual(box.row);
  expect(box.sideways).toBe(0);
});

test('a very tall picture keeps a usable width and a bounded height on mobile', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', picture(200, 6000));
  await expect(timeline.image.first().locator('img')).toBeVisible(MEDIA_LOADED);

  const box = await mediaBox(page);
  expect(box.width).toBeCloseTo(MEDIA_MIN_PX, 0);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
  expect(box.sideways).toBe(0);
});

test('a very tall GIF is scaled to fit rather than cropped on mobile', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  const gif = picture(200, 2000);
  await core.setTimelineItemById(await core.subscription(), 'general-19', {
    ...gif,
    content: { ...gif.content, mime: 'image/gif' },
  });
  await expect(timeline.image.first()).toBeVisible();

  const box = await mediaBox(page);
  expect(box.width / box.height).toBeCloseTo(200 / 2000, 2);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
});

test('an ordinary portrait keeps its shape on mobile', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', picture(600, 900));
  await expect(timeline.image.first().locator('img')).toBeVisible(MEDIA_LOADED);

  const box = await mediaBox(page);
  expect(box.width / box.height).toBeCloseTo(600 / 900, 2);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
  expect(box.sideways).toBe(0);
});

test('a gallery in a bubble sets two pictures side by side within its row on mobile', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await bubbleLayout(page);
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', {
    ...picture(800, 600),
    content: {
      kind: 'gallery',
      body: '',
      html: '',
      items: [
        {
          kind: 'image',
          filename: 'one',
          caption: null,
          source: JSON.stringify({ Plain: 'mxc://example.test/history-image' }),
          mime: 'image/png',
          width: 800,
          height: 600,
          size: null,
          blurhash: null,
          thumbnail: null,
          spoiler: null,
        },
        {
          kind: 'image',
          filename: 'two',
          caption: null,
          source: JSON.stringify({ Plain: 'mxc://example.test/wide-history-image' }),
          mime: 'image/png',
          width: 1000,
          height: 400,
          size: null,
          blurhash: null,
          thumbnail: null,
          spoiler: null,
        },
      ],
    },
  });
  await expect(timeline.image.first().locator('img')).toBeVisible(MEDIA_LOADED);

  const box = await mediaBox(page, '.gallery');
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width).toBeLessThanOrEqual(box.row);
  expect(box.sideways).toBe(0);

  const cells = await page.locator('.timeline-viewport .gallery .cell').evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top } = node.getBoundingClientRect();
      return { left, right, top };
    })
  );
  expect(cells).toHaveLength(2);
  expect(cells[1]?.top).toBeCloseTo(cells[0]?.top ?? 0, 0);
  expect(cells[1]?.left ?? 0).toBeGreaterThanOrEqual(cells[0]?.right ?? Infinity);
});

test('a gallery keeps two columns on desktop', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await page.setViewportSize({ width: 1280, height: 900 });
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', {
    ...picture(800, 600),
    content: {
      kind: 'gallery',
      body: '',
      html: '',
      items: ['one', 'two'].map((filename) => ({
        kind: 'image',
        filename,
        caption: null,
        source: JSON.stringify({ Plain: 'mxc://example.test/history-image' }),
        mime: 'image/png',
        width: 800,
        height: 600,
        size: null,
        blurhash: null,
        thumbnail: null,
        spoiler: null,
      })),
    },
  });
  await expect(timeline.image.first().locator('img')).toBeVisible(MEDIA_LOADED);

  const cells = await page
    .locator('.timeline-viewport .gallery .cell')
    .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top));
  expect(cells).toHaveLength(2);
  expect(cells[1]).toBeCloseTo(cells[0] ?? 0, 0);
});

test('a gallery of files gives each file its own row on desktop', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await page.setViewportSize({ width: 1280, height: 900 });
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', {
    ...picture(800, 600),
    content: {
      kind: 'gallery',
      body: '',
      html: '',
      items: ['no-rounded-edges.sable.css', 'hack-nerd.sable.css'].map((filename) => ({
        kind: 'file',
        filename,
        caption: null,
        source: JSON.stringify({ Plain: 'mxc://example.test/history-image' }),
        mime: 'text/css',
        size: 221,
      })),
    },
  });

  const cells = page.locator('.timeline-viewport .gallery .cell');
  await expect(cells).toHaveCount(2);
  const boxes = await cells.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return { left, right, top, bottom };
    })
  );
  expect(boxes[1]?.left).toBeCloseTo(boxes[0]?.left ?? 0, 0);
  expect(boxes[1]?.top ?? 0).toBeGreaterThanOrEqual(boxes[0]?.bottom ?? Infinity);
});

test('a pdf in a gallery opens in the viewer', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', {
    ...picture(800, 600),
    content: {
      kind: 'gallery',
      body: '',
      html: '',
      items: [
        {
          kind: 'image',
          filename: 'one',
          caption: null,
          source: JSON.stringify({ Plain: 'mxc://example.test/history-image' }),
          mime: 'image/png',
          width: 800,
          height: 600,
          size: null,
          blurhash: null,
          thumbnail: null,
          spoiler: null,
        },
        {
          kind: 'file',
          filename: 'report.pdf',
          caption: null,
          source: JSON.stringify({ Plain: 'mxc://example.test/report.pdf' }),
          mime: 'application/pdf',
          size: null,
        },
      ],
    },
  });

  await page.getByRole('button', { name: 'Open report.pdf' }).click();

  const viewer = page.getByRole('dialog');
  await expect(viewer.getByRole('img', { name: 'report.pdf, page 1 of 1' })).toBeVisible();
  await expect(viewer.locator('.pdf-error')).toHaveCount(0);
});

test('a video in a bubble fills its bubble on mobile', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await bubbleLayout(page);
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', {
    ...picture(1920, 1080),
    content: {
      kind: 'video',
      filename: 'clip.mp4',
      caption: null,
      html: null,
      source: JSON.stringify({ Plain: 'mxc://example.test/history-image' }),
      mime: 'video/mp4',
      width: 1920,
      height: 1080,
      blurhash: null,
      spoiler: null,
    },
  });
  await expect(page.locator('.timeline-viewport .media-frame')).toBeVisible();

  const box = await mediaBox(page, '.media-frame');
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width).toBeLessThanOrEqual(box.row);
  expect(box.sideways).toBe(0);
});

test('a picture is capped and its bubble hugs it once the column is wider than the cap', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await bubbleLayout(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', picture(1600, 900));
  await expect(timeline.image.first().locator('img')).toBeVisible(MEDIA_LOADED);

  const box = await mediaBox(page);
  const bubble = await mediaBox(page, '.content-bubble');
  expect(box.width).toBeCloseTo(MEDIA_MAX_PX, 0);
  expect(bubble.width).toBeLessThan(box.row);
  expect(box.sideways).toBe(0);
});

function portraitVideo() {
  return {
    ...timelineItem('media-probe', 'probe'),
    content: {
      kind: 'video',
      filename: 'clip.mp4',
      caption: null,
      html: null,
      source: JSON.stringify({ Plain: 'mxc://example.test/history-image' }),
      mime: 'video/mp4',
      width: 600,
      height: 900,
      blurhash: null,
      spoiler: null,
    },
  };
}

test('a portrait video is bounded like a portrait picture on mobile', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', portraitVideo());
  await expect(page.locator('.timeline-viewport .media-frame')).toBeVisible();

  const box = await mediaBox(page, '.media-frame');
  expect(box.width / box.height).toBeCloseTo(600 / 900, 2);
  expect(box.height).toBeLessThanOrEqual(MEDIA_MAX_PX + 1);
  expect(box.sideways).toBe(0);
});

test('a video with read receipts keeps its box on mobile', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await page.setViewportSize(NARROW);
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', {
    ...portraitVideo(),
    read_by: ['@bob:example.test'],
  });
  await expect(page.locator('.timeline-viewport .receipt-tail')).toHaveCount(1);

  const box = await mediaBox(page, '.media-frame');
  expect(box.width).toBeGreaterThan(MEDIA_MIN_PX);
  expect(box.width / box.height).toBeCloseTo(600 / 900, 2);
  expect(box.sideways).toBe(0);
});

// `estimateRowSize` reserves one box for both kinds.
test('a video takes the same box as the picture it shares dimensions with', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('delayed_media');
  await page.setViewportSize({ width: 1280, height: 900 });
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  const subscription = await core.subscription();
  await core.setTimelineItemById(subscription, 'general-19', picture(600, 900));
  await expect(timeline.image.first().locator('img')).toBeVisible(MEDIA_LOADED);
  const asPicture = await mediaBox(page, '.media-image');

  await core.setTimelineItemById(subscription, 'media-probe', portraitVideo());
  await expect(page.locator('.timeline-viewport .media-frame')).toBeVisible();
  const asVideo = await mediaBox(page, '.media-frame');

  expect(asVideo.width).toBeCloseTo(asPicture.width, 0);
  expect(asVideo.height).toBeCloseTo(asPicture.height, 0);
  expect(asVideo.sideways).toBe(0);
});

test('a picture that will not decode falls back to the original once, then stops asking', async ({
  page,
  app,
  timeline,
  core,
  installRoomCore,
}) => {
  await installRoomCore('ready');
  await app.openRooms();
  await app.openRoomFromList('General');
  await timeline.expectRevealed();
  await core.setTimelineItemById(await core.subscription(), 'general-19', undecodablePicture());
  const media = timeline.image.first();

  await expect(media).toContainText('Media unavailable');
  const fetches = await core.mediaFetches();
  expect(fetches.at(-1)).toBe('fetch_media 0x0');
  // The original gets its first load and both display recovery steps.
  expect(fetches.filter((fetch) => fetch === 'fetch_media 0x0')).toHaveLength(3);

  await quietFor(page, NEGATIVE_SETTLE_MS * 6);
  expect(await core.mediaFetches()).toEqual(fetches);
  await expect(media.locator('img')).toHaveCount(0);

  await media.getByRole('button', { name: 'Retry' }).click();
  await expect.poll(() => core.commands()).toContain('forget_media');
  await expect.poll(async () => (await core.mediaFetches()).length).toBeGreaterThan(fetches.length);
});

test('square article previews use thumbnails while landscape previews stay large', async ({
  page,
  app,
  core,
  timeline,
  installRoomCore,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'sable-preferences',
      JSON.stringify({ urlPreviews: true, encryptedUrlPreviews: true })
    );
  });
  await installRoomCore('ready');
  await app.openRoom('!room:example.test');
  await timeline.expectRevealed();
  const subscription = await core.subscription();
  const row = page.locator('[data-item-id="general-19"]');
  for (const [width, height, thumbnail] of [
    [400, 400, true],
    [300, 600, true],
    [1200, 630, false],
  ] as const) {
    await core.setTimelineItemById(subscription, 'general-19', {
      ...timelineItem('general-19', 'https://example.test/article'),
      bundled_link_previews: [
        linkPreview('https://example.test/article', {
          title: 'Article title',
          description: 'Article description',
          site_name: 'Example',
          image: 'mxc://example.test/preview',
          image_mime: 'image/png',
          image_width: width,
          image_height: height,
        }),
      ],
    });
    const image = row.locator('.link-preview-image');
    await expect(image).toBeVisible();
    const box = await image.boundingBox();
    if (!box) throw new Error('Preview image is not laid out');
    if (thumbnail) {
      expect(box.width).toBeLessThanOrEqual(80);
      expect(box.height).toBeLessThanOrEqual(80);
    } else {
      expect(box.width).toBeGreaterThan(200);
    }
    await expect(row.getByRole('link', { name: 'Article title' })).toBeVisible();
  }
});
