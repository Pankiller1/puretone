import { createPinia, setActivePinia } from 'pinia';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { echoSystem } from '@/native/echoSystem';
import { useSettingsStore } from '@/stores/settings';

describe('Desktop sidebar visibility persistence', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('restores hidden built-in items and plugin pin state from settings.v1 on hydrate', async () => {
    setActivePinia(createPinia());
    vi.spyOn(echoSystem, 'kvGetJson').mockResolvedValueOnce({
      desktopHiddenSidebarItems: ['rankings', 'new-songs', 'home'],
      desktopPinnedPluginIds: ['ext-pinned'],
      desktopUnpinnedPluginIds: ['ext-unpinned'],
    } as any);
    const setSpy = vi.spyOn(echoSystem, 'kvSetJson').mockResolvedValue();

    const settings = useSettingsStore();
    await settings.hydrate();

    expect(settings.isDesktopSidebarItemVisible('home')).toBe(true);
    expect(settings.isDesktopSidebarItemVisible('rankings')).toBe(false);
    expect(settings.isDesktopSidebarItemVisible('new-songs')).toBe(false);
    expect(settings.desktopHiddenSidebarItems).toEqual(['rankings', 'new-songs']);
    expect(settings.desktopPinnedPluginIds).toEqual(['ext-pinned']);
    expect(settings.desktopUnpinnedPluginIds).toEqual(['ext-unpinned']);
    expect(settings.isDesktopPluginPinnedToSidebar({ id: 'ext-pinned', presentation: 'sheet' })).toBe(true);

    // Hydrate must not wipe the saved sidebar state back to defaults.
    const snapshot = setSpy.mock.calls.at(-1)?.[1] as any;
    expect(snapshot.desktopHiddenSidebarItems).toEqual(['rankings', 'new-songs']);
    expect(snapshot.desktopPinnedPluginIds).toEqual(['ext-pinned']);
    expect(snapshot.desktopUnpinnedPluginIds).toEqual(['ext-unpinned']);
  });

  it('persists toggled sidebar items and keeps them hidden after a fresh store hydrate', async () => {
    setActivePinia(createPinia());
    vi.spyOn(echoSystem, 'kvGetJson').mockResolvedValueOnce({} as any);
    const setSpy = vi.spyOn(echoSystem, 'kvSetJson').mockResolvedValue();

    const settings = useSettingsStore();
    await settings.hydrate();
    settings.toggleDesktopSidebarItem('rankings');
    settings.toggleDesktopSidebarItem('new-songs');

    const lastSnapshot = setSpy.mock.calls.at(-1)?.[1] as any;
    expect(lastSnapshot.desktopHiddenSidebarItems).toEqual(['rankings', 'new-songs']);

    setActivePinia(createPinia());
    vi.spyOn(echoSystem, 'kvGetJson').mockResolvedValueOnce(lastSnapshot);
    const reopened = useSettingsStore();
    await reopened.hydrate();
    expect(reopened.isDesktopSidebarItemVisible('rankings')).toBe(false);
    expect(reopened.isDesktopSidebarItemVisible('new-songs')).toBe(false);
  });
});
