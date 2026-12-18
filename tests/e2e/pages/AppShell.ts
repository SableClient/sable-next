import { expect, type Locator, type Page } from '@playwright/test';

import en from '../../../src/locales/en.json' with { type: 'json' };

export const COLD_BOOT_TIMEOUT = 45_000;

export function roomPath(roomId: string): string {
  return `/rooms/${encodeURIComponent(roomId)}`;
}

export class AppShell {
  readonly primaryNavigation: Locator;
  readonly quickTools: Locator;
  readonly mobileQuickTools: Locator;
  readonly startupStatus: Locator;
  readonly startupHeading: Locator;
  readonly backToRooms: Locator;
  readonly roomListDrawer: Locator;
  readonly resizeRooms: Locator;
  readonly composer: Locator;
  readonly sendMessage: Locator;
  readonly createRoomName: Locator;
  readonly createRoomSubmit: Locator;
  readonly closeSettings: Locator;

  constructor(private readonly page: Page) {
    this.primaryNavigation = page.getByRole('navigation', { name: 'Primary navigation' });
    this.quickTools = page.getByRole('navigation', { name: 'Quick tools' });
    this.mobileQuickTools = page
      .locator('.navigation-panel')
      .getByRole('navigation', { name: 'Quick tools' });
    // Scoped to the page: root-layout banners are live regions too.
    this.startupStatus = page.getByRole('main').getByRole('status');
    this.startupHeading = page.getByRole('heading', { name: 'Starting Sable' });
    this.backToRooms = page.getByRole('button', { name: 'Back to rooms' });
    this.roomListDrawer = page.locator('#drawer-toggle');
    this.resizeRooms = page.getByRole('slider', { name: 'Resize rooms' });
    this.composer = page.getByRole('combobox', { name: en.timeline.messagePlaceholder });
    this.sendMessage = page.getByRole('button', { name: 'Send message' });
    this.createRoomName = page.getByLabel('Name');
    this.createRoomSubmit = page
      .locator('#main-content')
      .getByRole('button', { name: 'Create room', exact: true });
    this.closeSettings = page
      .getByRole('dialog')
      .getByRole('button', { name: 'Close', exact: true });
  }

  async openRooms(): Promise<void> {
    await this.page.goto('/rooms');
  }

  async openInbox(): Promise<void> {
    await this.page.goto('/inbox');
  }

  async openBookmarks(): Promise<void> {
    await this.page.goto('/bookmarks');
  }

  async openCreateRoom(): Promise<void> {
    await this.page.goto('/create-room');
  }

  async createRoom(
    name: string,
    {
      kind = 'Room',
      parentSpace,
    }: { kind?: 'Room' | 'Space' | 'Voice room'; parentSpace?: string } = {}
  ): Promise<string> {
    await this.openCreateRoom();
    await this.createRoomName.fill(name);
    if (kind !== 'Room') await this.page.getByRole('radio', { name: kind, exact: true }).click();
    if (parentSpace !== undefined) {
      await this.page.getByRole('combobox', { name: 'Add to space' }).click();
      await this.page.getByRole('option', { name: parentSpace, exact: true }).click();
    }
    await this.createRoomSubmit.click();
    await expect(this.page).toHaveURL(/\/(rooms|space)\/[^/]+/, { timeout: COLD_BOOT_TIMEOUT });
    return this.currentRoomId();
  }

  currentRoomId(): string {
    const path = new URL(this.page.url()).pathname;
    const segment = path.split('/').filter(Boolean).at(-1);
    if (segment === undefined) throw new Error(`no room id in ${path}`);
    return decodeURIComponent(segment);
  }

  async openRoom(roomId: string, { settled = true } = {}): Promise<void> {
    await this.page.goto(roomPath(roomId));
    if (settled) await this.awaitTimelineSettled();
  }

  async openRoomShowing(roomId: string, target: Locator): Promise<void> {
    await expect(async () => {
      await this.openRoom(roomId);
      await expect(target).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 45_000 });
  }

  async openPermalink(roomId: string, eventId: string): Promise<void> {
    await this.page.goto(
      `/rooms/${encodeURIComponent(roomId)}?event=${encodeURIComponent(eventId)}`
    );
    await this.awaitTimelineSettled();
  }

  private async awaitTimelineSettled(): Promise<void> {
    await expect(this.page.locator('.timeline-viewport:not(.initial)')).toBeVisible({
      timeout: COLD_BOOT_TIMEOUT,
    });
  }

  /** The `/to/...` funnel external links and notifications go through. */
  async openMatrixToLink(roomId: string, eventId?: string): Promise<void> {
    const fragment = eventId
      ? `${encodeURIComponent(roomId)}/${encodeURIComponent(eventId)}`
      : encodeURIComponent(roomId);
    await this.page.goto(`/to/${fragment}`);
  }

  landingLink(): Locator {
    return this.primaryNavigation.getByRole('treeitem', { name: 'Rooms outside spaces' });
  }

  roomLink(name: string): Locator {
    return this.page.getByRole('treeitem', { name });
  }

  roomHeading(name: string): Locator {
    return this.page.getByRole('heading', { name });
  }

  async openRoomFromList(name: string): Promise<void> {
    await this.roomLink(name).or(this.backToRooms).first().waitFor();
    if (
      (await this.backToRooms.isVisible()) &&
      (await this.roomListDrawer.getAttribute('aria-pressed')) === 'false'
    ) {
      await this.backToRooms.click();
      await expect(this.roomListDrawer).toHaveAttribute('aria-pressed', 'true');
    }
    await this.roomLink(name).click();
  }
}
