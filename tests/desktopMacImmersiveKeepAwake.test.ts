import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { shouldKeepDesktopImmersiveStageScreenOn } from '@/utils/keepScreenOnPolicy';
import { useSettingsStore } from '@/stores/settings';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('macOS Desktop Immersive Stage Keep Screen Awake', () => {
  it('1. Policy only enables keep-awake for macOS desktop while switch is on, immersive stage is expanded and playing', () => {
    const base = {
      isMacDesktop: true,
      enabled: true,
      immersiveStageOpen: true,
      isPlaying: true,
    };
    expect(shouldKeepDesktopImmersiveStageScreenOn(base)).toBe(true);
    // Turning the settings switch off immediately disables keep-awake.
    expect(shouldKeepDesktopImmersiveStageScreenOn({ ...base, enabled: false })).toBe(false);
    // Only active after opening the expanded immersive fullscreen stage;
    // normal window playback or plain window fullscreen does not trigger it.
    expect(shouldKeepDesktopImmersiveStageScreenOn({ ...base, immersiveStageOpen: false })).toBe(false);
    // Paused playback releases the assertion even while the stage remains open.
    expect(shouldKeepDesktopImmersiveStageScreenOn({ ...base, isPlaying: false })).toBe(false);
    // Windows/Linux desktop and mobile never use the macOS desktop assertion path.
    expect(shouldKeepDesktopImmersiveStageScreenOn({ ...base, isMacDesktop: false })).toBe(false);
  });

  it('2. DesktopShell wires the switch-backed policy to echoSystem with immediate watch and unmount cleanup', () => {
    const shell = readText('src/desktop/DesktopShell.vue');
    expect(shell).toContain('shouldKeepDesktopImmersiveStageScreenOn');
    expect(shell).toContain('desktopImmersiveKeepScreenOn');
    expect(shell).toContain('enabled: settings.desktopImmersiveKeepScreenOn');
    expect(shell).toContain('immersiveStageOpen: desktop.immersiveOpen');
    expect(shell).toContain('isPlaying: player.isPlaying');
    expect(shell).toContain('isMacDesktop: isDesktopRuntime() && isMacDesktopRuntime()');
    expect(shell).toContain('echoSystem.setKeepScreenOn(enabled)');
    expect(shell).toContain('{ immediate: true }');
    expect(shell).toContain('echoSystem.setKeepScreenOn(false)');
  });

  it('3. Settings store persists the desktop switch with default enabled and backup export support', () => {
    setActivePinia(createPinia());
    const settings = useSettingsStore();
    expect(settings.desktopImmersiveKeepScreenOn).toBe(true);
    expect(settings.exportSnapshot().desktopImmersiveKeepScreenOn).toBe(true);
    settings.desktopImmersiveKeepScreenOn = false;
    expect(settings.exportSnapshot().desktopImmersiveKeepScreenOn).toBe(false);

    const settingsSrc = readText('src/stores/settings.ts');
    expect(settingsSrc).toContain('desktopImmersiveKeepScreenOn?: boolean');
    expect(settingsSrc).toContain('desktopImmersiveKeepScreenOn: true');
    expect(settingsSrc).toContain('desktopImmersiveKeepScreenOn.value');

    const settingsView = readText('src/desktop/views/DesktopSettingsView.vue');
    expect(settingsView).toContain('data-settings-immersive-keep-awake-row');
    expect(settingsView).toContain('data-settings-immersive-keep-awake-toggle');
    expect(settingsView).toContain("t('desktop.settings.immersiveKeepAwake')");
    expect(settingsView).toContain('settings.desktopImmersiveKeepScreenOn');
    expect(settingsView).toContain("v-if=\"isMacDesktopRuntime()\"");
  });

  it('4. Switch labels ship in all three locales and native runtime invokes the macOS IOKit assertion', () => {
    for (const dict of [zhCN, zhTW, enUS]) {
      expect(dict['desktop.settings.immersiveKeepAwake'].trim().length).toBeGreaterThan(0);
      expect(dict['desktop.settings.immersiveKeepAwakeDesc'].trim().length).toBeGreaterThan(0);
    }

    const bridges = readText('src/platform/tauriBridges.ts');
    expect(bridges).toContain('echo_sys_set_keep_screen_on');
    expect(bridges).toContain('setKeepScreenOn(enabled: boolean)');

    const echoSystem = readText('src/native/echoSystem.ts');
    expect(echoSystem).toContain('tauriSystemBridge.setKeepScreenOn(flag)');
    expect(echoSystem).toContain('EchoSystemNative.setKeepScreenOn');

    const libRs = readText('src-tauri/src/lib.rs');
    expect(libRs).toContain('#[cfg(target_os = "macos")]\nmod macos_power');
    expect(libRs).toContain('IOPMAssertionCreateWithName');
    expect(libRs).toContain('IOPMAssertionRelease');
    expect(libRs).toContain('NoDisplaySleepAssertion');
    expect(libRs).toContain('MELUNE Immersive Stage Keep Awake');
    expect(libRs).toContain('fn echo_sys_set_keep_screen_on(enabled: bool) -> bool');
    expect(libRs).toContain('echo_sys_set_keep_screen_on,');
    expect(libRs).toContain('macos_power::release();');
  });
});
