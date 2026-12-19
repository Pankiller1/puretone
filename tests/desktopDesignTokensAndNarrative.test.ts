import fs from 'node:fs';
import path from 'node:path';
import { compileTemplate, parse as parseSfc } from 'vue/compiler-sfc';
import { describe, expect, it } from 'vitest';
import { zhCN, zhTW, enUS } from '@/i18n/messages';

const rootDir = path.resolve(__dirname, '..');
const readText = (relPath: string) => fs.readFileSync(path.resolve(rootDir, relPath), 'utf8');

describe('macOS Desktop Design Tokens & Replay Narrative Edition', () => {
  it('1. desktop glass CSS ships unified Apple Music semantic tokens and base class adoption', () => {
    const css = readText('src/desktop/desktop-glass.css');
    const tokens = [
      '--dt-radius-thumb: 8px;',
      '--dt-radius-cover: 10px;',
      '--dt-radius-group: 16px;',
      '--dt-radius-sheet: 24px;',
      '--dt-radius-dock: 22px;',
      '--dt-space-1: 4px;',
      '--dt-space-4: 16px;',
      '--dt-space-6: 32px;',
      '--dt-text-page-title: 30px;',
      '--dt-text-section-title: 19px;',
      '--dt-text-body: 13px;',
      '--dt-text-caption: 11px;',
      '--dt-leading-title: 1.16;',
      '--dt-ease-apple: cubic-bezier(0.22, 1, 0.36, 1);',
    ];
    for (const token of tokens) {
      expect(css, `missing design token ${token}`).toContain(token);
    }

    // Existing upstream geometry tokens must stay intact.
    expect(css).toContain('--dt-radius-panel: 16px;');
    expect(css).toContain('--dt-radius-card: 12px;');
    expect(css).toContain('--dt-radius-control: 10px;');
    expect(css).toContain('--dt-radius-pill: 9999px;');

    expect(css).toContain('.dt-grouped-card {');
    expect(css).toContain('background: var(--dt-canvas-bg);');
    expect(css).toContain('border-radius: var(--dt-radius-group);');
    expect(css).toContain('.dt-card-title {');
    expect(css).toContain('font-size: var(--dt-text-card-title);');

    const appleTitleStart = css.indexOf('.dt-apple-title {');
    expect(css.slice(appleTitleStart, appleTitleStart + 220)).toContain('var(--dt-text-page-title)');
    expect(css.slice(appleTitleStart, appleTitleStart + 220)).toContain('var(--dt-leading-title)');

    const settingsGroupStart = css.indexOf('.dt-settings-group {');
    const settingsGroupBlock = css.slice(settingsGroupStart, settingsGroupStart + 360);
    expect(settingsGroupBlock).toContain('border-radius: var(--dt-radius-group);');
    expect(settingsGroupBlock).toContain('background: var(--dt-canvas-bg);');
    expect(settingsGroupBlock).toContain('box-shadow: var(--dt-card-shadow);');
    expect(settingsGroupBlock).not.toContain('backdrop-filter');

    const settingsRowStart = css.indexOf('.dt-settings-row {');
    expect(css.slice(settingsRowStart, settingsRowStart + 260)).toContain('gap: var(--dt-space-3);');
  });

  it('2. Desktop Replay uses grouped surface tokens and narrative monthly report variant', () => {
    const replay = readText('src/desktop/views/DesktopReplayView.vue');
    expect(replay).toContain('<MonthlyListeningReport variant="narrative" />');
    expect(replay).toContain('data-replay-identity-hero');
    expect(replay).toContain('class="dt-grouped-card relative"');
    expect(replay).toContain('class="dt-grouped-card"');
    expect(replay).toContain('class="dt-replay-accounts dt-grouped-card"');

    const report = readText('src/components/MonthlyListeningReport.vue');
    expect(report).toContain("variant?: 'compact' | 'narrative'");
    expect(report).toContain('isNarrative');
    expect(report).toContain('data-monthly-report-variant');
    expect(report).toContain('mr-narrative-card');
    expect(report).toContain('data-monthly-narrative-hero');
    expect(report).toContain('data-monthly-narrative-rhythm');
    expect(report).toContain('data-monthly-narrative-calendar');
    expect(report).toContain('data-monthly-narrative-favorites');
    expect(report).toContain('data-monthly-narrative-closing');
    expect(report).toContain('narrativeRhythmCopy');
    expect(report).toContain('narrativeCalendarTitle');
    expect(report).toContain('narrativeTopArtistLine');
    expect(report).toContain('narrativeTopSongLine');

    // Mobile compact report still uses the default compact variant.
    const accountVip = readText('src/components/AccountVipSheet.vue');
    expect(accountVip).toContain('<MonthlyListeningReport />');
  });

  it('3. Narrative report compiles cleanly and ships chapter text in all locales', () => {
    const rel = 'src/components/MonthlyListeningReport.vue';
    const code = readText(rel);
    const parsed = parseSfc(code, { filename: rel });
    expect(parsed.errors).toEqual([]);
    if (parsed.descriptor.template) {
      const tpl = compileTemplate({
        source: parsed.descriptor.template.content,
        filename: rel,
        id: 'monthly-narrative-report',
      });
      expect(tpl.errors).toEqual([]);
    }
    expect(code).not.toContain('color-mix(');
    expect(code).not.toContain('oklch(');
    expect(code).not.toContain(':global(.dark)');
    expect(code).not.toContain('v-html');

    const keys = [
      'monthly.chapterRhythm',
      'monthly.chapterCalendar',
      'monthly.chapterFavorites',
      'monthly.chapterClosing',
      'monthly.narrativeLead',
      'monthly.narrativeRhythmTitle',
      'monthly.narrativeRhythmCopy',
      'monthly.narrativeCalendarTitle',
      'monthly.narrativeCalendarCopy',
      'monthly.narrativeFavoritesTitle',
      'monthly.narrativeTopArtistLine',
      'monthly.narrativeTopSongLine',
      'monthly.narrativeClosingTitle',
    ] as const;
    for (const key of keys) {
      expect(zhCN[key].trim().length).toBeGreaterThan(0);
      expect(zhTW[key].trim().length).toBeGreaterThan(0);
      expect(enUS[key].trim().length).toBeGreaterThan(0);
    }
  });
});
